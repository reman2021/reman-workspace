import assert from 'node:assert/strict';

export async function checkActionMenus(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1340, height: 930 }, hasTouch: true });
	page.setDefaultTimeout(3800);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	const option = name => page.getByRole('menuitemradio', { name, exact: true });
	const button = name => page.getByRole('button', { name, exact: true });
	const flush = () => page.evaluate(async () => {
		await dashboard.view.sync.writeQueue;
		return dashboard.app.files[0].text;
	});
	try {
		await page.goto(main.url());
		await page.waitForSelector('.dashboard-source-configure');
		await page.evaluate(() => {
			dashboard.app.commands = { commands: { 'plan:new': { name: '新建计划' } } };
		});
		await page.locator('.dashboard-source-configure').click();
		const groups = page.locator('.dashboard-source-config-group');
		assert.equal(await groups.locator('input[type=text]:visible').count(), 0);
		await groups.first().getByRole('checkbox', { name: '本月计划 · 启用' }).check();
		const path = page.getByLabel('本月计划 · 文件路径模板');
		await path.fill('Plan/中文');
		await path.press('Enter');
		assert.equal(await path.inputValue(), 'Plan/中文.md');
		const command = page.getByLabel('本月计划 · 创建命令 ID');
		await command.fill('新建计划');
		await command.press('Enter');
		assert.equal(await command.inputValue(), 'plan:new');
		await button('保存').click();
		assert.match(await flush(), /plan:new/);
		await page.locator('.dashboard-source-configure').click();
		assert.equal(await command.inputValue(), 'plan:new');
		assert.equal(await groups.last().locator('input[type=text]:visible').count(), 0);
		await button('取消').click();

		const card = page.locator('.dashboard-card[data-card-id=todo-1]');
		const more = card.locator('.dashboard-card-more');
		await more.press('Enter');
		await option('宽度 300 px').click();
		assert.equal(await card.evaluate(el => el.style.minWidth), '300px');
		await more.press('Enter');
		await option('归档卡片').click();
		assert.match(await page.locator('.modal-content').innerText(), /Current/);
		assert.equal(await page.locator('.modal .mod-warning').count(), 0);
		await button('取消').click();
		await more.press('Enter');
		await option('删除卡片').click();
		assert.match(await page.locator('.modal-content').innerText(), /Current/);
		assert.equal(await page.locator('.modal .mod-warning').count(), 1);
		await button('取消').click();
		await page.evaluate(async () => {
			const sync = dashboard.view.sync;
			await sync.addCard('Todo', { id: 'dest', title: '待处理', tasks: [] });
			await sync.addCard('Empty', { id: 'links', title: '来源', body: '[[Plan/中文.md]]' });
			await sync.addCard('Empty', { id: 'other', title: '其他', body: '备注' });
		});
		await card.locator('.dashboard-reorder').first().press('Enter');
		await option('移动到 待处理').click();
		assert.match(await page.locator('.dashboard-card[data-card-id=dest]').innerText(), /Read/);
		await page.locator('.dashboard-card[data-card-id=links] .dashboard-reorder').press('Enter');
		await option('移动到 其他').click();
		await page.locator('.dashboard-card[data-card-id=other] .dashboard-project-doc-remove').press('Enter');
		assert.match(await page.locator('.modal-content').innerText(), /Plan\/中文.md/);
		await page.locator('.modal .mod-cta').click();
		assert.match(await flush(), /备注/);
		assert.equal(await page.evaluate(() => !!dashboard.app.vault.getFileByPath('Plan/中文.md')), true);

		const filter = page.locator('.dashboard-library-filter-btn');
		const range = () => page.evaluate(() => dashboard.view.sync.getData().columns.find(c => c.name === 'Database').libraryConfig.quickDateFilter);
		for (const preset of ['今天', '本周', '本月']) {
			await filter.click();
			await page.locator('.dashboard-library-presets').getByText(preset).click();
			const { start, end } = await range();
			const today = await page.evaluate(() => window.core.dayKey(new Date()));
			assert.ok(start <= today && end >= today);
			if (preset === '今天') assert.equal(start, end);
			if (preset === '本周') {
				assert.equal(new Date(start + 'T12:00:00').getDay(), 1);
				assert.equal(new Date(end + 'T12:00:00').getDay(), 0);
			}
			if (preset === '本月') assert.ok(start.endsWith('-01') && start.slice(0, 7) === end.slice(0, 7));
		}
		await page.locator('.dashboard-library-filter-tag-x').click();
		const row = await page.locator('.dashboard-library-table tbody tr').elementHandle();
		await page.evaluate(async () => {
			const { app } = dashboard;
			// 列结构相同才应复用未变化的行。
			app.vault.getFileByPath('Plan/中文.md').frontmatter = { ...app.files[1].frontmatter };
			await app.vault.modify(app.vault.getFileByPath('Plan/中文.md'), 'Another note');
		});
		await page.waitForFunction(() => document.querySelectorAll('.dashboard-library-table tbody tr').length === 2);
		assert.ok(await row.evaluate(el => el.isConnected));
		await page.locator('.dashboard-library-more').click();
		await option('50条/页').click();
		assert.equal(await page.evaluate(() => dashboard.view.sync.getData().columns.find(c => c.name === 'Database').libraryConfig.pageSize), 50);

		await page.locator('.dashboard-sidebar-week-cell--today').click();
		await button('新增日程').click();
		await page.locator('.db-cal-form').getByLabel('标题').fill('改期测试');
		await page.locator('.db-cal-form input[type=date]').fill('2028-02-28');
		await page.locator('.db-cal-icon-toggle').click();
		assert.equal(await page.locator('.db-cal-icon-list .rm-icon').first().getAttribute('data-icon'), 'lucide-flag');
		await page.locator('.db-cal-icon-toggle').click();
		await page.locator('.db-cal-form .mod-cta').click();
		await page.locator('.db-cal-event').press('Shift+F10');
		await option('改期').click();
		const picker = page.locator('.dashboard-task-reminder-popup');
		await picker.locator('[aria-pressed=true]').press('ArrowRight');
		await page.evaluate(() => {
			const vault = dashboard.app.vault;
			const process = vault.process;
			vault.process = async () => {
				vault.process = process;
				throw new Error('Injected write failure');
			};
		});
		await picker.locator('.mod-cta').click();
		assert.equal(await picker.locator('[aria-pressed=true]').getAttribute('aria-label'), '2028-02-29');
		assert.ok(await page.locator('[data-date="2028-02-28"] .db-cal-event').isVisible());
		await picker.locator('.mod-cta').click();
		await page.locator('[data-date="2028-02-29"] .db-cal-event').waitFor();
		assert.match(await page.evaluate(() => dashboard.app.vault.getFileByPath('Calendar.md').text), /2028-02-29\s+- 改期测试/);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.locator('.db-cal-agenda .db-cal-event-menu').tap();
		await option('改期').tap();
		await picker.getByText('取消', { exact: true }).tap();
		await page.keyboard.press('Escape');
		await page.locator('.dashboard-library-more').tap();
		await page.evaluate(() => dashboard.view.onClose());
		assert.equal(await page.locator('[role=menu],.dashboard-task-reminder-popup,.modal-container').count(), 0);
		assert.deepEqual(errors, []);
		console.log('PASS plan source pickers, card actions and transfers, date presets, row reuse, keyboard and touch rescheduling');
	} finally {
		await page.close();
	}
}
