import assert from 'node:assert/strict';

export async function checkMarkdownSafety(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 980 }, hasTouch: true });
	page.setDefaultTimeout(4500);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		const memo = page.locator('[data-card-id=memo-1]');
		const editor = memo.locator('.dashboard-memo-textarea');
		const text = ['> 引言', '> 第二行', '### 小标题', 'id: another', '- [ ] 示例', '', '  缩进',
			'~~~md', '## 示例', '### 小标题', 'id: fake', '- [x] 任务', '~~~'].join('\n');
		await memo.locator('.dashboard-memo-view').click();
		await editor.fill(text);
		await editor.press('Control+Enter');
		await editor.waitFor({ state: 'hidden' });
		await page.evaluate(async () => {
			const { app, plugin, view } = dashboard;
			await view.sync.writeQueue;
			await view.onClose();
			view.containerEl.remove();
			dashboard.view = new window.core.DashboardView({ app }, plugin);
			await dashboard.view.onOpen();
		});
		await page.setViewportSize({ width: 390, height: 820 });
		await memo.locator('.dashboard-memo-view').tap();
		assert.equal(await editor.inputValue(), text);
		await editor.press('Escape');
		assert.equal(await page.locator('[data-card-id=another], [data-card-id=fake]').count(), 0);

		const original = await page.evaluate(() => {
			const adapter = dashboard.app.vault.adapter;
			const write = adapter.write;
			adapter.write = async () => {
				adapter.write = write;
				throw new Error('simulated backup failure');
			};
			return dashboard.app.files[0].text;
		});
		await memo.locator('.dashboard-card-more').tap();
		await page.getByRole('menuitemradio', { name: '删除卡片' }).tap();
		const confirm = page.locator('.modal .mod-warning');
		await confirm.tap();
		await page.waitForFunction(() => window.core.Notice.messages.some(message => message.includes('操作已停止')));
		assert.equal(await page.evaluate(() => dashboard.app.files[0].text), original);
		assert.ok(await confirm.isVisible());
		await confirm.tap();
		await memo.waitFor({ state: 'detached' });
		assert.ok(await page.evaluate(raw => [...dashboard.app.backups.values()].includes(raw), original));
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS desktop Memo special Markdown, mobile reopen and protected delete retry with verified backup');
	} finally {
		await page.close();
	}
}
