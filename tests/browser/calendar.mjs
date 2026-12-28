import assert from 'node:assert/strict';

async function checkCalendarDrag(page, read, button) {
	const saved = await read();
	const write = text => page.evaluate(async value => {
		const vault = dashboard.app.vault;
		await vault.modify(vault.getFileByPath('Calendar.md'), value);
	}, text);
	const block = '- 14:00 课题组会议\n  - 图标： lucide-flag\n  - 状态： 进行中\n  - 备注：材料\n';
	const text = '## 2026-12-23\n' + block + '- 核对引用\n  - 图标： lucide-star\n  - 状态： 已完成\n' +
		'## 2026-12-28\n- 论文查重\n  - 图标： lucide-calendar-days\n  - 状态： 未开始\n' +
		'## 2026-12-17\n- 预约\n  - 图标： lucide-clock\n  - 状态： 已取消\n';
	await write(text);
	await page.locator('.dashboard-sidebar-week-cell--today').click();
	await button('新增日程').click();
	await page.locator('.db-cal-form [type=date]').fill('2026-12-25');
	await page.locator('.db-cal-form').getByLabel('标题').fill('提交报告');
	await button('保存').click();
	const cell = date => page.locator('.db-cal-cell[data-date="' + date + '"]');
	const target = cell('2026-12-28');
	const source = cell('2026-12-23');
	const meeting = page.locator('.db-cal-event').filter({ hasText: '课题组会议' });
	await meeting.waitFor();
	const dots = await page.locator('.db-cal-status').evaluateAll(nodes => nodes.map(el => ({
		color: getComputedStyle(el).backgroundColor,
		gap: el.parentElement.getBoundingClientRect().right - el.getBoundingClientRect().right,
	})));
	assert.equal(new Set(dots.map(d => d.color)).size, 4);
	assert.ok(dots.every(d => d.gap > 0 && d.gap < 14));
	await cell('2026-12-21').hover();
	await page.screenshot({ path: '.test-output/calendar-status.png' });
	const initial = await read();
	const dot = meeting.locator('..').locator('.db-cal-status-button');
	const menu = page.getByRole('menu');
	await dot.locator('.db-cal-status').click();
	assert.deepEqual(await menu.getByRole('menuitemradio').allTextContents(), ['未开始', '进行中', '已完成', '已取消']);
	assert.equal(await menu.locator('[aria-checked=true]').textContent(), '进行中');
	assert.equal(await dot.getAttribute('aria-expanded'), 'true');
	assert.equal(await page.locator('.db-cal-form, .db-cal-drag-preview').count(), 0);
	await page.keyboard.press('Escape');
	assert.equal(await menu.count(), 0);
	assert.equal(await dot.getAttribute('aria-expanded'), 'false');
	assert.equal(await read(), initial);
	const unchanged = await source.locator('.db-cal-day').elementHandle();
	await dot.press('Enter');
	await menu.getByText('已完成').click();
	await dot.locator('[data-status=done]').waitFor({ timeout: 2500 });
	assert.equal(await read(), initial.replace('状态： 进行中', '状态： 已完成'));
	assert.ok(await dot.evaluate(el => document.activeElement === el));
	assert.ok(await unchanged.evaluate(el => el.isConnected));
	await dot.click();
	await menu.getByText('进行中').click();
	await dot.locator('[data-status=active]').waitFor({ timeout: 2500 });
	assert.equal(await read(), initial);
	const start = await meeting.boundingBox();
	const dest = await target.boundingBox();
	const begin = async () => {
		await page.mouse.move(start.x + 12, start.y + 10);
		await page.mouse.down();
	};
	const hover = () => page.mouse.move(dest.x + 15, dest.y + 18, { steps: 10 });
	await begin();
	await page.mouse.move(start.x + 40, start.y + 10, { steps: 3 });
	await page.mouse.up();
	assert.equal(await read(), initial);
	await begin();
	await page.mouse.move(4, 4, { steps: 6 });
	await page.mouse.up();
	assert.equal(await read(), initial);
	await begin();
	await hover();
	await page.locator('.is-drop-target').waitFor({ timeout: 2500 });
	await page.keyboard.press('Escape');
	await page.mouse.up();
	assert.equal(await read(), initial);
	assert.equal(await page.locator('.db-cal-drag-preview, .is-drop-target, .db-cal-form').count(), 0);
	await page.evaluate(() => {
		const vault = dashboard.app.vault;
		const process = vault.process;
		vault.process = async () => {
			vault.process = process;
			throw new Error('simulated write failure');
		};
	});
	await begin();
	await hover();
	await page.mouse.up();
	await page.waitForFunction(() => window.core.Notice.messages.at(-1)?.includes('保存失败'), null, { timeout: 2500 });
	assert.equal(await read(), initial);
	assert.equal(await source.locator('.db-cal-event').count(), 2);
	await begin();
	await hover();
	await page.screenshot({ path: '.test-output/calendar-drag.png' });
	await page.mouse.up();
	await target.getByText('课题组会议').waitFor({ timeout: 3000 });
	assert.equal(await source.locator('.db-cal-event').count(), 1);
	const moved = initial.replace(block, '').replace('- 论文查重', block + '- 论文查重');
	assert.equal(await read(), moved);
	await write(moved + '## 2026-12-24\n' + block);
	await cell('2026-12-24').getByText('课题组会议').waitFor();
	const duplicate = await read();
	await target.getByText('课题组会议').dragTo(cell('2026-12-24'));
	assert.equal(await read(), duplicate);
	assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /完全相同/);
	await write(moved);
	await page.setViewportSize({ width: 390, height: 844 });
	const grip = page.locator('.db-cal-agenda .db-cal-event').filter({ hasText: '课题组会议' }).locator('.db-cal-grip');
	await grip.waitFor();
	const touch = await page.context().newCDPSession(page);
	const from = await grip.boundingBox();
	const to = await source.boundingBox();
	const send = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
	const x = from.x + from.width / 2, y = from.y + from.height / 2;
	await send('touchStart', x, y);
	for (let i = 1; i <= 10; i++) {
		await send('touchMove', x + (to.x + 15 - x) * i / 10, y + (to.y + 15 - y) * i / 10);
	}
	await send('touchEnd');
	await touch.detach();
	await source.locator('[aria-pressed="true"]').waitFor({ timeout: 3000 });
	assert.equal(await read(), initial);
	assert.equal(await page.locator('.db-cal-form').count(), 0);
	await meeting.tap();
	const form = page.locator('.db-cal-form');
	await form.locator('.db-cal-icon-toggle').tap({ timeout: 2000 });
	await form.locator('.db-cal-more').tap();
	assert.equal(await form.locator('.db-cal-icon-list .rm-icon').count(), 66);
	await form.getByLabel('搜索图标').fill('flag');
	await form.locator('.db-cal-icon-list').getByRole('button', { name: '无', exact: true }).tap();
	await form.getByLabel('状态').selectOption('');
	await form.locator('.mod-cta').tap();
	await meeting.waitFor();
	assert.equal(await meeting.locator('..').locator('.db-cal-icon, .db-cal-status-button').count(), 0);
	assert.equal(await read(), initial.replace('  - 图标： lucide-flag\n  - 状态： 进行中\n', ''));
	await page.keyboard.press('Escape');
	await write(saved);
	await page.setViewportSize({ width: 1440, height: 1000 });
	console.log('PASS calendar drag: mouse and touch, cancel, duplicate protection, metadata and status dots');
}

export async function checkCalendar(page) {
	const countListeners = () => page.evaluate(() => dashboard.app.vault.count());
	const before = await countListeners();
	const home = await page.evaluate(() => dashboard.app.files[0].text);
	const today = page.locator('.dashboard-sidebar-week-cell--today');
	const week = page.locator('.dashboard-sidebar-week-calendar');
	const weekHeight = () => week.evaluate(el => el.getBoundingClientRect().height);
	const originalHeight = await weekHeight();
	assert.equal(await week.locator('.has-events').count(), 0);
	const modal = page.locator('.modal--db-calendar');
	const grid = page.locator('.db-cal-grid');
	const editor = page.locator('.db-cal-form');
	const entry = page.locator('.db-cal-event');
	const day = page.locator('.db-cal-day[aria-current=date]');
	const button = name => page.getByRole('button', { name, exact: true });
	const checkMonthLayout = async (width, height) => {
		assert.ok(await modal.evaluate((el, [w, h]) => {
			return Math.abs(el.offsetWidth - innerWidth * w) <= 1 && Math.abs(el.offsetHeight - innerHeight * h) <= 1;
		}, [width, height]));
		assert.ok(await button('今天').evaluate(el => {
			const style = getComputedStyle(el);
			return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none'
				&& style.borderWidth === '0px' && style.boxShadow === 'none';
		}));
	};
	await today.press('Enter');
	await grid.waitFor();
	assert.equal(await grid.locator('.db-cal-weekday').count(), 7);
	await checkMonthLayout(0.90, 0.86);
	assert.equal(await modal.locator('.db-cal-bar .rm-icon[title]').count(), 0);
	await button('上月').focus();
	await page.keyboard.press('Tab');
	assert.ok(await button('今天').evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
	assert.ok(await day.evaluate(el => el.closest('.is-selected') !== null));
	const key = await day.getAttribute('data-focus');
	const [year, month, date] = key.split('-').map(Number);
	const shortDate = month + '月' + date + '日';
	assert.equal(await day.getAttribute('aria-label'), shortDate);
	assert.equal(await day.getAttribute('aria-description'), year + ' · 新增日程');
	assert.equal(await today.getAttribute('aria-label'), shortDate);
	assert.ok(await grid.evaluate(el => {
		const borderless = node => ['Top', 'Right', 'Bottom', 'Left'].every(side =>
			getComputedStyle(node)['border' + side + 'Width'] === '0px');
		const cells = el.querySelectorAll('.db-cal-cell');
		return borderless(el) && [...el.querySelectorAll('.db-cal-weekday')].every(borderless)
			&& getComputedStyle(cells[0]).borderTopWidth === '1px'
			&& getComputedStyle(cells[0]).backgroundColor !== getComputedStyle(cells[5]).backgroundColor;
	}));
	const hint = day.locator('.db-cal-add-hint');
	const dayBackground = () => day.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el.parentElement).backgroundColor]);
	const background = await dayBackground();
	await day.hover();
	await hint.waitFor({ state: 'visible' });
	assert.deepEqual(await dayBackground(), background);
	assert.ok(await hint.evaluate(el => {
		const a = el.getBoundingClientRect(), b = el.parentElement.getBoundingClientRect();
		const style = getComputedStyle(el);
		return el.dataset.icon === 'plus' && a.left - b.left < 10 && a.top - b.top < 10
			&& style.borderRadius === '2px' && style.backgroundColor !== 'rgba(0, 0, 0, 0)';
	}));
	await button('下月').hover();
	assert.ok(await button('下月').evaluate(el => !el.closest('[title]')));
	await hint.waitFor({ state: 'hidden' });
	await button('下月').click();
	assert.notEqual((await page.locator('.is-selected .db-cal-day').getAttribute('data-focus')).slice(0, 7), key.slice(0, 7));
	await button('上月').click();
	await button('今天').click();
	await day.click({ position: { x: 10, y: 10 } });
	assert.equal(await editor.locator('[type=date]').inputValue(), key);
	await button('创建文件并保存').click();
	assert.ok(await editor.getByLabel('标题').evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid') === 'true'));
	await editor.getByLabel('标题').fill('💯 查重');
	assert.equal(await editor.locator('.dashboard-field-error').count(), 0);
	await button('创建文件并保存').click();
	await entry.waitFor();
	assert.equal(await entry.textContent(), '💯 查重');
	assert.equal(await day.getAttribute('aria-label'), shortDate + ' · 1 项');
	await button('新增日程').click();
	await editor.getByLabel('标题').fill('课题组会议');
	await editor.locator('[type=time]').fill('14:00');
	await editor.locator('.db-cal-icon-toggle').click();
	assert.equal(await editor.locator('.db-cal-icon-list .rm-icon[title]').count(), 0);
	await editor.getByLabel('搜索图标').fill('flag');
	await editor.getByRole('button', { name: 'flag', exact: true }).click();
	await editor.getByLabel('状态').selectOption({ label: '进行中' });
	await editor.locator('textarea').fill('准备汇报材料');
	await page.screenshot({ path: '.test-output/calendar-editor.png' });
	await button('保存').click();
	await entry.nth(1).waitFor();
	assert.equal(await entry.nth(1).locator('.db-cal-time').textContent(), '14:00');
	assert.equal(await entry.nth(1).getAttribute('aria-label'), '14:00 课题组会议');
	assert.equal(await entry.nth(1).getAttribute('title'), null);
	const trigger = entry.nth(1).locator('..').locator('.db-cal-status-button');
	assert.equal(await trigger.getAttribute('aria-label'), '进行中');
	assert.match(await trigger.getAttribute('aria-description'), /课题组会议/);
	assert.equal(await entry.nth(1).locator('.db-cal-icon').getAttribute('data-icon'), 'lucide-flag');
	assert.equal(await entry.first().locator('..').locator('.db-cal-status-button').count(), 0);
	assert.ok(await grid.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	await grid.locator('.db-cal-cell:not(.is-adjacent):not(.has-events)').first().hover();
	await page.screenshot({ path: '.test-output/calendar-desktop.png' });
	await page.keyboard.press('Escape');
	assert.equal(await countListeners(), before);
	assert.equal(await weekHeight(), originalHeight);
	assert.equal(await today.getAttribute('aria-label'), shortDate + ' · 有日程');
	assert.ok(await today.evaluate(el => {
		const dot = getComputedStyle(el, '::after');
		const gap = el.getBoundingClientRect().bottom - el.querySelector('.dashboard-sidebar-week-date').getBoundingClientRect().bottom;
		return el.classList.contains('has-events') && dot.position === 'absolute'
			&& parseFloat(dot.width) > 0 && parseFloat(dot.height) + parseFloat(dot.bottom) <= gap;
	}));
	await week.screenshot({ path: '.test-output/calendar-week.png' });
	console.log('PASS week height (px) before and after marking:', originalHeight, await weekHeight());
	await today.click();
	await entry.nth(1).waitFor();
	const read = () => page.evaluate(() => dashboard.app.vault.getFileByPath('Calendar.md').text);
	await page.evaluate(async () => {
		const vault = dashboard.app.vault;
		const file = vault.getFileByPath('Calendar.md');
		await vault.modify(file, file.text.replace('查重', '终稿查重'));
	});
	await grid.getByText('💯 终稿查重').waitFor();
	const saved = await read();
	await page.evaluate(async () => {
		const vault = dashboard.app.vault;
		const file = vault.getFileByPath('Calendar.md');
		await vault.modify(file, file.text + Array.from({ length: 12 }, (_, i) => '- 日程 ' + i + '\n').join(''));
	});
	const overflow = grid.locator('.db-cal-overflow:visible');
	await overflow.waitFor();
	assert.ok(await grid.locator('.db-cal-items').evaluate(el => getComputedStyle(el).overflowY === 'clip' && el.scrollHeight <= el.clientHeight + 1));
	// ResizeObserver 可能在两次 Playwright 调用之间重新计算可见行，须在同一帧核对计数。
	const summary = await overflow.evaluate(button => ({
		label: button.innerText,
		hidden: button.closest('.db-cal-grid').querySelectorAll('.db-cal-event-row[hidden]').length,
	}));
	assert.ok(summary.hidden > 0);
	assert.equal(summary.label, '还有 ' + summary.hidden + ' 项');
	await overflow.click();
	await page.getByText('日程 11', { exact: true }).click();
	assert.equal(await editor.getByLabel('标题').inputValue(), '日程 11');
	await button('取消').click();
	await button('返回月历').click();
	await grid.waitFor();
	await page.evaluate(async value => {
		const vault = dashboard.app.vault;
		await vault.modify(vault.getFileByPath('Calendar.md'), value);
	}, saved);
	await page.locator('.modal-bg').click({ position: { x: 2, y: 2 } });
	assert.equal(await countListeners(), before);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.evaluate(() => {
		document.body.className = 'theme-dark';
		document.body.style.cssText = '--background-primary:#202020;--background-secondary:#292929;--text-normal:#eeeeee;--text-muted:#aaa;--background-modifier-border:#494949';
	});
	assert.equal(await button('打开月历').getAttribute('title'), null);
	await button('打开月历').tap();
	const agenda = page.locator('.db-cal-agenda');
	await agenda.getByText('💯 终稿查重').waitFor();
	assert.equal(await button('新增日程').count(), 1);
	await checkMonthLayout(0.92, 0.88);
	assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	assert.equal(await grid.locator('.has-events').count(), 1);
	assert.equal(await grid.locator('.db-cal-add-hint').count(), 0);
	await page.screenshot({ path: '.test-output/calendar-mobile.png' });
	const status = agenda.locator('.db-cal-status-button');
	await status.tap();
	await page.getByRole('menuitemradio', { name: '已取消' }).tap({ timeout: 2500 });
	await status.locator('[data-status=cancelled]').waitFor({ timeout: 2500 });
	assert.equal(await editor.count(), 0);
	assert.equal(await read(), saved.replace('状态： 进行中', '状态： 已取消'));
	await status.tap();
	await page.getByRole('menuitemradio', { name: '进行中' }).tap();
	await status.locator('[data-status=active]').waitFor({ timeout: 2500 });
	assert.equal(await read(), saved);
	await grid.locator('.db-cal-cell:not(.has-events):not(.is-adjacent) button').first().tap();
	assert.equal(await entry.count(), 0);
	await day.tap();
	await entry.nth(1).tap();
	assert.equal(await editor.getByLabel('状态').inputValue(), 'active');
	assert.equal(await editor.locator('.db-cal-icon-toggle').textContent(), 'flag');
	await editor.locator('textarea').fill('会议室 301');
	assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	await editor.locator('.mod-cta').tap();
	await agenda.waitFor();
	assert.match(await read(), /会议室 301/);
	await agenda.getByRole('button', { name: '新增日程' }).tap();
	await editor.getByLabel('标题').fill('手机新增');
	await editor.locator('[type=date]').fill('2028-02-29');
	await editor.locator('.mod-cta').tap();
	await agenda.getByText('手机新增').waitFor();
	assert.match(await read(), /## 2028-02-29\s+- 手机新增/);
	await button('今天').tap();
	await entry.first().tap();
	await editor.locator('.mod-warning').tap();
	await page.locator('.modal-container').last().getByText('取消').tap();
	assert.match(await read(), /终稿查重/);
	await editor.locator('.mod-warning').tap();
	await page.locator('.modal-container').last().locator('.mod-warning').tap();
	await agenda.waitFor();
	assert.doesNotMatch(await read(), /终稿查重/);
	assert.match(await read(), /会议室 301/);
	assert.equal(await page.evaluate(() => dashboard.app.files[0].text), home);
	await page.keyboard.press('Escape');
	assert.equal(await countListeners(), before);
	await page.evaluate(() => {
		document.body.className = 'theme-light';
		document.body.removeAttribute('style');
	});
	await page.setViewportSize({ width: 1440, height: 1000 });
	await checkCalendarDrag(page, read, button);
	assert.equal(await countListeners(), before);
	assert.equal(await page.evaluate(() => dashboard.app.files[0].text), home);
	console.log('PASS calendar: keyboard, reload, Markdown edits, touch, delete confirmation and cleanup');
}
