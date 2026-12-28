import assert from 'node:assert/strict';

export async function checkReliability(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1360, height: 960 }, hasTouch: true });
	page.setDefaultTimeout(4500);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	const failNext = () => page.evaluate(() => {
		const vault = dashboard.app.vault;
		const process = vault.process;
		vault.process = async () => {
			vault.process = process;
			throw new Error('disk full');
		};
	});
	const saved = () => page.evaluate(async () => {
		await dashboard.view.sync.writeQueue;
		return dashboard.app.files[0].text;
	});
	try {
		await page.goto(main.url());
		await page.evaluate(() => {
			const { app, view, plugin } = dashboard;
			const data = view.sync.getData();
			const memo = data.columns.find(column => column.name === 'Memo').cards[0];
			const card = { ...memo, get color() {
				if (!window.retryCard) throw new Error('not for display');
				return memo.color;
			} };
			const node = window.core.renderCard(card, 'Memo', 'memo', view.createCallbacks(), app, data, plugin.settings);
			const original = document.querySelector('[data-card-id="memo-1"]');
			window.adjacentMemo = original.nextElementSibling;
			original.replaceWith(node);
		});
		const retry = page.locator('.dashboard-card--error').getByRole('button', { name: '重试' });
		await retry.press('Enter');
		assert.ok(await retry.evaluate(el => el === document.activeElement));
		await page.evaluate(() => { window.retryCard = true; });
		await retry.press('Enter');
		assert.equal(await retry.count(), 0);
		assert.ok(await page.evaluate(() => window.adjacentMemo?.isConnected && !!document.activeElement.closest('[data-card-id="memo-1"]')));
		const name = page.locator('[data-column=Memo] .dashboard-section-title').first();
		await name.press('F2');
		const rename = name.locator('input');
		await rename.fill(' Todo ');
		await rename.press('Enter');
		assert.equal(await rename.getAttribute('aria-invalid'), 'true');
		await rename.press('Escape');
		const add = page.locator('.dashboard-add-section');
		await add.click();
		await add.locator('input').fill('Memo');
		await add.locator('input').press('Enter');
		assert.equal(await add.locator('input').getAttribute('aria-invalid'), 'true');
		await add.locator('input').press('Escape');
		assert.equal(await page.evaluate(() => dashboard.app.modifyCount), 0);

		const task = page.locator('[data-card-id=todo-1] .dashboard-task-text').first();
		await task.press('F2');
		const editor = task.locator('textarea');
		await editor.fill('待重试');
		await failNext();
		await editor.press('Enter');
		assert.doesNotMatch(await saved(), /待重试/);
		assert.equal(await editor.inputValue(), '待重试');
		assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /保存失败/);
		await editor.press('Enter');
		assert.match(await saved(), /待重试/);

		await page.evaluate(() => dashboard.view.sync.addCard('Empty', { title: '原卡片' }));
		const edit = page.locator('[data-column=Empty] .dashboard-card-more').first();
		await edit.click();
		await page.getByRole('menuitemradio', { name: '编辑卡片' }).click();
		const title = page.locator('.modal input').first();
		const save = page.locator('.modal .mod-cta');
		await title.fill('保留草稿');
		await failNext();
		await save.click();
		assert.doesNotMatch(await saved(), /保留草稿/);
		assert.equal(await title.inputValue(), '保留草稿');
		await save.click();
		assert.match(await saved(), /保留草稿/);
		await edit.click();
		await page.getByRole('menuitemradio', { name: '编辑卡片' }).click();
		await title.fill('过期草稿');
		await page.evaluate(async () => {
			const home = dashboard.app.files[0];
			await dashboard.app.vault.modify(home, home.text.replace('### 保留草稿', '### 外部修改'));
			await dashboard.view.sync.refresh();
		});
		await save.click();
		assert.match(await saved(), /### 外部修改/);
		assert.equal(await title.inputValue(), '过期草稿');
		await page.keyboard.press('Escape');

		await page.evaluate(async () => {
			document.body.className = 'theme-dark';
			Object.assign(dashboard.app.files[1].frontmatter, { code: '0025', enabled: false, scores: [2, 4], details: { key: true } });
			const sync = dashboard.view.sync;
			const config = sync.getData().columns.find(c => c.name === 'Database').libraryConfig;
			await sync.updateLibraryConfig('Database', { ...config, tableColumns: ['total', 'code', 'enabled', 'scores', 'details'] });
		});
		const search = page.locator('.dashboard-library-search');
		await search.fill('Learning');
		await page.waitForTimeout(300);
		const cells = page.locator('[data-column=Database] tbody td');
		const input = page.locator('.dashboard-library-table-edit-input');
		const fm = () => page.evaluate(() => dashboard.app.files[1].frontmatter);
		for (const draft of ['789', '']) {
			await cells.nth(1).press('F2');
			await input.fill(draft);
			await page.evaluate(() => dashboard.app.vault.modify(dashboard.app.files[2], 'unrelated'));
			await page.waitForSelector('[data-column=Database][data-refresh-pending]');
			assert.equal(await input.inputValue(), draft);
			assert.equal((await fm()).total, 5);
			await input.press('Escape');
			assert.equal(await search.inputValue(), 'Learning');
		}
		await cells.nth(1).press('F2');
		await input.fill('7');
		await page.evaluate(() => { dashboard.app.files[1].frontmatter.total = 45; });
		await input.press('Enter');
		assert.equal((await fm()).total, 45);
		assert.equal(await input.inputValue(), '7');
		assert.ok(await input.evaluate(el => el.readOnly));
		assert.match(await cells.nth(1).innerText(), /未覆盖/);
		await input.press('Enter');
		assert.equal((await fm()).total, 45);
		await cells.nth(1).locator('[aria-label="取消"]').tap();
		assert.equal(await cells.nth(1).innerText(), '45');
		await cells.nth(1).press('F2');
		await input.fill('invalid');
		await input.press('Enter');
		assert.equal(await input.getAttribute('aria-invalid'), 'true');
		await input.press('Escape');
		await page.setViewportSize({ width: 390, height: 840 });
		for (const [index, value] of [[2, '0026'], [3, 'true'], [4, '3, 5']]) {
			await cells.nth(index).tap();
			await input.fill(value);
			await input.press('Enter');
			await input.waitFor({ state: 'detached' });
		}
		await cells.nth(5).tap();
		assert.equal(await input.count(), 0);
		assert.deepEqual(await fm(), { tags: ['Course'], completed: 2, total: 45, code: '0026', enabled: true, scores: [3, 5], details: { key: true } });
		await cells.nth(1).tap();
		await input.fill('');
		await input.press('Enter');
		await input.waitFor({ state: 'detached' });
		assert.equal(Object.hasOwn(await fm(), 'total'), false);
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS home retry, stale modal, duplicate names, deferred refresh, conflict and typed mobile editing');
	} finally {
		await page.close();
	}
}
