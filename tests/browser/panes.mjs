import assert from 'node:assert/strict';

export async function checkPaneLayout(page) {
	const root = page.locator('.reman-workspace-root');
	const sidebar = root.locator('.dashboard-sidebar');
	const actions = root.locator('.dashboard-mobile-actions');
	const drawer = root.locator('.dashboard-mobile-drawer');
	const banner = root.locator('.dashboard-banner');
	const pin = banner.locator('.dashboard-banner-pin-btn');
	const width = async size => {
		await root.evaluate((el, px) => {
			el.style.width = px + 'px';
			el.style.height = '760px';
			el.style.marginLeft = '100px';
		}, size);
		await page.waitForFunction(narrow => document.querySelector('.reman-workspace-root').classList.contains('is-compact') === narrow,
			size <= 640, { timeout: 2500 });
	};
	const original = await root.getAttribute('style');
	await pin.evaluate(el => el.click());
	assert.ok(await banner.evaluate(el => el.classList.contains('dashboard-banner--collapsed')));
	for (const size of [640, 390, 320]) {
		await width(size);
		assert.ok(await sidebar.isHidden());
		assert.ok(await actions.isVisible());
		assert.ok(!await banner.evaluate(el => el.classList.contains('dashboard-banner--collapsed')));
		const layout = await root.evaluate(el => {
			const measure = selector => el.querySelector(selector).getBoundingClientRect().width;
			return {
				room: measure('.dashboard-kanban-wrapper'),
				memo: measure('[data-column=Memo] .dashboard-card'),
				todo: measure('[data-column=Todo] .dashboard-card'),
				overflow: el.scrollWidth - el.clientWidth,
			};
		});
		assert.ok(layout.room >= size - 32 && layout.overflow <= 1, JSON.stringify(layout));
		assert.ok(Math.abs(layout.memo - size * 0.7) < 2 && Math.abs(layout.todo - size * 0.6) < 2, JSON.stringify(layout));
	}
	await actions.locator('button').first().click();
	const pane = await root.boundingBox();
	const rect = await drawer.boundingBox();
	assert.ok(rect.x >= pane.x && rect.x + rect.width <= pane.x + pane.width + 1);
	assert.ok(rect.y > pane.y && rect.y + rect.height <= pane.y + pane.height + 1);
	await width(641);
	assert.equal(await drawer.count(), 0);
	assert.ok(await sidebar.isVisible());
	assert.ok(await actions.isHidden());
	assert.ok(await banner.evaluate(el => el.classList.contains('dashboard-banner--collapsed')));
	await pin.evaluate(el => el.click());
	await root.evaluate((el, style) => {
		if (style === null) el.removeAttribute('style');
		else el.setAttribute('style', style);
	}, original);
	assert.ok(await sidebar.evaluate(el => el.classList.contains('dashboard-sidebar--pinned')));
	console.log('PASS split pane: 640/390/320px, drawer bounds, desktop sidebar and banner restoration');
}
