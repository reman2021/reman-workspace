import assert from 'node:assert/strict';

export async function checkInteraction(main) {
	const page = await main.context().browser().newPage({ hasTouch: true, timezoneId: 'Asia/Shanghai', viewport: { width: 1440, height: 900 } });
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	page.setDefaultTimeout(3200);
	const focused = async el => assert.ok(await el.evaluate(node => node === document.activeElement), String(el));
	const home = () => page.evaluate(async () => { await dashboard.view.sync.writeQueue; return dashboard.app.files[0].text; });
	try {
		await page.goto(main.url());
		const add = page.locator('.dashboard-sidebar .dashboard-qa-add-btn');
		await add.waitFor();
		await page.evaluate(() => dashboard.app.files.push(new window.core.TFile('Plan/.local/中文.md')));
		await add.press('Enter');
		const find = page.locator('.dashboard-docsearch-input');
		await focused(find);
		await find.fill(' 中文 ');
		const matches = page.locator('.dashboard-docsearch-item');
		assert.equal(await matches.count(), 2);
		await find.press('ArrowUp');
		assert.equal(await matches.last().getAttribute('aria-selected'), 'true');
		for (const key of ['Enter', 'Escape']) {
			await find.dispatchEvent('keydown', { key, isComposing: true, bubbles: true });
			assert.equal(await matches.count(), 2);
		}
		await find.press('Escape');
		assert.equal(await find.getAttribute('aria-activedescendant'), null);
		await find.press('ArrowDown');
		assert.equal(await matches.first().getAttribute('aria-selected'), 'true');
		const commandTab = page.locator('.dashboard-action-tab').last();
		await commandTab.tap();
		await focused(find);
		assert.equal(await commandTab.getAttribute('aria-pressed'), 'true');
		assert.equal(await find.inputValue(), '');
		await find.press('Escape');
		await focused(add);

		const task = page.locator('[data-card-id=todo-1] .dashboard-task-add input');
		const wiki = page.locator('[data-card-id=todo-1] .dashboard-file-suggest-item');
		await task.fill('读 [[中文');
		assert.equal(await wiki.count(), 2);
		await wiki.last().tap();
		assert.equal(await task.inputValue(), '读 [[Plan/中文.md]]');
		await focused(task);
		await task.fill('查 [[中文');
		await task.press('ArrowDown');
		await task.press('Enter');
		assert.equal(await task.inputValue(), '查 [[Plan/中文.md]]');
		assert.equal(await wiki.count(), 0);
		await task.fill('');

		const bell = page.locator('[data-card-id=todo-1] .dashboard-task-reminder-btn').first();
		await bell.scrollIntoViewIfNeeded();
		await bell.press('Enter');
		const picker = page.locator('.dashboard-task-reminder-popup');
		const weekdays = picker.locator('.dashboard-task-reminder-calendar-header');
		assert.deepEqual(await weekdays.allTextContents(), [...'一二三四五六日']);
		const selected = picker.locator('[aria-pressed=true]');
		await focused(selected);
		await picker.screenshot({ path: '.test-output/reminder-picker.png' });
		await picker.locator('.mod-cta').press('Tab');
		await focused(picker.locator('.dashboard-task-reminder-calendar-nav button').first());
		await selected.press('PageDown');
		await page.keyboard.press('End');
		await focused(selected);
		const date = await selected.getAttribute('aria-label');
		assert.equal(new Date(date + 'T12:00:00').getDay(), 0);
		await picker.locator('input[type=time]').fill('07:03');
		await picker.locator('.mod-cta').click();
		assert.ok((await home()).includes('⏰ ' + date + ' 07:03'));
		await focused(bell);
		await page.evaluate(() => { window.core.setLanguage('en'); document.body.className = 'theme-dark'; });
		await bell.press('Enter');
		assert.deepEqual(await weekdays.allTextContents(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
		assert.equal(await selected.getAttribute('aria-label'), date);
		await page.keyboard.press('ArrowRight');
		await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
		assert.ok((await home()).includes('⏰ ' + date + ' 07:03'));
		await bell.press('Enter');
		await picker.locator('.dashboard-task-reminder-clear').click();
		assert.ok(!(await home()).includes('⏰ ' + date));
		await page.evaluate(() => { window.core.setLanguage('zh'); document.body.className = 'theme-light'; });

		const filter = page.locator('.dashboard-library-filter-btn').first();
		const database = page.locator('[data-column=Database]');
		const search = database.locator('.dashboard-library-search');
		await search.fill('Missing/');
		await database.locator('.dashboard-library-empty').waitFor();
		await search.fill('learning/');
		await page.waitForFunction(() => document.querySelector('[data-column=Database] tbody tr') !== null);
		await search.press('Escape');
		assert.equal(await search.inputValue(), '');
		await filter.click();
		const range = page.locator('.dashboard-library-filter-date-btn');
		await range.first().click();
		await page.keyboard.press('PageDown');
		const start = await selected.getAttribute('aria-label');
		await page.evaluate(key => {
			dashboard.app.vault.getFileByPath('Learning/中文.md').stat.ctime = new Date(key + 'T00:03:00').getTime();
		}, start);
		await page.keyboard.press('Control+Enter');
		await focused(range.first());
		assert.equal(await page.locator('[data-column=Database] tbody tr').count(), 1);
		assert.equal(await range.first().textContent(), start);
		await range.last().click();
		await page.keyboard.press('ArrowLeft');
		assert.equal(await selected.getAttribute('aria-label'), start);
		assert.ok(await picker.locator('.dashboard-task-reminder-calendar-nav button').first().isDisabled());
		await page.keyboard.press('ArrowRight');
		await picker.locator('.mod-cta').tap();
		await focused(range.last());
		await page.locator('.dashboard-library-filter-popup-prop').selectOption('modified');
		assert.match(await page.locator('.dashboard-library-filter-tag').first().textContent(), /修改时间/);
		await page.locator('.dashboard-library-filter-popup-clear').click();
		await focused(filter);
		assert.equal(await page.locator('.dashboard-library-filter-tag').count(), 0);

		await page.evaluate(() => {
			window.saved = 0;
			new window.core.BannerEditModal(dashboard.app, {}, () => window.saved++).open();
		});
		const quote = page.locator('.modal textarea').first();
		await focused(quote);
		await quote.fill('第一行');
		await quote.press('Enter');
		assert.equal(await quote.inputValue(), '第一行\n');
		await quote.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true });
		assert.equal(await page.evaluate(() => window.saved), 0);
		await quote.press('Control+Enter');
		assert.equal(await page.evaluate(() => window.saved), 1);
		await focused(filter);

		await page.evaluate(() => new window.core.CalendarModal(dashboard.app, () => dashboard.plugin.settings,
			window.core.localDay('2024-01-31'), () => {}).open());
		await page.keyboard.press('PageDown');
		const leap = page.locator('.db-cal-day[data-focus="2024-02-29"]');
		await focused(leap);
		await leap.press('Enter');
		assert.equal(await page.locator('.db-cal-form input[type=date]').inputValue(), '2024-02-29');
		await page.locator('.db-cal-icon-toggle').click();
		await page.keyboard.press('Escape');
		await focused(page.locator('.db-cal-icon-toggle'));
		await page.keyboard.press('Escape');
		await focused(leap);
		await page.keyboard.press('Escape');
		await focused(filter);
		await page.setViewportSize({ width: 320, height: 600 });
		await task.fill('[[中文');
		await wiki.first().tap();
		assert.equal(await task.inputValue(), '[[Learning/中文.md]]');
		await task.fill('[[中文');
		await page.keyboard.press('Escape');
		assert.equal(await task.inputValue(), '[[中文');
		assert.equal(await wiki.count(), 0);
		await page.evaluate(() => dashboard.view.onClose());
		assert.equal(await page.locator('.modal-container, :popover-open, .dashboard-task-reminder-popup').count(), 0);
		assert.deepEqual(errors, []);
		console.log('PASS unified search, IME, touch links, reminder roundtrip, date bounds, leap day, modal shortcuts and focus');
	} finally {
		await page.close();
	}
}
