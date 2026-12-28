import assert from 'node:assert/strict';

export async function checkFileLifecycle(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1280, height: 920 }, hasTouch: true });
	page.setDefaultTimeout(6000);
	const errors = [];
	page.on('pageerror', e => errors.push(e.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		const moved = await page.evaluate(async () => {
			const { view, app, plugin } = dashboard;
			const ref = window.core.watchDataPaths(app, plugin);
			const home = app.files[0];
			home.path = 'New/Start.md';
			app.vault.trigger('rename', home, 'Home.md');
			await view.sync.refresh();
			app.vault.offref(ref);
			return [view.dashboardPath, plugin.settings.dashboardFile, app.modifyCount];
		});
		assert.deepEqual(moved, ['New/Start.md', 'New/Start.md', 0]);
		const raw = await page.evaluate(() => {
			const { app } = dashboard;
			const home = app.files.shift();
			app.vault.trigger('delete', home);
			return home.text;
		});
		const warning = page.locator('[data-blocked] [role=alert]');
		assert.match(await warning.innerText(), /移除/);
		const retry = page.getByRole('button', { name: '重新读取主页' });
		await retry.press('Enter');
		assert.equal(await page.evaluate(() => dashboard.app.vault.getFileByPath('New/Start.md')), null);
		await page.setViewportSize({ width: 390, height: 780 });
		await page.evaluate(async () => {
			document.body.className = 'theme-dark is-mobile';
			await dashboard.app.vault.create('New/Start.md', '# Ordinary');
		});
		await page.locator('[data-blocked] [role=alert]').filter({ hasText: '无法识别主页' }).waitFor();
		await page.evaluate(value => {
			dashboard.app.vault.getFileByPath('New/Start.md').text = value;
		}, raw);
		await retry.tap();
		const box = page.locator('.dashboard-card[data-card-id=todo-1] .dashboard-task-checkbox').first();
		await box.tap();
		await page.waitForFunction(() => dashboard.app.vault.getFileByPath('New/Start.md').text.includes('- [x] Read'));
		assert.deepEqual(await page.evaluate(async () => {
			const { app, view } = dashboard;
			await view.sync.writeQueue;
			await view.onClose();
			return [app.modifyCount, app.vault.getFileByPath('Home.md'), app.vault.count()];
		}), [1, null, 0]);
		assert.deepEqual(errors, []);
		console.log('PASS dashboard move, keyboard retry, deleted file protection, mobile recovery and listener cleanup');
	} finally {
		await page.close();
	}
}
