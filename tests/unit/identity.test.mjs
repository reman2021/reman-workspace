import assert from 'node:assert/strict';

export async function runIdentityTests(context) {
	const { test, core, settings } = context;
	await test('settings merge only successful edits, including rapid edits back to the original value', async () => {
		for (const failed of [1, 2, 0]) {
			const app = new core.App([]);
			const writes = [];
			let saved;
			const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
				saveData: async value => {
					writes.push(value);
					if (writes.length === failed) throw new Error('offline');
					saved = value;
				} });
			const tab = new core.DashboardSettingTab(app, plugin);
			tab.containerEl = document.body.createDiv();
			await Promise.all([tab.save('dashboardTitle', 'desk'), tab.save('recentDocCount', 11)]);
			assert.equal(saved.dashboardTitle, failed === 1 ? '' : 'desk');
			assert.equal(saved.recentDocCount, failed === 2 ? 5 : 11);
			assert.deepEqual(plugin.settings, saved);
			await Promise.all([tab.save('dashboardTitle', 'next'), tab.save('dashboardTitle', 'next'),
				tab.save('dashboardTitle', saved.dashboardTitle)]);
			assert.equal(writes.length, 4);
			assert.equal(saved.dashboardTitle, failed === 1 ? '' : 'desk');
			assert.deepEqual(plugin.settings, saved);
		}
	});

	await test('invalid settings cannot create a fallback home or overwrite damaged configuration', async () => {
		const app = new core.App([]);
		const path = '.obsidian/plugins/apex-dashboard/data.json';
		const plugin = Object.assign(new core.DashboardPlugin(), { app });
		const writes = [];
		plugin.saveData = async value => writes.push(value);
		const valid = { id: 'a', name: 'A', tasks: ['test'] };
		const bad = { language: 'xx', dashboardFile: 12, calendarFile: '../bad', recentDocCount: 99,
			openDashboardOnStartup: 'false', dashboardTitle: 'safe', taskTemplates: [valid, { ...valid, tasks: [1] }],
			usageItems: [null, { key: 'lisahost', name: 'Lisa', lisaDisplay: 1 }, { key: '', name: 'qty', unit: 'u', remaining: 0 }] };
		for (const [current, legacy] of [[bad], [null, JSON.stringify(bad)], [null, '{'], [false]]) {
			if (legacy) app.backups.set(path, legacy);
			plugin.loadData = async () => current;
			const before = core.Notice.messages.length;
			await plugin.loadSettings();
			assert.equal(core.Notice.messages.length, before + 1);
			assert.equal(core.t('main.openDashboard'), 'Open dashboard');
			assert.equal(plugin.settings.openDashboardOnStartup, false);
			assert.equal(plugin.settings.recentDocCount, 5);
			assert.throws(() => core.calendarPath(plugin.settings));
			const sync = new core.SyncEngine(app, plugin.settings, 'backups');
			await sync.init();
			assert.ok(sync.blockedReason);
			assert.equal(app.files.length, 0);
			sync.destroy();
			if (plugin.settings.dashboardTitle) {
				assert.deepEqual(plugin.settings.taskTemplates, [valid]);
				assert.deepEqual(plugin.settings.usageItems.map(i => i.remaining), [0]);
			}
			assert.equal(writes.length, 0);
			if (legacy) assert.equal(app.backups.get(path), legacy);
		}
		plugin.loadData = async () => { throw new Error('unreadable'); };
		await plugin.loadSettings();
		await assert.rejects(plugin.saveSettings({ dashboardTitle: 'new' }));
		assert.equal(writes.length, 0);
		plugin.loadData = async () => bad;
		await plugin.loadSettings();
		await plugin.saveSettings({ dashboardFile: 'Repaired.md' });
		assert.equal(writes[0].dashboardFile, 'Repaired.md');
		core.setLanguage('zh');
	});

	await test('a failed non-text preference only resets its own control, preserving other input and focus', async () => {
		const app = new core.App([]);
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
			saveData: async () => { throw new Error('offline'); } });
		const tab = new core.DashboardSettingTab(app, plugin);
		tab.containerEl = document.body.createDiv();
		tab.display();
		const title = tab.containerEl.querySelector('input[type=text]');
		const toggle = tab.containerEl.querySelector('input[type=checkbox]');
		const slider = tab.containerEl.querySelector('input[type=range]');
		title.value = '未提交';
		title.dispatchEvent(new Event('input'));
		title.focus();
		toggle.checked = true;
		slider.value = '11';
		for (const control of [toggle, slider]) {
			control.dispatchEvent(new Event('change'));
			await new Promise(resolve => setImmediate(resolve));
			assert.equal(document.activeElement, title);
			assert.equal(title.value, '未提交');
		}
		assert.equal(toggle.checked, false);
		assert.equal(slider.value, '5');
		assert.equal(tab.containerEl.querySelector('.db-setting-count').textContent, '5');
	});

	await test('host blur before a handled Escape cancels title and path changes without losing ordinary blur saves', async () => {
		const app = new core.App([]);
		const writes = [];
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
			refreshAllDashboards() {}, saveData: async data => { writes.push(data); } });
		const tab = new core.DashboardSettingTab(app, plugin);
		tab.containerEl = document.body.createDiv();
		tab.display();
		const [title, home, calendar] = tab.containerEl.querySelectorAll('.db-setting-text input');
		const nextTask = () => new Promise(resolve => window.setTimeout(resolve, 0));
		for (const input of [title, home, calendar]) {
			const original = input.value;
			input.focus();
			input.value = 'Unwanted.md';
			input.dispatchEvent(new Event('input'));
			input.dispatchEvent(new Event('change'));
			input.blur();
			const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
			escape.preventDefault();
			input.dispatchEvent(escape);
			await nextTask();
			assert.equal(input.value, original);
			assert.equal(writes.length, 0);
		}
		home.focus();
		home.value = 'Intended.md';
		home.dispatchEvent(new Event('input'));
		home.dispatchEvent(new Event('change'));
		home.blur();
		await nextTask();
		assert.equal(writes.length, 1);
		assert.equal(writes[0].dashboardFile, 'Intended.md');
	});

	await test('ordinary blur survives leaving settings while a newer draft or Escape supersedes an old read', async () => {
		const app = new core.App([context.file('Existing.md', context.fixture)]);
		const writes = [];
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
			refreshAllDashboards() {}, saveData: async value => { writes.push(value); } });
		const tab = new core.DashboardSettingTab(app, plugin);
		const show = () => {
			tab.containerEl = document.body.createDiv();
			tab.display();
			return tab.containerEl.querySelectorAll('.db-setting-text input');
		};
		const blur = (field, value) => {
			field.focus();
			field.value = value;
			field.dispatchEvent(new Event('input'));
			field.dispatchEvent(new Event('change'));
			field.blur();
		};
		const next = () => new Promise(resolve => window.setTimeout(resolve, 0));
		const [title,, calendar] = show();
		blur(title, 'Desk');
		blur(calendar, 'Next');
		tab.containerEl.remove();
		await next();
		await plugin.settingsQueue;
		assert.equal(writes.length, 2);
		assert.equal(writes.at(-1).dashboardTitle, 'Desk');
		assert.equal(writes.at(-1).calendarFile, 'Next.md');
		for (const action of ['escape', 'draft', 'newer', 'invalid', 'detached']) {
			const gate = Promise.withResolvers();
			app.vault.read = () => gate.promise;
			const [, path] = show();
			blur(path, 'Existing');
			await next();
			tab.containerEl.remove();
			const before = core.Notice.messages.length;
			const count = writes.length;
			if (action === 'escape' || action === 'draft' || action === 'newer') {
				const [, reopened] = show();
				assert.equal(reopened.value, 'Existing');
				if (action === 'escape') reopened.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
				else {
					reopened.value = 'Newer';
					reopened.dispatchEvent(new Event('input'));
					if (action === 'newer') reopened.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
				}
				gate.resolve(context.fixture);
				await next();
				assert.equal(reopened.value, action === 'escape' ? 'Home' : action === 'newer' ? 'Newer.md' : 'Newer');
				assert.equal(writes.length, count + Number(action === 'newer'));
				tab.containerEl.remove();
			} else {
				gate.resolve(action === 'invalid' ? 'unrelated note' : context.fixture);
				await next();
				assert.equal(core.Notice.messages.length, before + Number(action === 'invalid'));
				assert.equal(writes.length, count + Number(action === 'detached'));
			}
		}
		assert.equal(plugin.settings.dashboardFile, 'Existing.md');
	});

	await test('Escape during a slow save restores the last submitted title without overwriting newer edits', async () => {
		for (const failure of [false, true]) for (const draft of [false, true]) {
			const app = new core.App([]);
			const gate = Promise.withResolvers();
			let count = 0;
			const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings, dashboardTitle: 'original' },
				refreshAllDashboards() {}, saveData: async () => { count++; await gate.promise; } });
			const tab = new core.DashboardSettingTab(app, plugin);
			tab.containerEl = document.body.createDiv();
			const reopen = () => {
				tab.display();
				return tab.containerEl.querySelector('input[type=text]');
			};
			let title = reopen();
			const press = (key, options = {}) => title.dispatchEvent(new KeyboardEvent('keydown', { key, ...options }));
			title.value = 'submitted';
			title.dispatchEvent(new Event('input'));
			press('Enter', { isComposing: true });
			press('Escape', { isComposing: true });
			press('Enter', { repeat: true });
			await Promise.resolve();
			assert.equal(count, 0);
			assert.equal(title.value, 'submitted');
			press('Enter');
			await Promise.resolve();
			assert.equal(count, 1);
			title = reopen();
			assert.equal(title.value, 'submitted');
			title.value = 'cancelled';
			title.dispatchEvent(new Event('input'));
			title.dispatchEvent(new Event('change'));
			press('Escape');
			assert.equal(title.value, 'submitted');
			if (draft) {
				title.value = 'new draft';
				title.dispatchEvent(new Event('input'));
			}
			if (failure) gate.reject(new Error('failed'));
			else gate.resolve();
			await new Promise(resolve => window.setTimeout(resolve, 0));
			assert.equal(count, 1);
			assert.equal(plugin.settings.dashboardTitle, failure ? 'original' : 'submitted');
			assert.equal(title.value, draft ? 'new draft' : plugin.settings.dashboardTitle);
			assert.equal(title.getAttribute('aria-invalid'), null);
			tab.containerEl.remove();
		}
	});

	await test('reopened controls show pending settings and follow the final language, toggle and slider result', async () => {
		for (const failure of [false, true]) {
			const app = new core.App([]);
			const gate = Promise.withResolvers();
			const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
				refreshAllDashboards() {}, saveData: () => gate.promise });
			const tab = new core.DashboardSettingTab(app, plugin);
			tab.containerEl = document.body.createDiv();
			const controls = () => {
				tab.display();
				return ['select', 'input[type=checkbox]', 'input[type=range]'].map(selector => tab.containerEl.querySelector(selector));
			};
			const [language, enabled, count] = controls();
			language.value = 'en';
			enabled.checked = true;
			count.value = '9';
			for (const field of [language, enabled, count]) field.dispatchEvent(new Event('change'));
			const [current, toggle, slider] = controls();
			const state = () => [current.value, toggle.checked, slider.value, tab.containerEl.querySelector('.db-setting-count').textContent];
			assert.deepEqual(state(), ['en', true, '9', '9']);
			if (failure) gate.reject(new Error('failed'));
			else gate.resolve();
			await new Promise(resolve => setImmediate(resolve));
			assert.deepEqual(state(), failure ? ['zh', false, '5', '5'] : ['en', true, '9', '9']);
			assert.equal(current.getAttribute('aria-label'), core.t('settings.language'));
			tab.containerEl.remove();
			core.setLanguage('zh');
		}
	});

	await test('language changes keep the active input, uncommitted drafts and subsequent save feedback', async () => {
		for (const action of ['draft', 'saved', 'rejected']) {
			const app = new core.App([]);
			const gate = Promise.withResolvers();
			const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings },
				refreshAllDashboards() {},
				saveData: async next => {
					if (next.dashboardTitle && action === 'rejected') throw Error('offline');
					await gate.promise;
				} });
			const tab = new core.DashboardSettingTab(app, plugin);
			tab.containerEl = document.body.createDiv();
			tab.display();
			const language = tab.containerEl.querySelector('select');
			language.value = 'en';
			language.dispatchEvent(new Event('change'));
			await Promise.resolve();
			const title = tab.containerEl.querySelector('input[type=text]');
			title.focus();
			title.value = 'My draft';
			title.dispatchEvent(new Event('input'));
			if (action !== 'draft') title.dispatchEvent(new Event('change'));
			gate.resolve();
			await new Promise(resolve => window.setTimeout(resolve, 0));
			await new Promise(resolve => setImmediate(resolve));
			assert.ok(document.activeElement === title);
			assert.equal(title.value, 'My draft');
			assert.equal(title.getAttribute('aria-label'), 'Dashboard title');
			assert.equal(title.getAttribute('aria-invalid'), action === 'rejected' ? 'true' : null);
			assert.equal(plugin.settings.dashboardTitle, action === 'saved' ? 'My draft' : '');
			assert.equal(tab.containerEl.querySelectorAll('.db-setting-text .setting-item-description').length, 3);
			tab.containerEl.remove();
			core.setLanguage('zh');
		}
	});

	await test('unloading while settings are pending does not restart collectors or reopen a leaf', async () => {
		const app = new core.App([]);
		const gate = Promise.withResolvers();
		const plugin = Object.assign(new core.DashboardPlugin(), { app, loadData: () => gate.promise });
		const starting = plugin.onload();
		await Promise.resolve();
		plugin.onunload();
		gate.resolve({ language: 'en', openDashboardOnStartup: true });
		await starting;
		assert.equal(plugin.usageCollector, undefined);
		assert.equal(core.t('settings.language'), '语言');
		let opened = false;
		app.workspace.getLeaf = () => { opened = true; };
		await plugin.openDashboard();
		assert.equal(opened, false);
	});

	await test('a reload waits for older settings writes and ignores late events from the unloaded instance', async () => {
		for (const fail of [false, true]) {
			const app = new core.App([]);
			const gate = Promise.withResolvers();
			let disk = { ...settings };
			const old = Object.assign(new core.DashboardPlugin(), { app, settings: { ...disk }, saveData: async value => {
				await gate.promise;
				if (fail) throw Error('offline');
				disk = value;
			} });
			const first = old.saveSettings({ dashboardTitle: 'old' });
			await Promise.resolve();
			const queued = old.saveSettings({ recentDocCount: 8 });
			old.onunload();
			let reads = 0;
			const fresh = Object.assign(new core.DashboardPlugin(), { app,
				loadData: async () => { reads++; return disk; }, saveData: async value => { disk = value; } });
			const loading = fresh.loadSettings();
			await new Promise(resolve => setImmediate(resolve));
			assert.equal(reads, 0);
			gate.resolve();
			if (fail) await Promise.all([assert.rejects(first), assert.rejects(queued)]);
			else await Promise.all([first, queued]);
			await loading;
			assert.equal(fresh.settings.dashboardTitle, fail ? '' : 'old');
			await fresh.saveSettings({ dashboardTitle: 'new' });
			await assert.rejects(old.saveSettings({ dashboardTitle: 'late' }));
			assert.equal(disk.dashboardTitle, 'new');
			assert.equal(disk.recentDocCount, fail ? settings.recentDocCount : 8);
		}
	});

	await test('ambiguous template and provider keys cannot select the wrong entry or erase the original arrays', async () => {
		const app = new core.App([]);
		const template = { id: 'dup', name: 'A', tasks: ['a'] };
		const manual = { key: '', name: 'manual', unit: 'u', remaining: 0 };
		const unique = { ...template, id: 'other' };
		const taskTemplates = [template, { ...template, name: 'B' }, unique];
		const usageItems = [{ key: 'chatgpt', name: 'A' }, { key: 'chatgpt', name: 'B' }, manual, manual];
		let disk = { ...settings, taskTemplates, usageItems };
		const plugin = Object.assign(new core.DashboardPlugin(), { app, loadData: async () => disk,
			saveData: async value => { disk = value; } });
		const before = core.Notice.messages.length;
		await plugin.loadSettings();
		assert.equal(core.Notice.messages.length, before + 1);
		assert.deepEqual(plugin.settings.taskTemplates, [unique]);
		assert.deepEqual(plugin.settings.usageItems.map(i => i.name), ['manual', 'manual']);
		await plugin.saveSettings({ recentDocCount: 6 });
		assert.deepEqual(disk.taskTemplates, taskTemplates);
		assert.deepEqual(disk.usageItems, usageItems);
		await assert.rejects(plugin.saveSettings({ taskTemplates: [] }));
		await assert.rejects(plugin.saveSettings({ usageItems: [] }));
	});

	await test('a nullish host read cannot replace an existing data.json with defaults or legacy settings', async () => {
		for (const [result, dir] of [[undefined, '.custom/plugins/current'], [null, undefined]]) {
			const app = new core.App([]);
			const plugin = Object.assign(new core.DashboardPlugin(), { app, manifest: { id: core.PLUGIN_ID, dir } });
			const path = (dir ?? '.obsidian/plugins/' + core.PLUGIN_ID) + '/data.json';
			app.backups.set(path, '{invalid');
			app.backups.set('.obsidian/plugins/apex-dashboard/data.json', JSON.stringify({ dashboardFile: 'Legacy.md' }));
			plugin.loadData = async () => result;
			const writes = [];
			plugin.saveData = async value => writes.push(value);
			await plugin.loadSettings();
			assert.equal(plugin.settings.dashboardFile, '');
			await assert.rejects(plugin.saveSettings({ dashboardTitle: 'unrelated' }));
			assert.equal(writes.length, 0);
			app.backups.delete(path);
			await plugin.loadSettings();
			assert.equal(plugin.settings.dashboardFile, 'Legacy.md');
			assert.equal(writes.length, 1);
		}
		core.setLanguage('zh');
	});

	await test('an unavailable legacy file cannot be shadowed by a new default settings file', async () => {
		for (const failure of ['exists', 'read', 'json', 'shape']) {
			const app = new core.App([]);
			const path = '.obsidian/plugins/apex-dashboard/data.json';
			const adapter = app.vault.adapter;
			const original = { ...adapter };
			const plugin = Object.assign(new core.DashboardPlugin(), { app });
			let current = null;
			plugin.loadData = async () => current;
			plugin.saveData = async value => { current = value; };
			if (failure === 'exists' || failure === 'read') adapter[failure] = async () => { throw Error('offline'); };
			app.backups.set(path, failure === 'shape' ? '[]' : '{');
			await plugin.loadSettings();
			await assert.rejects(plugin.saveSettings({ dashboardTitle: 'new' }));
			assert.equal(current, null);
			Object.assign(adapter, original);
			app.backups.set(path, JSON.stringify({ dashboardFile: 'Old.md', language: 'zh' }));
			await plugin.loadSettings();
			assert.equal(current.dashboardFile, 'Old.md');
			assert.equal(plugin.settings.dashboardFile, 'Old.md');
		}
	});

	await test('editing unrelated settings does not delete malformed templates or usage records', async () => {
		const app = new core.App([]);
		const invalid = { taskTemplates: [{ id: 'bad', name: 'old', tasks: [1] }], usageItems: [{ key: 2 }] };
		let current = { ...settings, ...invalid };
		const plugin = Object.assign(new core.DashboardPlugin(), { app });
		plugin.loadData = async () => current;
		plugin.saveData = async next => { current = next; };
		await plugin.loadSettings();
		await plugin.saveSettings({ recentDocCount: 7 });
		assert.equal(current.recentDocCount, 7);
		for (const key of ['taskTemplates', 'usageItems']) {
			assert.deepEqual(plugin.settings[key], []);
			assert.deepEqual(current[key], invalid[key]);
			await assert.rejects(plugin.saveSettings({ [key]: [] }));
		}
		current = { ...settings };
		await plugin.loadSettings();
		await plugin.saveSettings({ taskTemplates: [] });
	});

	await test('startup, ribbon and command share one open, report once and allow retry with a legacy leaf', async () => {
		const app = new core.App([]);
		const plugin = Object.assign(new core.DashboardPlugin(), { app });
		const pending = Promise.withResolvers();
		const allocations = [];
		const leaf = { setViewState: () => pending.promise };
		app.workspace.getLeavesOfType = () => [];
		app.workspace.getLeaf = mode => { allocations.push(mode); return leaf; };
		const before = core.Notice.messages.length;
		const first = plugin.openDashboard(true);
		assert.equal(first, plugin.openDashboard());
		pending.reject(new Error('failed'));
		await first;
		assert.equal(core.Notice.messages.length, before + 1);
		let revealed;
		const legacy = { setViewState: async () => {} };
		app.workspace.getLeavesOfType = type => type === core.LEGACY_DASHBOARD_VIEW_TYPE ? [legacy] : [];
		app.workspace.revealLeaf = async () => { throw new Error('reveal'); };
		await plugin.openDashboard();
		assert.equal(core.Notice.messages.length, before + 2);
		app.workspace.revealLeaf = async target => { revealed = target; };
		await plugin.openDashboard();
		assert.equal(revealed, legacy);
		assert.deepEqual(allocations, [false]);
	});

	await test('new and legacy view types open through the compatibility identity', () => {
		const app = new core.App([]), plugin = { app, manifest: { id: core.PLUGIN_ID }, settings, saveSettings: async () => {} };
		assert.equal(new core.DashboardView({ app }, plugin).getViewType(), 'reman-workspace-view');
		assert.equal(new core.DashboardView({ app }, plugin, core.LEGACY_DASHBOARD_VIEW_TYPE).getViewType(), 'apex-dashboard-view');
	});

	await test('legacy plugin settings and view state migrate only when new identity data is absent', async () => {
		const app = new core.App([]);
		app.backups.set('.obsidian/plugins/apex-dashboard/data.json', JSON.stringify({ dashboardTitle: 'Legacy title', language: 'en', stylePreset: 'carbon' }));
		let migrated;
		const plugin = new core.DashboardPlugin(); plugin.app = app;
		plugin.loadData = async () => null; plugin.saveData = async value => { migrated = value; };
		await plugin.loadSettings();
		assert.equal(plugin.settings.dashboardTitle, 'Legacy title'); assert.equal(plugin.settings.stylePreset, 'default'); assert.equal(migrated.stylePreset, 'default');
		app.saveLocalStorage(core.LEGACY_SIDEBAR_PINNED_STORAGE_KEY, 'true');
		app.saveLocalStorage(core.LEGACY_BANNER_COLLAPSED_STORAGE_KEY, 'true');
		const view = new core.DashboardView({ app }, { app, manifest: { id: core.PLUGIN_ID }, settings: plugin.settings, saveSettings: async () => {} });
		assert.equal(view.sidebarPinned, true); assert.equal(view.bannerCollapsed, true);
		let newSaveCalled = false;
		const current = new core.DashboardPlugin(); current.app = app;
		current.loadData = async () => ({ dashboardTitle: 'Current title', stylePreset: 'nordic' }); current.saveData = async () => { newSaveCalled = true; };
		await current.loadSettings();
		assert.equal(current.settings.dashboardTitle, 'Current title'); assert.equal(current.settings.stylePreset, 'default'); assert.equal(newSaveCalled, false);
	});
}
