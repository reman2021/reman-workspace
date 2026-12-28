import assert from 'node:assert/strict';
import { parse as yaml } from 'yaml';

export async function runContentTests({ test, core, fixture, file, settings, settle }) {
	const sample = fixture.replaceAll('\r\n', '\n');
	const setup = async raw => {
		const home = file('Home.md', raw);
		const app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, 'backups');
		await sync.init();
		return { home, app, sync };
	};
	const tasks = '- [ ] Read [[Learning/Learning.md]]\n- [x] Finished';
	const parent = '- [ ] A\n  - note A\n\n  - [X]   child  \n    detail\n  - [ ] child 2';
	const other = '- [ ] B\n  - note B';
	const raw = sample.replace(tasks, parent + '\n' + other);
	await test('Todo edits preserve nested formatting and parent moves carry descendants, notes and CRLF', async () => {
		const { sync, home } = await setup(raw.replaceAll('\n', '\r\n'));
		assert.equal(await sync.editTask('todo-1', 1, 'updated'), true);
		assert.equal(await sync.reorderTask('todo-1', 0, 3), true);
		assert.equal(home.text, sample.replace(tasks, other + '\n' + parent.replace('   child ', '   updated ')).replaceAll('\n', '\r\n'));
		assert.equal(await sync.deleteTask('todo-1', 1), true);
		assert.equal(home.text, sample.replace(tasks, other).replaceAll('\n', '\r\n'));
		sync.destroy();
	});
	await test('Todo completion and cross-card moves retain the block, including identical labels', async () => {
		const second = other.replace('B\n','A\n');
		const { sync, home } = await setup(sample.replace(tasks, parent + '\n' + second)
			.replace('### Archived', '### Target\nid: target\ntype: task\n- [ ] original\n\n### Archived'));
		assert.equal(await sync.toggleTask('todo-1', 0, true), true);
		const moved = parent.replace('[ ] A', '[x] A');
		assert.ok(home.text.includes(second + '\n' + moved));
		assert.equal(await sync.moveTaskToCard('todo-1', 1, 'target', 0), true);
		assert.ok(home.text.includes(second + '\n\n### Target'));
		assert.ok(home.text.includes(moved + '\n- [ ] original'));
		assert.equal(await sync.toggleTask('target', 2, true), true);
		assert.ok(home.text.includes('  - [x] child 2\n- [ ] original'));
		sync.destroy();
	});
	await test('YAML removal retains the exact surviving shortcut including comments and opaque fields', async () => {
		for (const target of ['A.md', 'Learning/Learning.md']) {
			const { sync, home } = await setup(sample.replace('  - name: Learning',
				'  - name: Learning\n    private: first # first\n    icon: file-text\n    type: file\n    target: ' + target + '\n  - name: Learning\n    private: second # keep'));
			assert.equal(await sync.removeQuickAction(0), true);
			assert.equal(yaml(home.text.split('\n---\n')[0].slice(3)).quickActions[0].private, 'second');
			assert.ok(home.text.includes('# keep') && !home.text.includes('# first'));
			sync.destroy();
		}
	});
	await test('heatmap changes preserve fields by ID and reject ambiguous IDs before editing or deleting', async () => {
		const original = sample.replace('        days: 30', '        days: 30\n        private: keep\n      - id: second\n        key: fitness\n        label: Fitness\n        days: 30\n        private: other');
		const first = await setup(original);
		assert.equal(await first.sync.updateHeatmapItem('Tracking', 'second', { label: 'Changed' }), true);
		assert.equal(await first.sync.deleteHeatmapItem('Tracking', 'fitness'), true);
		const [item] = yaml(first.home.text.split('\n---\n')[0].slice(3)).columns[3].heatmapItems;
		assert.equal(item.private, 'other');
		assert.equal(item.label, 'Changed');
		first.sync.destroy();
		const dup = original.replace('id: second', 'id: fitness');
		const second = await setup(dup);
		assert.equal(await second.sync.updateHeatmapItem('Tracking', 'fitness', { label: 'lost' }), false);
		assert.equal(await second.sync.deleteHeatmapItem('Tracking', 'fitness'), false);
		assert.equal(second.home.text, dup);
		second.sync.destroy();
	});
	await test('filters with the same property retain their own YAML extensions on removal', async () => {
		const { sync, home } = await setup(sample.replace('values: [Course]}]', 'values: [A], extra: first}, {property: tags, values: [Course], extra: second}]'));
		const config = sync.getData().columns[2].libraryConfig;
		assert.equal(await sync.updateLibraryConfig('Database', { ...config, filters: config.filters.slice(1) }), true);
		assert.equal(yaml(home.text.split('\n---\n')[0].slice(3)).columns[2].library.filters[0].extra, 'second');
		sync.destroy();
	});
	await test('source skips BOM YAML, comments, standalone code and fences, retaining true nested tasks', () => {
		const content = '\uFEFF---\r\nexample: |\r\n  - [ ] yaml\r\n---\r\n    - [ ] code\r\n%%\r\n- [ ] hidden\r\n%%\r\n~~~\r\n- [ ] fence\r\n~~~\r\n- [ ] visible\r\n    - [ ] child';
		const snap = core.readSourceTasks(content, 'Tasks.md');
		assert.deepEqual(snap.tasks.map(t => t.text), ['visible', 'child']);
		assert.equal(core.patchSourceTask(content, snap, snap.tasks[1], true), content.replace('[ ] child', '[x] child'));
		assert.throws(() => core.patchSourceTask('%%\n' + content + '\n%%', snap, snap.tasks[1], true));
	});
	await test('calendar and dashboard ignore hidden dates, headings, tasks and code samples', async () => {
		const hidden = '%%\n## 2026-10-01\n- secret\n### Hidden\n- [ ] fake\n%%\n<!--\n- [ ] other\n-->\n    - [ ] code\n';
		const note = hidden + '## 2026-10-02\n- visible';
		const entries = core.parseCalendar(note).entries;
		assert.deepEqual(entries.map(e => e.title), ['visible']);
		assert.equal(core.changeCalendar(note, entries[0], null), hidden + '## 2026-10-02\n');
		assert.throws(() => core.changeCalendar('%%\n' + note, entries[0], null));
		const { sync, home } = await setup(sample.replace(tasks, hidden + tasks));
		assert.equal(sync.getData().columns[1].cards[0].tasks.length, 2);
		assert.equal(await sync.editTask('todo-1', 0, 'edited'), true);
		assert.ok(home.text.includes(hidden + '- [ ] edited'));
		sync.destroy();
	});
	await test('source configuration and previously saved templates cannot target a live dashboard', async () => {
		const { sync, home, app } = await setup(sample);
		const config = core.defaultTodoSources();
		Object.assign(config.monthly, { enabled: true, pathTemplate: 'Home.md', heading: '' });
		assert.equal(await sync.updateTodoSources('Todo', config), false);
		const root = document.body.createDiv();
		const controller = new core.TodoSourceController(app, root, config);
		controller.load();
		await settle();
		assert.equal(root.querySelector('.dashboard-source-task'), null);
		assert.equal(home.text, sample);
		controller.unload();
		sync.destroy();
	});
	await test('notes between children, spaced reminders and nested code retain order after editing and deletion', async () => {
		const group = '- [ ] parent   ⏰2026-09-03 12:34\n  - [ ] first\n  middle\n  - [ ] last\n  end\n  ~~~md\n- [ ] code\n  ~~~';
		const initial = sample.replace(tasks, group + '\n' + other);
		const { sync, home } = await setup(initial);
		assert.equal(await sync.editTask('todo-1', 1, 'edited'), true);
		assert.equal(home.text, initial.replace('[ ] first', '[ ] edited'));
		assert.equal(await sync.deleteTask('todo-1', 2), true);
		assert.equal(home.text, initial.replace('[ ] first', '[ ] edited').replace('  - [ ] last\n', ''));
		assert.equal(await sync.moveTaskToCard('todo-1', 1, 'memo-1', 0), false);
		sync.destroy();
	});
	await test('unclosed hidden sections and ambiguous YAML stop before a destructive write', async () => {
		const broken = sample.replace(tasks, '- [ ] first\n  %%\n- [ ] invisible');
		const { sync, home } = await setup(broken);
		assert.equal(await sync.deleteTask('todo-1', 0), false);
		assert.equal(home.text, broken);
		sync.destroy();
		const dup = sample.replace('values: [Course]}]', 'values: [A], extra: first}, {property: tags, values: [A], extra: second}]');
		const state = await setup(dup);
		const config = state.sync.getData().columns[2].libraryConfig;
		assert.equal(await state.sync.updateLibraryConfig('Database', { ...config, filters: config.filters.slice(1) }), false);
		assert.equal(state.home.text, dup);
		state.sync.destroy();
	});
	await test('hidden links stay untouched when reordering visible links', () => {
		const body = '[[A]]\n%%\n[[hidden]]\n%%\n    [[code]]\n~~~\n[[sample]]\n~~~\n[[B]]';
		assert.deepEqual(core.parseDocPaths(body), ['A', 'B']);
		assert.equal(core.withDocPaths(body, ['B', 'A']), '[[B]]' + body.slice(5, -5) + '[[A]]');
	});
	await test('opening another dashboard protects stale source controls, including after a rename, until the last view closes', async () => {
		const { sync, app } = await setup(sample);
		const source = file('Another.md', sample);
		app.files.push(source);
		const config = core.defaultTodoSources();
		Object.assign(config.monthly, { enabled: true, pathTemplate: source.path });
		const root = document.body.createDiv();
		const controller = new core.TodoSourceController(app, root, config);
		controller.load();
		await settle();
		const box = root.querySelector('.dashboard-source-task input');
		assert.ok(box);
		const open = () => new core.SyncEngine(app, { ...settings, dashboardFile: source.path }, 'backups');
		const second = open(), third = open();
		await second.init();
		await third.init();
		second.destroy();
		box.click();
		await settle();
		assert.equal(source.text, sample);
		assert.equal(root.querySelector('.dashboard-source-task'), null);
		await assert.rejects(core.saveCalendar(app, source.path, source, null, { date: '2026-09-10', title: 'No', time: '', notes: '' }));
		source.path = 'Moved.md';
		config.monthly.pathTemplate = source.path;
		assert.equal(await sync.updateTodoSources('Todo', config), false);
		third.destroy();
		await controller.refresh();
		assert.ok(root.querySelector('.dashboard-source-task'));
		controller.unload();
		sync.destroy();
	});
}
