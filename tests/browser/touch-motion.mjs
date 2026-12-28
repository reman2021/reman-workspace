import assert from 'node:assert/strict';

export async function checkTouchAndMotion(main) {
	const page = await main.context().browser().newPage({
		viewport: { width: 1280, height: 900 }, hasTouch: true, reducedMotion: 'reduce',
	});
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		const root = page.locator('.reman-workspace-root');
		const chart = root.locator('.dashboard-tracker-chart');
		assert.equal(await chart.getAttribute('role'), 'img');
		assert.match(await chart.getAttribute('aria-description'), /最小.*最大/);
		assert.ok(await chart.evaluate(el => document.getElementById(el.getAttribute('aria-labelledby'))?.textContent));
		const add = root.locator('.dashboard-add-section');
		await add.press('Enter');
		const group = add.getByRole('group', { name: '分区类型' });
		const selected = () => group.getByRole('button', { pressed: true }).getAttribute('data-type');
		assert.equal(await selected(), 'projects');
		await add.locator('input').fill('Todo');
		assert.equal(await selected(), 'todo');
		await group.locator('[data-type=memo]').press('Space');
		assert.equal(await selected(), 'memo');
		await page.keyboard.press('Escape');
		assert.ok(await add.evaluate(el => el === document.activeElement));

		await page.evaluate(async () => {
			const { view } = dashboard;
			const config = view.sync.getData().columns.find(c => c.name === 'Database').libraryConfig;
			await view.sync.updateLibraryConfig('Database', { ...config, filters: [], pageSize: 10 });
			window.scrolls = [];
			const scroll = Element.prototype.scrollIntoView;
			Element.prototype.scrollIntoView = function (options) {
				if (options?.behavior) window.scrolls.push([options.behavior, options.block]);
				scroll.call(this, options);
			};
		});
		const next = root.locator('.dashboard-library-pagination-btn').last();
		await next.press('Enter');
		await root.locator('[data-column=Memo] .dashboard-section-add-btn').press('Enter');
		await page.waitForFunction(() => window.scrolls.some(([, block]) => block === 'center'));
		assert.deepEqual(await page.evaluate(() => window.scrolls), [['instant', 'nearest'], ['instant', 'center']]);

		// 手动推进轮播一拍，避免依赖真实的半小时等待。仅拦截两个长周期定时器。
		assert.equal(await page.evaluate(async () => {
			const original = window.setInterval;
			window.ticks = [];
			window.setInterval = (fn, ms, ...args) => {
				if ([1800000, 3600000].includes(ms)) window.ticks.push(fn);
				return original(fn, ms, ...args);
			};
			try {
				await dashboard.view.sync.updateBanner({ quoteLibraryPath: '', quotes: [
					{ quote: 'A', author: '1' }, { quote: 'B', author: '2' },
				], images: [location.origin + '/one.png', location.origin + '/two.png'] });
			} finally { window.setInterval = original; }
			window.bannerValues = () => [document.querySelector('.dashboard-banner-quote').textContent,
				document.querySelector('.dashboard-banner-author').textContent,
				document.querySelector('.dashboard-banner').style.backgroundImage];
			return window.ticks.length;
		}), 2);
		const first = await page.evaluate(() => window.bannerValues());
		const tick = () => page.evaluate(() => {
			window.ticks.forEach(fn => fn());
			return window.bannerValues();
		});
		const second = await tick();
		assert.ok(second.every((v, i) => v && v !== first[i]));
		const fading = root.locator('[class*="--fading"]');
		assert.equal(await fading.count(), 0);
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await next.press('Enter');
		assert.deepEqual(await page.evaluate(() => window.scrolls.at(-1)), ['smooth', 'nearest']);
		assert.deepEqual(await tick(), second);
		assert.equal(await fading.count(), 3);
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.waitForFunction(() => !document.querySelector('[class*="--fading"]'));
		assert.deepEqual(await page.evaluate(() => window.bannerValues()), first);

		for (const [width, theme] of [[390, 'theme-light'], [320, 'theme-dark']]) {
			await page.setViewportSize({ width, height: 844 });
			await page.evaluate(theme => {
				document.body.className = theme;
				document.querySelector('.reman-workspace-root').style.fontSize = '20px';
			}, theme);
			await root.locator('.dashboard-mobile-action-btn').first().waitFor();
			await add.press('Enter');
			for (const selector of ['.dashboard-library-toolbar', '.dashboard-library-pagination-nav', '.dashboard-heatmap-item-actions', '.dashboard-add-section-row']) {
				await root.locator(selector).evaluate(el => el.scrollIntoView({ block: 'center' }));
				const boxes = await root.locator(selector + ' button:visible').evaluateAll(buttons => buttons.map(button => {
					const box = button.getBoundingClientRect();
					const hit = document.elementFromPoint(box.left + 4, box.top + 4);
					return { ...box.toJSON(), reachable: button.disabled || button.contains(hit) };
				}));
				assert.ok(boxes.length >= 2, selector);
				for (const [i, box] of boxes.entries()) {
					assert.ok(box.reachable && box.width >= 34 && box.height >= 34 && box.left >= 0 && box.right <= width, selector + JSON.stringify(box));
					assert.ok(boxes.slice(i + 1).every(other => other.left >= box.right || other.right <= box.left
						|| other.top >= box.bottom || other.bottom <= box.top), selector);
				}
			}
			await add.locator('input').press('Escape');
		}

		const grid = root.locator('.dashboard-heatmap-item-grid-inner');
		await grid.evaluate(el => el.scrollIntoView({ block: 'center' }));
		const gap = await grid.evaluate(el => {
			const cells = [...el.querySelectorAll('[role=button]')];
			const cell = cells.find(c => c.nextElementSibling?.hasAttribute('aria-label')
				&& c.nextElementSibling.getBoundingClientRect().top > c.getBoundingClientRect().top);
			const rect = cell.getBoundingClientRect();
			const x = Math.round(rect.left + rect.width / 2), y = Math.ceil(rect.bottom);
			return { x, y, inGap: document.elementFromPoint(x, y) === el, label: cell.getAttribute('aria-label') };
		});
		assert.ok(gap.inGap);
		const notices = () => page.evaluate(() => window.core.Notice.messages);
		const before = await notices();
		await page.touchscreen.tap(gap.x, gap.y);
		assert.deepEqual(await notices(), [...before, gap.label]);
		await grid.locator('.dashboard-heatmap-item-cell--empty').first().tap();
		assert.equal((await notices()).length, before.length + 1);

		const remove = root.locator('.dashboard-heatmap-item-btn--danger');
		await remove.press('Enter');
		const dialog = page.locator('.modal-content');
		assert.match(await dialog.innerText(), /Fitness.*保留/);
		await page.keyboard.press('Escape');
		await page.waitForFunction(() => document.activeElement.matches('.dashboard-heatmap-item-btn--danger'));
		await remove.tap();
		const originalButton = await remove.elementHandle();
		await page.evaluate(() => {
			const vault = dashboard.app.vault;
			const process = vault.process;
			vault.process = async () => { vault.process = process; throw new Error('disk full'); };
		});
		await dialog.locator('.mod-cta').tap();
		await page.evaluate(() => dashboard.view.sync.writeQueue);
		assert.ok(await dialog.isVisible());
		assert.equal(await remove.count(), 1);
		assert.ok(await originalButton.evaluate(el => el.isConnected));
		await dialog.locator('.mod-cta').tap();
		await dialog.waitFor({ state: 'detached' });
		assert.equal(await remove.count(), 0);
		assert.ok(await page.evaluate(() => !dashboard.app.files[0].text.includes('id: fitness')
			&& dashboard.app.files.filter(f => f.frontmatter?.fitness).length === 7));
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await tick();
		assert.equal(await fading.count(), 3);
		await page.evaluate(async () => {
			window.oldQuote = document.querySelector('.dashboard-banner-quote');
			await dashboard.view.onClose();
		});
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.waitForTimeout(650);
		assert.equal(await page.evaluate(() => window.oldQuote.textContent), first[0]);
		assert.deepEqual(errors, []);
		console.log('PASS touch target sizes and gaps, section selection, reduced motion, scrolling and heatmap retry');
	} finally {
		await page.close();
	}
}
