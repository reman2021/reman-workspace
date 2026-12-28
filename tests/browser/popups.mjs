import assert from 'node:assert/strict';

export async function checkPopupLayout(main) {
	const page = await main.context().browser().newPage({ hasTouch: true });
	page.setDefaultTimeout(3500);
	try {
		await page.goto(main.url());
		// 测试宿主仅标注图标名称，给提醒图标留出真实的点击区域。
		await page.addStyleTag({ content: '.dashboard-task-reminder-btn::after { content: "◷"; font-size: 14px; }' });
		const filter = page.locator('.dashboard-library-filter-popup');
		const calendar = page.locator('.dashboard-library-calendar-popup');
		const reminder = page.locator('.dashboard-task-reminder-popup:not(.dashboard-library-calendar-popup)');
		const visible = async popup => {
			await popup.waitFor();
			assert.ok(await popup.evaluate(el => {
				const r = el.getBoundingClientRect();
				return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
			}), JSON.stringify(await popup.boundingBox()));
		};
		for (const [width, height] of [[1440, 750], [390, 844], [320, 640], [320, 260]]) {
			await page.setViewportSize({ width, height });
			const trigger = page.locator('.dashboard-library-filter-btn').first();
			await trigger.click();
			await visible(filter);
			const date = filter.locator('.dashboard-library-filter-date-btn').first();
			await date.click();
			await visible(calendar);
			await calendar.locator('.dashboard-task-reminder-calendar-nav button').last().click();
			await visible(calendar);
			await page.keyboard.press('Escape');
			assert.equal(await calendar.count(), 0);
			assert.ok(await date.evaluate(el => el === document.activeElement));
			await page.keyboard.press('Escape');
			assert.equal(await filter.count(), 0);
			assert.ok(await trigger.evaluate(el => el === document.activeElement));
			assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
			const task = page.locator('[data-card-id=todo-1] .dashboard-task-item').first();
			await task.evaluate(el => el.scrollIntoView({ block: 'center' }));
			if (width > 640) await task.hover();
			const bell = task.locator('.dashboard-task-reminder-btn');
			if (width <= 640) await bell.tap();
			else await bell.click();
			await visible(reminder);
			await reminder.locator('.mod-cta').scrollIntoViewIfNeeded();
			await visible(reminder.locator('.mod-cta'));
			await page.keyboard.press('Escape');
			assert.equal(await reminder.count(), 0);
		}
		await page.locator('.dashboard-library-filter-btn').first().click();
		await filter.locator('.dashboard-library-filter-date-btn').first().click();
		await page.evaluate(() => dashboard.view.onClose());
		assert.equal(await page.locator('.dashboard-library-filter-popup, .dashboard-task-reminder-popup').count(), 0);
		console.log('PASS anchored filters and reminders: viewport bounds, nested Escape, keyboard focus, cleanup');
	} finally {
		await page.close();
	}
}
