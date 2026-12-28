import assert from 'node:assert/strict';

export async function checkEditing(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true });
	page.setDefaultTimeout(4500);
	try {
		await page.goto(main.url());
		const read = () => page.evaluate(async () => {
			await dashboard.view.sync.writeQueue;
			return dashboard.app.files[0].text;
		});
		await page.locator('.dashboard-card[data-card-id=todo-1]').waitFor();
		const initial = await read();
		for (const selector of ['[data-column=Todo] .dashboard-section-title', '[data-card-id=todo-1] .dashboard-card-title',
			'[data-card-id=todo-1] .dashboard-task-text']) {
			const label = page.locator(selector).first();
			const old = await label.textContent();
			await label.dblclick();
			const input = label.locator('input, textarea');
			await input.fill('应取消');
			await input.dblclick();
			assert.equal(await input.inputValue(), '应取消');
			await input.press('Escape');
			assert.equal(await read(), initial);
			assert.equal(await label.textContent(), old);
		}
		assert.equal(await page.locator('[data-card-id=todo-1] .dashboard-wikilink').count(), 1);
		const task = page.locator('[data-card-id=todo-1] .dashboard-task-text').first();
		await task.dblclick();
		const editor = task.locator('textarea');
		await editor.fill('第一行');
		await editor.press('Shift+Enter');
		await page.keyboard.insertText('第二行');
		assert.equal(await editor.inputValue(), '第一行\n第二行');
		await editor.press('Enter');
		const saved = await page.evaluate(text => window.core.parse(text).columns.find(column => column.name === 'Todo')
			.cards.find(card => card.id === 'todo-1'), await read());
		assert.equal(saved.tasks[0].text, '第一行 第二行');
		assert.equal(saved.tasks.length, 2);
		assert.ok(!saved.body.includes('第二行'));

		const title = page.locator('[data-card-id=todo-1] .dashboard-card-title');
		await title.dblclick();
		await title.locator('input').fill('新标题');
		await title.locator('input').blur();
		assert.match(await read(), /### 新标题/);

		await page.evaluate(async () => {
			await dashboard.view.sync.addCard('Empty', { title: '文档测试', body: '[[Home.md]]' });
		});
		const edit = page.locator('[data-column=Empty] .dashboard-card-more').first();
		await edit.click();
		await page.getByRole('menuitemradio', { name: '编辑卡片' }).click();
		const search = page.locator('.modal input').last();
		const choice = page.locator('.dashboard-modal-search-item').first();
		await search.fill('Plan/');
		await choice.click();
		await page.keyboard.press('Escape');
		assert.equal(await search.getAttribute('aria-expanded'), 'false');
		await page.keyboard.press('Escape');
		assert.doesNotMatch(await read(), /\[\[Plan\/中文.md\]\]/);
		await edit.click();
		await page.getByRole('menuitemradio', { name: '编辑卡片' }).click();
		for (const term of ['Plan/', 'Options/0.', 'Options/0.', 'Learning/中文']) {
			await search.fill(term);
			await choice.click();
		}
		await page.locator('.modal .mod-cta').click();
		const note = await read();
		for (const file of ['Home.md', 'Plan/中文.md', 'Learning/中文.md']) assert.ok(note.includes('[[' + file + ']]'));
		assert.ok(!note.includes('[[Options/0.md]]'));
		await page.evaluate(() => dashboard.view.onClose());
		console.log('PASS inline Esc, linked task, blur and multi-search document selection');
	} finally {
		await page.close();
	}
}

export async function checkFailedCellSave(page) {
	const cell = page.locator('[data-column=Database] tbody td').nth(1);
	await page.evaluate(() => {
		const manager = dashboard.app.fileManager;
		const process = manager.processFrontMatter;
		manager.processFrontMatter = async () => {
			manager.processFrontMatter = process;
			await new Promise(resolve => { window.finishCellWrite = resolve; });
			throw new Error('Simulated failure');
		};
	});
	await cell.dblclick();
	await cell.locator('input').fill('999');
	await cell.locator('input').press('Enter');
	assert.ok(await cell.locator('input').isDisabled());
	await page.evaluate(() => window.finishCellWrite());
	await cell.locator('[role=alert]').waitFor();
	assert.ok(await cell.locator('input').evaluate(el => el.value === '999' && !el.disabled && !el.readOnly && el === document.activeElement));
	assert.equal(await page.evaluate(() => dashboard.app.files.find(f => f.path === 'Learning/中文.md').frontmatter.total), 5);
	await cell.locator('.db-cell-actions [aria-label="保存"]').click();
	await cell.locator('input').waitFor({ state: 'detached' });
	assert.equal(await page.evaluate(() => dashboard.app.files.find(f => f.path === 'Learning/中文.md').frontmatter.total), 999);
}
