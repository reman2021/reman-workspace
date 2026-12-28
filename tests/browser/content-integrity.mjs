import assert from 'node:assert/strict';

export async function checkContentIntegrity(page) {
	try {
		await page.evaluate(() => {
			const { app } = dashboard;
			const home = app.files[0];
			home.frontmatter = { dashboard: true, tags: ['Course'], total: 8 };
			app.metadataCache.trigger('changed', home);
			app.metadataCache.trigger('changed', app.files[1]);
		});
		const row = page.locator('tr[data-library-file="Home.md"]');
		await row.waitFor();
		assert.equal(await row.locator('.dashboard-library-table-editable').count(), 0);
		await row.locator('td').nth(2).dblclick();
		assert.equal(await row.locator('input').count(), 0);
		assert.equal(await row.locator('[role=link]').count(), 1);
		const normal = page.locator('tr[data-library-file="Learning/中文.md"] .dashboard-library-table-editable').last();
		await normal.press('F2');
		await normal.locator('input').waitFor();
		await page.keyboard.press('Escape');
		await normal.press('F2');
		await normal.locator('input').fill('999');
		await page.evaluate(async () => {
			const { app, plugin } = dashboard;
			const other = new window.core.SyncEngine(app, { ...plugin.settings, dashboardFile: app.files[1].path }, 'backups');
			await other.init();
			window.otherHome = other;
		});
		await page.keyboard.press('Enter');
		assert.equal(await page.evaluate(() => dashboard.app.files[1].frontmatter.total), 5);
		await page.evaluate(() => window.otherHome.destroy());

		await page.setViewportSize({ width: 390, height: 780 });
		await page.evaluate(() => document.body.classList.add('theme-dark', 'is-mobile'));
		await page.locator('.dashboard-source-configure').tap();
		await page.locator('.dashboard-source-config-group input[type=checkbox]').first().check();
		const path = page.locator('.dashboard-source-config-group input[type=text]').first();
		await path.fill('home.md');
		await page.locator('.dashboard-modal-actions .mod-cta').tap();
		assert.equal(await path.getAttribute('aria-invalid'), 'true');
		assert.equal(await path.evaluate(el => el === document.activeElement), true);
		assert.equal(await page.evaluate(() => dashboard.app.backups.size), 0);
		await path.fill('Plan/Other.md');
		assert.equal(await path.getAttribute('aria-invalid'), null);
		await page.keyboard.press('Escape');
		await page.setViewportSize({ width: 1440, height: 1000 });
		await page.reload();
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		await page.evaluate(async () => {
			const { app, view } = dashboard;
			const home = app.files[0];
			home.text = home.text.replace('- [x] Finished', '  - child note\n  - [ ] child\n- [x] Finished');
			await view.sync.refresh();
		});
		const card = page.locator('[data-card-id="todo-1"].dashboard-card');
		await card.locator('.dashboard-task-checkbox').first().click();
		await page.waitForFunction(() => dashboard.app.files[0].text.includes('- [x] Finished\n- [x] Read [[Learning/Learning.md]]\n  - child note\n  - [ ] child'));
		const grips = card.locator('.dashboard-task-item:not([data-subtask]) .dashboard-reorder');
		assert.equal(await grips.count(), 2);
		await grips.first().press('ArrowDown');
		await page.waitForFunction(() => dashboard.app.files[0].text.includes('  - [ ] child\n- [x] Finished'));
		await grips.last().press('ArrowUp');
		await page.waitForFunction(() => dashboard.app.files[0].text.includes('- [x] Finished\n- [x] Read'));
		await card.locator('.dashboard-task-item').nth(1).hover();
		await card.locator('.dashboard-task-delete').nth(1).click();
		assert.ok((await page.locator('.modal').innerText()).includes('子任务'));
		await page.keyboard.press('Escape');
		assert.ok(await page.evaluate(() => dashboard.app.files[0].text.includes('  - child note')));
		console.log('PASS read-only dashboard properties, mobile source guard, nested Todo completion and delete cancellation');
	} finally {
		await page.setViewportSize({ width: 1440, height: 1000 });
		await page.reload();
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
	}
}
