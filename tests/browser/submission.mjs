import assert from 'node:assert/strict';

export async function checkSubmission(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1360, height: 960 }, hasTouch: true });
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		await page.evaluate(async () => {
			const { app, view } = dashboard;
			const types = { due: 'date', starts: 'datetime', old: 'datetime' };
			app.metadataTypeManager = { getAssignedType: key => types[key] };
			Object.assign(app.files[1].frontmatter, { due: '2024-02-29', starts: '2024-02-29T08:35:00', old: '2024-02-29T08:35:00Z' });
			window.writes = 0;
			const process = app.fileManager.processFrontMatter;
			app.fileManager.processFrontMatter = (...args) => { window.writes++; return process(...args); };
			const config = view.sync.getData().columns.find(c => c.name === 'Database').libraryConfig;
			await view.sync.updateLibraryConfig('Database', { ...config, viewMode: 'table', tableColumns: ['due', 'starts', 'old'] });
		});
		const cells = page.locator('[data-column=Database] tr[data-library-file="Learning/中文.md"] td');
		const input = page.locator('.dashboard-library-table-edit-input');
		const fm = () => page.evaluate(() => dashboard.app.files[1].frontmatter);
		await cells.nth(2).press('F2');
		assert.equal(await input.getAttribute('type'), 'datetime-local');
		await input.press('Enter');
		assert.equal((await fm()).starts, '2024-02-29T08:35:00');
		await cells.nth(3).press('F2');
		assert.equal(await input.inputValue(), '2024-02-29T08:35:00Z');
		await input.fill('2025-02-29T01:23');
		await input.press('Enter');
		assert.equal(await input.getAttribute('aria-invalid'), 'true');
		await input.press('Escape');
		assert.equal(await page.evaluate(() => window.writes), 0);
		await cells.nth(1).press('F2');
		assert.equal(await input.getAttribute('type'), 'date');
		await input.press('Backspace');
		assert.ok(await input.evaluate(el => el.validity.badInput));
		await input.blur();
		assert.equal(await input.getAttribute('aria-invalid'), 'true');
		assert.equal((await fm()).due, '2024-02-29');
		assert.equal(await page.evaluate(() => window.writes), 0);
		await input.press('Escape');
		await cells.nth(1).press('F2');
		await input.fill('2028-02-29');
		await input.press('Enter');
		assert.equal((await fm()).due, '2028-02-29');
		await page.setViewportSize({ width: 390, height: 844 });
		await page.evaluate(() => { document.body.className = 'theme-dark'; });
		await cells.nth(2).tap();
		await input.fill('2028-03-01T22:15:30');
		await input.press('Enter');
		assert.equal((await fm()).starts, '2028-03-01T22:15:30');
		await cells.nth(1).tap();
		await input.fill('');
		await input.press('Enter');
		assert.equal(Object.hasOwn(await fm(), 'due'), false);
		await cells.nth(2).tap();
		await input.fill('2028-03-02T21:05');
		await page.evaluate(() => {
			const manager = dashboard.app.fileManager;
			const process = manager.processFrontMatter;
			manager.processFrontMatter = async () => {
				manager.processFrontMatter = process;
				throw new Error('disk full');
			};
		});
		await input.press('Enter');
		await page.evaluate(async () => {
			const { app, view } = dashboard;
			await app.vault.modify(app.files[0], app.files[0].text.replace('### Ideas', '### External change'));
			await view.sync.refresh();
		});
		assert.equal((await fm()).starts, '2028-03-01T22:15:30');
		assert.equal(await input.inputValue(), '2028-03-02T21:05');
		await page.locator('.db-cell-actions [aria-label="保存"]').tap();
		assert.equal((await fm()).starts, '2028-03-02T21:05');

		await page.evaluate(() => {
			const { plugin, app } = dashboard;
			plugin.settings.taskTemplates = [{ id: 'a', name: '晨练', tasks: ['运动'] }];
			window.saves = 0;
			plugin.saveData = () => new Promise((resolve, reject) => {
				window.saves++;
				window.settle = ok => ok ? resolve() : reject(new Error('write failed'));
			});
			new window.core.TemplatePickerModal(app, plugin, () => {}).open();
		});
		await page.locator('.template-modal-manage-btn').tap();
		await page.locator('.template-modal-manage-edit').tap();
		const name = page.locator('.template-modal-input').first();
		await name.fill('新名称');
		const save = page.locator('.template-modal-form-actions .mod-cta');
		await name.press('Control+Enter');
		assert.ok(await name.isDisabled());
		assert.ok(await save.isDisabled());
		assert.equal(await page.locator('.modal-content').getAttribute('aria-busy'), 'true');
		await page.keyboard.press('Escape');
		await page.keyboard.press('Control+Enter');
		for (const selector of ['.modal-close-button', '.modal-bg', '.template-modal-form-actions button']) {
			await page.locator(selector).first().dispatchEvent('click');
		}
		await save.dispatchEvent('click');
		assert.equal(await page.evaluate(() => window.saves), 1);
		await page.evaluate(() => window.settle(false));
		assert.equal(await name.inputValue(), '新名称');
		assert.ok(await name.evaluate(el => el === document.activeElement && !el.disabled));
		assert.equal(await page.locator('.modal-content').getAttribute('aria-busy'), null);
		await save.tap();
		await page.evaluate(() => window.settle(true));
		assert.equal(await page.evaluate(() => window.saves), 2);
		assert.equal(await page.evaluate(() => dashboard.plugin.settings.taskTemplates[0].name), '新名称');
		await page.keyboard.press('Escape');
		assert.equal(await page.locator('.modal-container').count(), 0);
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS local date, datetime, invalid legacy text, slow modal submission, dismissal protection and retry');
	} finally {
		await page.close();
	}
}
