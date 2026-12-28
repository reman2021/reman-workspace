import assert from 'node:assert/strict';

export async function runSyncTests(context) {
	const { test, core, fixture, file, settings } = context;
	await test('save queue, Todo edit/reorder, archive/restore and backups preserve legacy data', async () => {
		const home = file('Home.md', fixture), app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups'); await sync.init();
		await sync.editTask('todo-1', 0, 'Edited'); await sync.reorderTask('todo-1', 0, 1); await sync.archiveCard('todo-1'); await sync.restoreCard('todo-1');
		await sync.writeQueue;
		const data = core.parse(home.text); assert.equal(data.columns[1].cards[0].tasks[1].text, 'Edited'); assert.equal(data.columns[1].cards[0].archived, false);
		assert.ok(home.text.includes('custom: keep this exact field')); assert.equal([...app.backups.keys()].filter(path => path.endsWith('.md')).length, 4);
		sync.destroy(); assert.equal(app.vault.count(), 0);
	});

	await test('card moves preserve standalone notes and reject missing or duplicate destinations', async () => {
		const home = file('Home.md', fixture), app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, 'backups');
		await sync.init();
		await sync.addCard('Legacy', { id: 'left', type: 'project', title: 'A', body: 'Keep [[inline]] text\n[[One]] and [[Two]]\n[[A.md]]\nTail' });
		await sync.addCard('Legacy', { id: 'right', type: 'project', title: 'B', body: 'Other text\n[[B.md]]' });
		const before = home.text;
		assert.equal(await sync.moveDocToCard('left', 0, 'missing', 0), false);
		assert.equal(await sync.moveTaskToCard('todo-1', 0, 'missing', 0), false);
		assert.equal(home.text, before);
		assert.equal(await sync.moveDocToCard('left', 0, 'right', 1), true);
		const body = id => core.parse(home.text).columns.flatMap(col => col.cards).find(card => card.id === id).body;
		assert.equal(body('left'), 'Keep [[inline]] text\n[[One]] and [[Two]]\nTail');
		assert.equal(body('right'), 'Other text\n[[B.md]]\n[[A.md]]');
		await sync.addDocToCard('left', 'A.md');
		assert.equal(await sync.moveDocToCard('left', 0, 'right', 1), false);
		assert.equal(body('left'), 'Keep [[inline]] text\n[[One]] and [[Two]]\nTail\n[[A.md]]');
		await sync.updateProjectDocs('right', []);
		assert.equal(body('right'), 'Other text');
		sync.destroy();
	});

	await test('sync emits scoped updates and silently persists local database controls', async () => {
		const home = file('Home.md', fixture), app = new core.App([home]);
		const updates = [];
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups');
		sync.onDataUpdate((_data, update) => updates.push(update)); await sync.init();
		const database = sync.getData().columns.find(column => column.name === 'Database');
		const writes = app.modifyCount;
		await sync.updateLibraryConfig('Database', { ...database.libraryConfig, viewMode: 'grid' }, false);
		assert.equal(updates.length, 1); assert.equal(app.modifyCount, writes + 1);
		await sync.addCard('Memo');
		assert.deepEqual(updates.at(-1), { scope: 'columns', columnNames: ['Memo'] });
		sync.destroy();
	});

	await test('Memo cards reorder within one section while hidden cards keep their slots', async () => {
		const markdown = `---
dashboard: true
columns:
  - name: Memos
    color: "#f59e0b"
    type: memo
  - name: Other Memos
    color: "#f59e0b"
    type: memo
---

## Memos

### First
id: memo-first
First body

### Legacy weather
id: legacy-weather
type: weather
lat: 31.23
lon: 121.47
city: "Nanjing"
Keep this exact block.

### Second
id: memo-second
Second body

### Third
id: memo-third
Third body

## Other Memos

### Other
id: memo-other
Other body
`;
		const weatherBlock = markdown.slice(markdown.indexOf('### Legacy weather'), markdown.indexOf('### Second')).trim();
		const home = file('Home.md', markdown), app = new core.App([home]);
		const updates = [];
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups');
		sync.onDataUpdate((_data, update) => updates.push(update));
		await sync.init(); updates.length = 0;
		const initialWrites = app.modifyCount;

		await sync.reorderCard('Memos', 'memo-first', 'memo-second', 'before');
		await sync.reorderCard('Other Memos', 'memo-first', 'memo-other', 'after');
		await sync.reorderCard('Memos', 'memo-first', 'memo-other', 'after');
		await sync.reorderCard('Memos', 'missing', 'memo-second', 'after');
		assert.equal(app.modifyCount, initialWrites);
		assert.deepEqual(updates, []);

		await sync.reorderCard('Memos', 'memo-first', 'memo-second', 'after');
		assert.deepEqual(sync.getData().columns[0].cards.map(card => card.id), ['memo-second', 'legacy-weather', 'memo-first', 'memo-third']);
		assert.equal(sync.getData().columns[0].cards[1].legacyMarkdown.trim(), weatherBlock);
		assert.deepEqual(sync.getData().columns[1].cards.map(card => card.id), ['memo-other']);

		await sync.reorderCard('Memos', 'memo-third', 'memo-second', 'before');
		await sync.writeQueue;
		assert.deepEqual(sync.getData().columns[0].cards.map(card => card.id), ['memo-third', 'legacy-weather', 'memo-second', 'memo-first']);
		assert.deepEqual(updates, [
			{ scope: 'columns', columnNames: ['Memos'] },
			{ scope: 'columns', columnNames: ['Memos'] },
		]);
		assert.equal(app.modifyCount, initialWrites + 2);
		assert.ok(home.text.includes(weatherBlock));
		assert.deepEqual(core.parse(home.text).columns[0].cards.map(card => card.id), ['memo-third', 'legacy-weather', 'memo-second', 'memo-first']);
		sync.destroy();
	});

	const setup = async (text = fixture) => {
		const home = file('Home.md', text), app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, 'backups');
		await sync.init();
		return { home, app, sync };
	};

	await test('ordinary Markdown, malformed headers and explicit opt-out never become a dashboard on save', async () => {
		for (const raw of ['---\ntags: [keep]\n---\n# Hello\nkeep', '# Hello\n## Memo\n### Item\nid: keep',
			'---\ndashboard: true\n--- not closed\n## Memo', '---\ndashboard: [\n---\n## Memo',
			fixture.replace('dashboard: true', 'dashboard: false')]) {
			const { sync, home, app } = await setup(raw);
			assert.equal(sync.blockedReason, 'sync.notHome');
			assert.equal(await sync.addColumn('Test', 'memo'), false);
			assert.equal(await sync.replaceData(core.parse(fixture)), false);
			assert.equal(app.modifyCount, 0);
			assert.equal(app.backups.size, 0);
			assert.equal(home.text, raw);
			sync.destroy();
		}
		for (const raw of [' \n ', fixture.replace('dashboard: true', ''), fixture.replace('Stay focused', '--- text ---')]) {
			const { sync, home } = await setup(raw);
			assert.equal(await sync.addColumn('New section', 'memo'), true);
			assert.match(home.text, /dashboard: true/);
			if (raw.trim()) assert.ok(home.text.includes('custom: keep this exact field'));
			sync.destroy();
		}
	});

	await test('replacement with a plain note or duplicate ID blocks writes before watcher reload and recovers after repair', async () => {
		for (const raw of ['# Keep\n## Heading', '', fixture.replace('id: todo-archived', 'id: memo-1'),
			fixture.replace('id: weather-1', 'id: memo-1')]) {
			const { sync, home, app } = await setup();
			home.text = raw;
			assert.equal(await sync.editTask('todo-1', 0, 'unsafe'), false);
			assert.ok(sync.blockedReason);
			assert.equal(await sync.deleteCard('memo-1'), false);
			assert.equal(home.text, raw);
			assert.equal(app.modifyCount, 0);
			home.text = fixture;
			await sync.refresh();
			assert.equal(sync.blockedReason, undefined);
			assert.equal(await sync.editTask('todo-1', 0, 'recovered'), true);
			assert.match(home.text, /recovered/);
			sync.destroy();
		}
	});

	await test('deterministic missing IDs reserve explicit IDs and survive a save without rewriting on open', async () => {
		const base = '---\ndashboard: true\n---\n## Memo\n### Same\nA\n### Same\nB\n';
		const ids = data => data.columns.flatMap(column => column.cards.map(card => card.id));
		const first = ids(core.parse(base))[0];
		const raw = base + '## Other\n### Explicit\nid: ' + first + '\n';
		const { sync, home, app } = await setup(raw);
		assert.equal(app.modifyCount, 0);
		const before = ids(sync.getData());
		assert.deepEqual(before, [first + '-2', first + '-3', first]);
		assert.deepEqual(before, ids(core.parse(raw)));
		assert.equal(await sync.updateMemoCard(before[1], { body: 'changed', blockquote: '' }), true);
		assert.deepEqual(ids(core.parse(home.text)), before);
		assert.deepEqual(core.parse(home.text).columns[0].cards.map(card => card.body), ['A', 'changed']);
		const now = Date.now;
		try {
			Date.now = () => 123456;
			assert.deepEqual(await Promise.all([sync.addCard('Memo'), sync.addCard('Memo')]), [true, true]);
		} finally { Date.now = now; }
		assert.equal(new Set(ids(core.parse(home.text))).size, 5);
		sync.destroy();
	});

	await test('ambiguous cards, injected IDs and collisions introduced by merging are rejected', async () => {
		const raw = fixture.replace('## Todo', '### Duplicate\nid: memo-1\n\n## Todo');
		const blocked = await setup(raw);
		assert.equal(blocked.sync.blockedReason, 'sync.cardId');
		assert.equal(await blocked.sync.deleteCard('memo-1'), false);
		assert.equal(blocked.home.text, raw);
		assert.equal(blocked.sync.getData().columns[0].cards.length, 2);
		blocked.sync.destroy();
		const { sync, home, app } = await setup();
		assert.equal(await sync.addCard('Memo', { id: 'todo-1' }), false);
		assert.equal(await sync.updateCard('memo-1', { title: 'Injected\nid: todo-1' }), false);
		assert.equal(home.text, fixture);
		const disk = fixture.replace('id: todo-1', 'id: incoming');
		home.text = disk;
		assert.equal(await sync.addCard('Memo', { id: 'incoming' }), false);
		assert.equal(home.text, disk);
		assert.equal(app.modifyCount, 0);
		sync.destroy();
	});

	await test('failed writes invalidate dependent edits and allow a clean retry', async () => {
		const { home, app, sync } = await setup();
		const process = app.vault.process;
		app.vault.process = async () => { throw new Error('disk full'); };
		assert.deepEqual(await Promise.all([sync.editTask('todo-1', 0, 'FAILED'), sync.updateCard('memo-1', { title: 'DEPENDENT' })]), [false, false]);
		assert.equal(home.text, fixture);
		assert.doesNotMatch(JSON.stringify(sync.getData()), /FAILED|DEPENDENT/);
		app.vault.process = process;
		assert.equal(await sync.updateCard('memo-1', { title: 'Retry' }), true);
		assert.doesNotMatch(home.text, /FAILED|DEPENDENT/);
		assert.match(home.text, /### Retry/);
		const saved = home.text;
		assert.equal(await sync.replaceData({ banner: { quote: '', author: '' }, quickActions: [], columns: [] }), false);
		assert.equal(home.text, saved);
		assert.ok(sync.getData().columns.length);
		sync.destroy();
	});

	await test('merge independent sections but reject same-section and atomic process races', async () => {
		const { home, app, sync } = await setup();
		await app.vault.modify(home, fixture.replace('### Ideas', '### External'));
		assert.equal(await sync.editTask('todo-1', 0, 'LOCAL'), true);
		assert.match(home.text, /### External/);
		assert.match(home.text, /LOCAL/);
		assert.equal(sync.getData().columns[0].cards[0].title, 'External');
		const conflict = home.text.replace('LOCAL', 'NEWER');
		await app.vault.modify(home, conflict);
		assert.equal(await sync.editTask('todo-1', 0, 'OVERWRITE'), false);
		assert.equal(home.text, conflict);
		const process = app.vault.process;
		app.vault.process = (file, fn) => {
			file.text = conflict.replace('NEWER', 'RACE');
			return process(file, fn);
		};
		assert.equal(await sync.editTask('todo-1', 0, 'LATE'), false);
		assert.equal(home.text, conflict.replace('NEWER', 'RACE'));
		assert.match(JSON.stringify(sync.getData()), /RACE/);
		sync.destroy();
	});

	await test('duplicate names rejected and legacy sections keep distinct definitions', async () => {
		const { home, sync } = await setup();
		assert.equal(await sync.addColumn(' Todo '), false);
		assert.equal(await sync.renameColumn('Memo', 'Todo'), false);
		assert.equal(home.text, fixture);
		sync.destroy();
		const old = fixture.replace('name: Memo', 'name: Todo').replace('## Memo', '## Todo');
		const legacy = await setup(old);
		assert.deepEqual(legacy.sync.getData().columns.slice(0, 2).map(c => c.sectionType), ['memo', 'todo']);
		assert.equal(await legacy.sync.addCard('Todo'), false);
		assert.equal(legacy.home.text, old);
		legacy.sync.destroy();
	});

	await test('safe section names, header conflicts and read failures leave a usable queue', async () => {
		const { home, app, sync } = await setup();
		assert.equal(await sync.renameColumn('Memo', '记录: A #1'), true);
		assert.equal(core.parse(home.text).columns[0].name, '记录: A #1');
		const external = home.text.replace('Stay focused', 'New quote');
		await app.vault.modify(home, external);
		assert.equal(await sync.editTask('todo-1', 0, 'stale edit'), false);
		assert.equal(home.text, external);
		const read = app.vault.read;
		app.vault.read = async () => { throw new Error('offline'); };
		assert.equal(await sync.editTask('todo-1', 0, 'offline edit'), false);
		app.vault.read = read;
		assert.equal(await sync.updateMemoCard('memo-1', { body: '## Todo', blockquote: '' }), true);
		assert.equal(core.parse(home.text).columns[0].cards[0].body, '## Todo');
		assert.equal(core.parse(home.text).columns.length, 5);
		assert.deepEqual(await Promise.all([sync.editTask('todo-1', 0, 'one'), sync.updateCard('memo-1', { title: 'two' })]), [true, true]);
		assert.match(home.text, /one/);
		assert.match(home.text, /### two/);
		assert.doesNotMatch(home.text, /offline edit/);
		sync.destroy();
	});

	await test('a delayed reload cannot replace a newer snapshot and save checks file identity', async () => {
		const { home, app, sync } = await setup();
		const read = app.vault.read;
		let release;
		app.vault.read = () => new Promise(resolve => { release = resolve; });
		const old = sync.refresh();
		await Promise.resolve();
		app.vault.read = read;
		home.text = fixture.replace('### Ideas', '### Newest');
		await sync.refresh();
		release(fixture);
		await old;
		assert.equal(sync.getData().columns[0].cards[0].title, 'Newest');
		const replacement = file('Home.md', home.text);
		app.files[0] = replacement;
		assert.equal(await sync.addTask('todo-1', 'wrong file'), false);
		assert.equal(home.text, replacement.text);
		assert.doesNotMatch(home.text, /wrong file/);
		sync.destroy();
	});
}
