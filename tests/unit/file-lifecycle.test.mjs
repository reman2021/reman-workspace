import assert from 'node:assert/strict';

export async function runFileTests({ test, core, file, fixture, settings, settle }) {
	const sample = fixture.replaceAll('\r\n', '\n');
	const project = sample.replace('  images:', '  image: "Folder/old.png"\n  images:')
		.replace('    target: Learning/Learning.md', '    target: Learning/Learning.md\n    custom: keep # extension')
		.replace('hiddenPresets:', 'quickActionOrder: ["c:Learning/Learning.md"]\nhiddenPresets:')
		.replace('### Old weather', '### Project\nid: docs\ntype: project\ncover: Assets/banner.png\nlink: [[Learning/Learning#A|alias]]\n  [[Learning/Learning.md|Course]]  \n[[Learning/Learning]]\nInline [[Learning/Learning]]\n%%\n[[Learning/Learning]]\n%%\n~~~\n[[Learning/Learning]]\n~~~\n\n### Old weather');
	async function open(raw = sample) {
		const home = file('Home.md', raw), app = new core.App([home]);
		const sync = new core.SyncEngine(app, { ...settings }, 'backups');
		await sync.init();
		return { home, app, sync };
	}
	const move = (app, old, path) => {
		const target = file(path, '');
		app.files.push(target);
		app.vault.trigger('rename', target, old);
		return target;
	};

	await test('similarly named files, URL fragments and folder prefixes never trigger a home write', async () => {
		const { app, home, sync } = await open(project);
		move(app, 'old.png', 'new.png');
		move(app, 'banner.png', 'other.png');
		app.vault.trigger('rename', new core.TFolder('New'), 'Asset');
		await sync.refresh();
		assert.equal(home.text, project);
		assert.equal(app.modifyCount, 0);
		assert.equal(app.backups.size, 0);
		sync.destroy();
	});

	await test('exact references follow moves, retaining aliases, protected text, shortcut order and custom YAML', async () => {
		const { app, home, sync } = await open(project);
		move(app, 'Assets/banner.png', 'New/header.png');
		move(app, 'Library/quotes.md', 'Quotes/list.md');
		move(app, 'Learning/Learning.md', 'Courses/Read.md');
		await sync.refresh();
		const data = core.parse(home.text);
		assert.deepEqual(data.banner.images, ['https://example.com/banner.png', 'New/header.png']);
		assert.equal(data.banner.quoteLibraryPath, 'Quotes/list.md');
		assert.equal(data.quickActions[0].target, 'Courses/Read.md');
		assert.equal(data.quickActions[0].name, 'Read');
		assert.deepEqual(data.quickActionOrder, ['c:Courses/Read.md']);
		assert.ok(home.text.includes('custom: keep # extension'));
		assert.ok(home.text.includes('cover: New/header.png\nlink: [[Courses/Read#A|alias]]'));
		assert.ok(home.text.includes('  [[Courses/Read.md|Course]]  \n[[Courses/Read]]\nInline [[Learning/Learning]]'));
		assert.ok(home.text.includes('%%\n[[Learning/Learning]]\n%%\n~~~\n[[Learning/Learning]]\n~~~'));
		assert.ok(home.text.includes('- [ ] Read [[Learning/Learning.md]]'));
		assert.ok([...app.backups.values()].includes(project));
		sync.destroy();
	});

	await test('rename preserves user edits, image comments and card spacing and leaves reoccupied old paths alone', async () => {
		const raw = project.replace('  images: ["https://example.com/banner.png", "Assets/banner.png"]',
			'  images:\n    - https://example.com/banner.png\n    - Assets/banner.png # local')
			.replace('~~~\n\n### Old weather', '~~~\n\n\n\n### Old weather');
		const { app, home, sync } = await open(raw);
		move(app, 'Assets/banner.png', 'New/header.png');
		move(app, 'Learning/Learning.md', 'New/Note.md');
		const another = move(app, 'Folder/old.png', 'Folder/elsewhere.png');
		app.files.push(file('Folder/old.png', 'other'));
		home.text = home.text.replace('Inline', 'External');
		await sync.refresh();
		assert.ok(home.text.includes('# local'));
		assert.ok(home.text.includes('External [[Learning/Learning]]'));
		assert.ok(home.text.includes('~~~\n\n\n\n### Old weather'));
		assert.ok(home.text.includes('[[New/Note.md|Course]]'));
		assert.equal(core.parse(home.text).banner.image, 'Folder/old.png');
		assert.ok(!home.text.includes(another.path));
		sync.destroy();
	});
	await test('folder moves update actual descendants once and skip other same-prefix folders', async () => {
		const { app, sync } = await open(project.replace('Folder/old.png', 'Assets2/old.png'));
		app.files.push(file('Moved/banner.png', ''));
		app.vault.trigger('rename', new core.TFolder('Moved'), 'Assets');
		app.vault.trigger('rename', app.files[1], 'Assets/banner.png');
		await sync.refresh();
		assert.equal(sync.getData().banner.images[1], 'Moved/banner.png');
		assert.equal(sync.getData().banner.image, 'Assets2/old.png');
		assert.equal(app.modifyCount, 1);
		assert.equal(sync.getData().columns.at(-1).cards[0].coverImage, 'Moved/banner.png');
		sync.destroy();
	});

	await test('delete pauses saves and a valid same-path replacement restores writes even with identical bytes', async () => {
		const { app, sync, home } = await open();
		app.files.splice(0, 1);
		app.vault.trigger('delete', home);
		assert.ok(sync.blockedReason);
		assert.equal(await sync.addTask('todo-1', 'stale'), false);
		assert.equal(app.files.length, 0);
		const note = await app.vault.create('Home.md', 'ordinary');
		await sync.refresh();
		assert.ok(sync.blockedReason);
		assert.equal(await sync.addTask('todo-1', 'wrong'), false);
		assert.equal(note.text, 'ordinary');
		await app.vault.modify(note, sample);
		await sync.refresh();
		assert.equal(sync.blockedReason, undefined);
		app.files.length = 0;
		app.vault.trigger('delete', note);
		const again = await app.vault.create('Home.md', sample);
		await settle(); await settle(); await settle();
		assert.equal(sync.blockedReason, undefined);
		assert.equal(await sync.addTask('todo-1', 'new'), true);
		assert.ok(again.text.includes('- [ ] new'));
		assert.equal(note.text, sample);
		assert.equal(home.text, sample);
		sync.destroy();
		assert.equal(app.vault.count(), 0);
	});

	await test('folder and file moves persist both settings, including when the view is closed, without creating the old home', async () => {
		const home = file('Box/Home.md', sample), note = file('Box/Dates.md', '');
		const app = new core.App([home, note]);
		const saved = [];
		const plugin = { settings: { ...settings, dashboardFile: 'Box/Home', calendarFile: 'Box/Dates' },
			saveSettings: async () => { saved.push({ ...plugin.settings }); } };
		const ref = core.watchDataPaths(app, plugin);
		const first = new core.SyncEngine(app, plugin.settings, 'backups');
		await first.init();
		home.path = 'Vault/Home.md';
		note.path = 'Vault/Dates.md';
		app.vault.trigger('rename', new core.TFolder('Vault'), 'Box');
		app.vault.trigger('rename', home, 'Box/Home.md');
		await first.refresh();
		assert.equal(first.dashboardPath, home.path);
		assert.equal(saved.length, 1);
		assert.equal(saved[0].calendarFile, note.path);
		assert.equal(saved[0].dashboardFile, home.path);
		assert.equal(await first.editTask('todo-1', 0, 'kept'), true);
		first.destroy();
		home.path = 'Archive/Home 2.md';
		app.vault.trigger('rename', home, 'Vault/Home.md');
		const second = new core.SyncEngine(app, saved[1], 'backups');
		await second.init();
		assert.equal(second.dashboardPath, home.path);
		assert.equal(second.getData().columns[1].cards[0].tasks[0].text, 'kept');
		assert.equal(app.files.length, 2);
		second.destroy();
		app.vault.offref(ref);
		assert.equal(app.vault.count(), 0);
	});
	await test('path settings writes run in order and a failed save keeps the new runtime path', async () => {
		const app = new core.App([]), plugin = new core.DashboardPlugin();
		plugin.app = app;
		plugin.settings = { ...settings };
		const paths = [];
		let release;
		plugin.saveData = async value => {
			paths.push(value.dashboardFile);
			if (paths.length === 1) await new Promise(resolve => { release = resolve; });
			else throw new Error('offline');
		};
		const ref = core.watchDataPaths(app, plugin);
		const home = move(app, 'Home.md', 'One.md');
		home.path = 'Two.md';
		app.vault.trigger('rename', home, 'One.md');
		await Promise.resolve();
		assert.deepEqual(paths, ['One.md']);
		release();
		await settle();
		assert.deepEqual(paths, ['One.md', 'Two.md']);
		assert.equal(plugin.settings.dashboardFile, 'Two.md');
		assert.ok(core.Notice.messages.some(m => m.includes('新路径')));
		app.vault.offref(ref);
	});
	await test('a file move during a manual path save keeps the latest path in memory and storage', async () => {
		const app = new core.App([]);
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings } });
		const ref = core.watchDataPaths(app, plugin);
		const started = Promise.withResolvers(), release = Promise.withResolvers();
		const writes = [];
		plugin.saveData = async value => {
			writes.push(value);
			started.resolve();
			await release.promise;
		};
		const saving = plugin.saveSettings({ dashboardFile: 'Selected.md' });
		await started.promise;
		move(app, 'Home.md', 'Moved.md');
		release.resolve();
		await saving;
		await plugin.settingsQueue;
		assert.equal(plugin.settings.dashboardFile, 'Moved.md');
		assert.deepEqual(writes.at(-1), plugin.settings);
		app.vault.offref(ref);
	});

	await test('a pending write cannot commit into a file restored during the atomic callback', async () => {
		const { app, home, sync } = await open();
		const replacement = file('Home.md', sample.replace('Ideas', 'Recovered'));
		const original = app.vault.process;
		app.vault.process = async (target, fn) => {
			app.files[0] = replacement;
			app.vault.trigger('delete', home);
			app.vault.trigger('create', replacement);
			return original(target, fn);
		};
		assert.equal(await sync.editTask('todo-1', 0, 'stale'), false);
		await sync.refresh();
		assert.equal(sync.getData().columns[0].cards[0].title, 'Recovered');
		assert.equal(app.modifyCount, 0);
		assert.equal(home.text, sample);
		app.vault.process = original;
		assert.equal(await sync.editTask('todo-1', 0, 'new edit'), true);
		assert.ok(replacement.text.includes('new edit'));
		sync.destroy();
	});
	await test('a missing live dashboard cannot be recreated by a second view while awaiting restoration', async () => {
		const { app, home, sync } = await open();
		app.files.length = 0;
		app.vault.trigger('delete', home);
		const other = new core.SyncEngine(app, settings, 'backups');
		await other.init();
		assert.equal(app.files.length, 0);
		assert.ok(other.blockedReason);
		const restored = await app.vault.create('Home.md', '');
		await Promise.all([sync.refresh(), other.refresh()]);
		assert.ok(sync.blockedReason && other.blockedReason);
		restored.text = sample;
		await Promise.all([sync.refresh(), other.refresh()]);
		assert.ok(!sync.blockedReason && !other.blockedReason);
		sync.destroy();
		other.destroy();
	});
	await test('invalid locations and occupied parent paths fail closed, and retry handles a repaired folder', async () => {
		for (const path of ['../Home.md', 'Calendar.md', 'Parent/Home.md', '.obsidian/Home']) {
			const app = new core.App([file('Parent', 'keep')]);
			const sync = new core.SyncEngine(app, { ...settings, dashboardFile: path }, 'backups');
			await sync.init();
			assert.ok(sync.blockedReason);
			assert.equal(app.files.length, 1);
			assert.equal(app.folders.size, 0);
			if (path === 'Parent/Home.md') {
				app.files.length = 0;
				await sync.retry();
				assert.equal(sync.blockedReason, undefined);
				assert.ok(app.vault.getFileByPath(path));
			}
			sync.destroy();
		}
	});

	await test('nested data paths create missing ancestors and calendar creation rejects a raced file', async () => {
		const app = new core.App([]);
		const sync = new core.SyncEngine(app, { ...settings, dashboardFile: 'New/Deep/Home' }, 'backups');
		await sync.init();
		assert.deepEqual([...app.folders.keys()], ['New', 'New/Deep']);
		assert.equal(sync.dashboardPath, 'New/Deep/Home.md');
		const create = app.vault.createFolder;
		app.vault.createFolder = async path => {
			const result = await create(path);
			app.files.push(file('Plans/Day.md', 'keep'));
			return result;
		};
		await assert.rejects(core.saveCalendar(app, 'Plans/Day.md', null, null, { date: '2026-12-01', title: 'test', time: '', notes: '' }));
		assert.equal(app.files.filter(f => f.path === 'Plans/Day.md').length, 1);
		sync.destroy();
	});
}
