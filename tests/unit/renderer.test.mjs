import assert from 'node:assert/strict';

export async function runRendererTests(context) {
	const { test, core, fixture, file, settings } = context;
	await test('same home and column share an add across renders, unrelated columns and retries still work', async () => {
		const home = file('Home.md', fixture);
		const app = new core.App([home]);
		const view = new core.DashboardView({ app }, { app, manifest: { id: core.PLUGIN_ID }, settings });
		await view.onOpen();
		try {
			const gate = Promise.withResolvers();
			const process = app.vault.process;
			app.vault.process = async (...args) => { await gate.promise; return process(...args); };
			const count = () => core.parse(home.text).columns.find(col => col.name === 'Todo').cards.length;
			const before = count();
			const first = view.createCallbacks().onCardAdd('Todo');
			assert.equal(first, view.createCallbacks().onCardAdd('Todo'));
			gate.resolve();
			assert.ok(await first);
			assert.equal(count(), before + 1);
			assert.equal(app.modifyCount, 1);
			const pending = Promise.withResolvers();
			view.sync.addCard = async name => name === 'Todo' ? pending.promise : false;
			const todo = view.createCallbacks().onCardAdd('Todo');
			assert.equal(await view.createCallbacks().onCardAdd('Memo'), false);
			assert.equal(view.pendingScrollToLastCardOfColumn, null);
			pending.resolve(false);
			assert.equal(await todo, false);
			view.sync.addCard = async () => true;
			assert.equal(await view.createCallbacks().onCardAdd('Memo'), true);
		} finally { await view.onClose(); }
	});

	await test('local card retry preserves neighboring controls and works on partial replacements', () => {
		const app = new core.App([]);
		const data = core.parse(fixture);
		const column = data.columns.find(col => col.name === 'Memo');
		const sample = column.cards[0];
		column.cards = [sample, { ...sample, id: 'middle' }, { ...sample, id: 'end' }];
		const original = core.serialize(data);
		let broken = true;
		Object.defineProperty(column.cards[1], 'color', { enumerable: true, get() {
			if (broken) throw new Error('private text');
			return sample.color;
		} });
		const callbacks = new Proxy({}, { get: () => () => {} });
		const section = core.renderDashboardSection(column, callbacks, app, data, settings);
		document.body.appendChild(section);
		const cards = () => [...section.querySelectorAll('.dashboard-card[data-card-id]')];
		const [first, failed, last] = cards();
		assert.equal(failed.dataset.cardId, 'middle');
		assert.ok(failed.querySelector('[role=alert]'));
		assert.doesNotMatch(section.textContent, /private text/);
		broken = false;
		failed.querySelector('button').click();
		assert.equal(cards()[0], first);
		assert.equal(cards()[2], last);
		assert.equal(section.querySelector('[role=alert]'), null);
		assert.equal(core.serialize(data), original);
		const view = new core.DashboardView({ app }, { app, manifest: { id: core.PLUGIN_ID }, settings });
		view.sync = { homeFile: null };
		broken = true;
		assert.equal(view.patchCards(section, column, column, data, cards()[1]), true);
		assert.ok(cards()[1].querySelector('[role=alert]'));
		assert.equal(cards()[2], last);
		core.destroyChartsIn(section);
	});

	await test('invalid local section lists cannot become letters or partially applied state', () => {
		const app = new core.App([]);
		const data = core.parse(fixture);
		const column = { ...data.columns.find(c => c.name === 'Todo'), name: 'T' };
		const callbacks = new Proxy({}, { get: () => () => {} });
		const render = () => core.renderDashboardSection(column, callbacks, app, data, settings);
		app.saveLocalStorage(core.LEGACY_COLLAPSED_STORAGE_KEY, '["T"]');
		app.saveLocalStorage(core.LEGACY_SHOW_ARCHIVED_STORAGE_KEY, '["T"]');
		assert.ok(render().hasClass('dashboard-section-row--collapsed'));
		assert.ok(render().querySelector('.dashboard-archive-panel'));
		for (const key of [core.COLLAPSED_STORAGE_KEY, core.SHOW_ARCHIVED_STORAGE_KEY]) {
			app.saveLocalStorage(key, key === core.COLLAPSED_STORAGE_KEY ? '"Todo"' : '["T", 1]');
		}
		assert.ok(!render().hasClass('dashboard-section-row--collapsed'));
		assert.equal(render().querySelector('.dashboard-archive-panel'), null);
	});

	await test('section toggles merge the latest preferences and unavailable storage leaves the home usable', async () => {
		const app = new core.App([file('Home.md', fixture)]);
		const plugin = Object.assign(new core.DashboardPlugin(), { app, manifest: { id: core.PLUGIN_ID }, settings });
		const view = new core.DashboardView({ app }, plugin);
		await view.onOpen();
		try {
			const toggle = name => view.containerEl.querySelector('[data-column="' + name + '"] .dashboard-section-toggle').click();
			const saved = () => JSON.parse(app.loadLocalStorage(core.COLLAPSED_STORAGE_KEY));
			toggle('Memo');
			toggle('Todo');
			assert.deepEqual(saved(), ['Memo', 'Todo']);
			toggle('Memo');
			assert.deepEqual(saved(), ['Todo']);
		} finally { await view.onClose(); }
		app.loadLocalStorage = app.saveLocalStorage = () => { throw Error('storage unavailable'); };
		const next = new core.DashboardView({ app }, plugin);
		await next.onOpen();
		try {
			const before = core.Notice.messages.length;
			next.containerEl.querySelector('[data-column="Memo"] .dashboard-section-toggle').click();
			assert.equal(core.Notice.messages.length, before + 1);
			plugin.manageUsage();
			assert.equal(core.Notice.messages.length, before + 2);
			assert.equal(document.querySelector('.dashboard-usage-settings'), null);
			assert.equal(app.modifyCount, 0);
		} finally { await next.onClose(); }
	});

	await test('weekly strip shows seven days from Monday and highlights today', () => {
		const root = document.body.createDiv();
		core.renderSidebarWeekCalendar(root);
		const cells = [...root.querySelectorAll('.dashboard-sidebar-week-cell')];
		assert.equal(cells.length, 7);
		assert.equal(root.querySelectorAll('.dashboard-sidebar-week-cell--today').length, 1);
		const today = new Date();
		assert.equal(root.querySelector('.dashboard-sidebar-week-cell--today .dashboard-sidebar-week-date').textContent, String(today.getDate()));
		const monday = new Date(today); monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
		assert.equal(cells[0].querySelector('.dashboard-sidebar-week-date').textContent, String(monday.getDate()));
	});

	await test('render hides legacy weather, preserves collapse and supports Todo edits', () => {
		const app = new core.App([]), root = document.body.createDiv({ cls: 'reman-workspace-root' }), data = core.parse(fixture);
		app.saveLocalStorage(core.LEGACY_COLLAPSED_STORAGE_KEY, JSON.stringify(['Memo']));
		const edits = [];
		const callbacks = new Proxy({}, { get: (_, name) => (...args) => edits.push([name, ...args]) });
		core.renderDashboard(root, data, callbacks, app, settings);
		assert.equal(root.querySelector('[data-card-type=weather]'), null);
		assert.equal(root.querySelectorAll('[data-card-type=task]').length, 1);
		assert.ok(root.querySelector('.dashboard-section-row').classList.contains('dashboard-section-row--collapsed'));
		const header = root.querySelector('.dashboard-section-toggle'); header.click();
		assert.ok(!root.querySelector('.dashboard-section-row').classList.contains('dashboard-section-row--collapsed'));
		assert.equal(app.loadLocalStorage(core.COLLAPSED_STORAGE_KEY), '[]');
		core.renderDashboard(root, data, callbacks, app, settings); assert.ok(!root.querySelector('.dashboard-section-row').classList.contains('dashboard-section-row--collapsed'));
		const taskInput = root.querySelector('.dashboard-task-input'); taskInput.value = 'New task'; taskInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		assert.ok(edits.some(([name]) => name === 'onTaskAdd'));
		core.destroyChartsIn(root);
	});

	await test('legacy Notes sections normalize to unified notes and covers render only for non-empty paths', () => {
		const markdown = '---\ncolumns:\n  - name: Notes\n    color: "#10b981"\n    type: notes\n---\n\n## Notes\n\n### Plain\nid: plain\ntype: project\n\n### Covered\nid: covered\ntype: project\ncover: Missing.png\n';
		const data = core.parse(markdown);
		assert.equal(data.columns[0].sectionType, 'projects');
		assert.ok(core.serialize(data).includes('type: projects'));
		assert.ok(!core.serialize(data).includes('type: notes'));
		const root = document.body.createDiv({ cls: 'reman-workspace-root' });
		const callbacks = new Proxy({}, { get: () => () => {} });
		core.renderDashboard(root, data, callbacks, new core.App([]), settings);
		assert.equal(root.querySelector('[data-card-id="plain"] .dashboard-project-cover'), null);
		assert.ok(root.querySelector('[data-card-id="covered"] .dashboard-project-cover--default'));
	});

	await test('empty sections collapse while enabled Todo sources keep their content area', () => {
		const data = core.parse(core.generateDefaultMarkdown());
		const root = document.body.createDiv({ cls: 'reman-workspace-root' });
		const callbacks = new Proxy({}, { get: (_, name) => name === 'onTodoSourcesMount' ? () => {} : () => {} });
		core.renderDashboard(root, data, callbacks, new core.App([]), settings);
		assert.equal(root.querySelectorAll('.dashboard-section-row--empty').length, 2);
		data.columns[1].todoSources = core.defaultTodoSources();
		data.columns[1].todoSources.daily.enabled = true;
		core.renderDashboard(root, data, callbacks, new core.App([]), settings);
		assert.ok(!root.querySelector('[data-column="Todo"]').classList.contains('dashboard-section-row--empty'));
	});

	await test('Memo reorder handles are scoped, labelled and support adjacent keyboard moves', () => {
		const markdown = fixture.replace(
			'\n## Todo',
			'\n### Later idea\nid: memo-2\nLater body\n\n## Todo',
		);
		const data = core.parse(markdown);
		const root = document.body.createDiv({ cls: 'reman-workspace-root' });
		const edits = [];
		const callbacks = new Proxy({}, { get: (_, name) => (...args) => edits.push([name, ...args]) });
		core.renderDashboard(root, data, callbacks, new core.App([]), settings);
		const memoHandles = [...root.querySelectorAll('[data-column="Memo"] .dashboard-card-reorder-handle')];
		assert.equal(memoHandles.length, 2);
		assert.equal(root.querySelectorAll('[data-column="Todo"] .dashboard-card-reorder-handle').length, 0);
		assert.ok(memoHandles.every(handle => handle.dataset.icon === 'grip-vertical' && handle.getAttribute('aria-label')));
		memoHandles[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		assert.deepEqual(edits.find(([name]) => name === 'onCardReorder'), ['onCardReorder', 'Memo', 'memo-1', 'memo-2', 'after']);
	});

	await test('repeated view open/close releases vault and metadata listeners and intervals', async () => {
		const app = new core.App([file('Home.md', fixture)]), plugin = { app, manifest: { id: core.PLUGIN_ID }, settings, saveSettings: async () => {} };
		for (let i = 0; i < 3; i++) {
			const view = new core.DashboardView({ app }, plugin); await view.onOpen(); assert.ok(app.vault.count() > 0);
			await view.onClose(); view.containerEl.remove(); assert.equal(app.vault.count(), 0); assert.equal(app.metadataCache.count(), 0); assert.equal(view.reminderController.timer, null);
		}
	});
}
