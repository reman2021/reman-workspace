import assert from 'node:assert/strict';

export async function checkLiveRefresh(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 1000 } });
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.clock.install({ time: new Date(2026, 11, 27, 23, 58) });
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		await page.evaluate(() => {
			const { app } = dashboard;
			const file = app.vault.getFileByPath('2026-12-27.md');
			const canvas = document.querySelector('[data-card-id=tracker-1] canvas');
			const chart = window.core.Chart.getChart(canvas);
			const update = chart.update.bind(chart);
			const heat = () => document.querySelector('.dashboard-heatmap-item-cell[data-reading-day="2026-12-27"]');
			const state = window.live = { canvas, chart, file, heat, updates: 0, week: document.querySelector('.dashboard-sidebar-week-cell') };
			chart.update = mode => { if (mode === 'none') state.updates++; return update(mode); };
			heat().focus();
			file.frontmatter.fitness = 77;
			for (let i = 0; i < 4; i++) {
				app.vault.trigger('modify', file);
				app.metadataCache.trigger('changed', file);
			}
		});
		await page.clock.fastForward(350);
		assert.deepEqual(await page.evaluate(() => {
			window.live.cell = window.live.heat();
			return [window.live.chart === window.core.Chart.getChart(window.live.canvas), window.live.chart.data.datasets[0].data.at(-1),
				...Array.from(document.querySelectorAll('[data-card-id=tracker-1] .dashboard-tracker-stat-value'), n => n.textContent).slice(0, 2),
				window.live.cell.getAttribute('aria-label'), document.activeElement === window.live.cell, window.live.updates];
		}), [true, 77, '77', '14.9', '2026-12-27: 77', true, 1]);
		await page.evaluate(() => {
			dashboard.app.metadataCache.trigger('changed', window.live.file);
			dashboard.app.vault.trigger('modify', dashboard.app.files[2]);
		});
		await page.clock.fastForward(350);
		assert.deepEqual(await page.evaluate(() => [window.live.updates, window.live.cell === window.live.heat()]), [1, true]);
		await page.evaluate(() => {
			const { app } = dashboard;
			const read = app.vault.getMarkdownFiles;
			window.live.scans = 0;
			app.vault.getMarkdownFiles = () => { window.live.scans++; return read(); };
			app.files[0].frontmatter = { date: '2026-12-27', fitness: 1 };
			app.metadataCache.trigger('changed', app.files[0]);
		});
		await page.clock.fastForward(350);
		assert.deepEqual(await page.evaluate(() => [window.live.scans, window.live.updates, window.live.heat().getAttribute('aria-label')]),
			[0, 1, '2026-12-27: 39']);
		await page.evaluate(() => {
			const { app } = dashboard;
			delete app.files[0].frontmatter.fitness;
			app.metadataCache.trigger('changed', app.files[0]);
			window.live.extra = new window.core.TFile('Folder/entry.md', '', { date: '2026-12-27', fitness: 3 });
			app.files.push(window.live.extra);
			app.vault.trigger('create', window.live.extra);
		});
		await page.clock.fastForward(350);
		assert.deepEqual(await page.evaluate(() => [window.live.updates, window.live.heat().getAttribute('aria-label')]), [1, '2026-12-27: 40']);
		await page.evaluate(() => {
			const old = window.live.extra.path;
			window.live.extra.path = 'Folder/moved.md';
			window.live.extra.frontmatter.fitness = 5;
			dashboard.app.vault.trigger('rename', window.live.extra, old);
		});
		await page.clock.fastForward(350);
		assert.equal(await page.evaluate(() => window.live.heat().getAttribute('aria-label')), '2026-12-27: 41');
		await page.evaluate(() => {
			const { app } = dashboard;
			app.files.splice(app.files.indexOf(window.live.extra), 1);
			app.vault.trigger('delete', window.live.extra);
			window.live.file.frontmatter.fitness = 9;
			app.metadataCache.trigger('changed', window.live.file);
		});
		await page.clock.fastForward(350);
		assert.deepEqual(await page.evaluate(() => [window.live.updates, window.live.heat().getAttribute('aria-label')]), [2, '2026-12-27: 9']);

		await page.locator('.dashboard-sidebar-week-cell--today').click();
		await page.waitForSelector('.db-cal-today');
		await page.clock.fastForward(120000);
		assert.deepEqual(await page.evaluate(() => [
			window.live.week === document.querySelector('.dashboard-sidebar-week-cell'),
			document.querySelector('.dashboard-sidebar-week-cell--today').dataset.date,
			document.querySelector('.db-cal-day[aria-current=date]').closest('[data-date]').dataset.date,
			document.querySelector('.db-cal-cell.is-selected').dataset.date,
			window.live.chart.data.labels.at(-1), window.live.updates,
		]), [true, '2026-12-28', '2026-12-28', '2026-12-27', '12-28', 3]);
		await page.locator('.db-cal-today').click();
		assert.equal(await page.locator('.db-cal-cell.is-selected').getAttribute('data-date'), '2026-12-28');
		await page.clock.setSystemTime(new Date(2027, 0, 1, 8));
		await page.evaluate(() => {
			window.dispatchEvent(new Event('focus'));
			document.dispatchEvent(new Event('visibilitychange'));
			window.dispatchEvent(new Event('pageshow'));
		});
		await page.locator('.db-cal-today').click();
		assert.deepEqual(await page.evaluate(() => [
			document.querySelector('.db-cal-cell.is-selected').dataset.date,
			window.live.chart.data.labels.at(-1), window.live.updates,
		]), ['2027-01-01', '01-01', 4]);
		await page.locator('.db-cal-bar .mod-cta').click();
		const title = page.locator('.db-cal-form').getByLabel('标题');
		await title.fill('跨日草稿');
		await page.clock.setSystemTime(new Date(2027, 0, 2, 8));
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		assert.equal(await title.inputValue(), '跨日草稿');
		assert.equal(await page.locator('.db-cal-form [type=date]').inputValue(), '2027-01-01');
		await page.evaluate(() => dashboard.view.calendar.close());
		await page.evaluate(() => {
			for (const file of dashboard.app.files.filter(f => f.frontmatter.fitness)) {
				delete file.frontmatter.fitness;
				dashboard.app.metadataCache.trigger('changed', file);
			}
		});
		await page.clock.fastForward(350);
		assert.equal(await page.locator('.dashboard-tracker-empty').count(), 1);
		assert.equal(await page.evaluate(() => !!window.core.Chart.getChart(window.live.canvas)), false);
		await page.evaluate(async () => {
			const f = await dashboard.app.vault.create('2027-01-02.md', '');
			await dashboard.app.fileManager.processFrontMatter(f, fm => { fm.fitness = 12; });
		});
		await page.clock.fastForward(350);
		assert.equal(await page.evaluate(() => window.core.Chart.getChart(document.querySelector('canvas')).data.datasets[0].data.at(-1)), 12);
		await checkShortcuts(page);
		await checkUsageSave(page);
		assert.deepEqual(await page.evaluate(async () => {
			const { view, app } = dashboard;
			app.metadataCache.trigger('changed', window.live.file);
			await view.onClose();
			return [app.metadataCache.count(), view.fileRefreshTimer, Object.keys(window.core.Chart.instances).length];
		}), [0, undefined, 0]);
		assert.deepEqual(errors, []);
		console.log('PASS live charts, merged updates, midnight and resume, duplicate shortcuts, file choice and usage rollback');
	} finally {
		await page.close();
	}
}

async function checkShortcuts(page) {
	const names = () => page.locator('.dashboard-qa-name').allTextContents();
	await page.evaluate(async () => {
		const { sync } = dashboard.view;
		await sync.addQuickAction({ name: 'Second', target: 'Learning/Learning.md', type: 'file', icon: 'file-text' });
		await sync.reorderQuickActions(['c:Learning/Learning.md', 'c:Learning/Learning.md']);
	});
	assert.deepEqual(await names(), ['Learning', 'Second', '新建笔记']);
	await page.evaluate(() => dashboard.view.sync.reorderQuickActions(['d:2:Learning/Learning.md', 'c:Learning/Learning.md']));
	assert.deepEqual(await names(), ['Second', 'Learning', '新建笔记']);
	await page.evaluate(() => dashboard.view.sync.removeQuickActionByKey('c:Learning/Learning.md'));
	assert.deepEqual(await names(), ['Second', '新建笔记']);
	assert.deepEqual(await page.evaluate(() => dashboard.view.sync.getData().quickActionOrder), ['c:Learning/Learning.md']);
	await page.evaluate(() => dashboard.view.navigateToPath('OldFolder/中文.md'));
	assert.deepEqual(await page.evaluate(() => dashboard.app.opened), []);
	await page.getByRole('menuitemradio', { name: 'Plan/中文.md' }).click();
	await page.evaluate(() => dashboard.view.navigateToPath('Learning/中文'));
	assert.deepEqual(await page.evaluate(() => dashboard.app.opened), ['Plan/中文.md', 'Learning/中文.md']);
	await page.evaluate(() => dashboard.view.executeAction({ type: 'command', target: 'missing' }));
	assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /命令不可用/);
}

async function checkUsageSave(page) {
	await page.evaluate(() => {
		const { app, plugin } = dashboard;
		const key = 'reman-workspace-usage-device';
		app.saveLocalStorage(key, { intervalMinutes: 7 });
		const original = app.saveLocalStorage.bind(app);
		window.saveTest = { mode: 'local', saves: 0, configs: 0, key };
		app.saveLocalStorage = (k, value) => {
			if (k === key && window.saveTest.mode === 'local') throw new Error('quota');
			original(k, value);
		};
		plugin.usageCollector = { configure: () => window.saveTest.configs++ };
		plugin.saveData = async next => {
			window.saveTest.saves++;
			if (window.saveTest.mode === 'shared') throw new Error('secret');
			window.saveTest.saved = next;
		};
		window.core.DashboardPlugin.prototype.manageUsage.call(plugin);
	});
	const dialog = page.locator('.dashboard-usage-settings');
	const toggle = dialog.locator('input[type=checkbox]').first();
	await toggle.check();
	const save = dialog.getByText('保存', { exact: true });
	for (const [mode, count, warning] of [['local', 0, /本机采集设置/], ['shared', 1, /用量设置保存失败/]]) {
		await page.evaluate(mode => { window.saveTest.mode = mode; }, mode);
		await save.click();
		const state = await page.evaluate(() => [window.core.Notice.messages.at(-1), window.saveTest.saves, window.saveTest.configs,
			dashboard.plugin.settings.usageItems.length, dashboard.app.loadLocalStorage(window.saveTest.key)]);
		assert.match(state[0], warning);
		assert.deepEqual(state.slice(1), [count, 0, 0, { intervalMinutes: 7 }]);
		assert.ok(await toggle.isChecked());
	}
	await page.evaluate(() => { window.saveTest.mode = 'ok'; });
	await save.click();
	await dialog.waitFor({ state: 'detached' });
	assert.deepEqual(await page.evaluate(() => [window.saveTest.saves, window.saveTest.configs, dashboard.plugin.settings.usageItems.length,
		window.saveTest.saved.usageItems.length, 'variable' in window.saveTest.saved]), [2, 1, 1, 1, false]);
}
