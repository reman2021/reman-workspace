import assert from 'node:assert/strict';

// Playwright 默认隐藏原生滚动条，单独启用它们以验证指针悬停和拖动。
export async function checkScrollbarHover(url, chromium, executablePath) {
	const browser = await chromium.launch({ executablePath, ignoreDefaultArgs: ['--hide-scrollbars'] });
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });
		page.setDefaultTimeout(4000);
		await page.goto(url);
		const list = page.locator('.dashboard-task-list[data-card-id=todo-1]');
		await list.evaluate(el => {
			for (let i = 0; i < 14; i++) el.append(el.firstElementChild.cloneNode(true));
		});
		await page.addStyleTag({ content: 'body { --scrollbar-thumb-bg: rgb(0 0 0 / 10%); --scrollbar-active-thumb-bg: rgb(0 0 0 / 20%); }' });
		const color = el => getComputedStyle(el).scrollbarColor;
		for (const [scroller, vertical] of [[list, true], [page.locator('[data-column=Memo] .dashboard-section-cards'), false]]) {
			const point = await scroller.evaluate((el, vertical) => {
				const box = el.getBoundingClientRect();
				const gutter = vertical ? el.offsetWidth - el.clientWidth : el.offsetHeight - el.clientHeight;
				if (!gutter) return null;
				return vertical ? [box.right - gutter / 2, box.top + 30] : [box.left + 40, box.bottom - gutter / 2];
			}, vertical);
			if (!point) continue;
			await scroller.hover({ position: { x: 30, y: 20 } });
			const normal = await scroller.evaluate(color);
			await page.mouse.move(...point);
			const hover = await scroller.evaluate(color);
			assert.notEqual(hover, normal);
			await page.mouse.down();
			assert.notEqual(await scroller.evaluate(color), hover);
			await page.mouse.move(point[0] + (vertical ? 0 : 15), point[1] + (vertical ? 15 : 0), { steps: 3 });
			await page.mouse.up();
			await page.waitForFunction(el => el.scrollTop > 0 || el.scrollLeft > 0, await scroller.elementHandle());
			await scroller.hover({ position: { x: 30, y: 20 } });
			assert.equal(await scroller.evaluate(color), normal);
		}
		await page.evaluate(() => dashboard.view.onClose());
	} finally {
		await browser.close();
	}
}

export async function checkHierarchy(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1280, height: 960 } });
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		const root = page.locator('.reman-workspace-root');
		const heat = root.locator('.dashboard-heatmap-item').first();
		await heat.waitFor();
		assert.equal(await heat.locator('.dashboard-heatmap-item-key').count(), 0);
		await page.evaluate(async () => {
			const { view, app } = dashboard;
			const sync = view.sync;
			for (const file of app.files) file.stat.mtime = Date.now() - (file.basename === '中文' ? 0 : 60000);
			view.refreshRecentDocs();
			await sync.addQuickAction({ type: 'file', name: '本周工作计划与复盘', icon: 'file-text', target: 'Plan/中文.md' });
			await sync.updateCard('memo-1', { title: '项目记录'.repeat(20), color: '#f5f7f5', width: 160 });
			await sync.addCard('Empty', { title: '文档', body: '[[Plan/中文.md]]' });
			app.files.find(file => file.path === 'Learning/中文.md').frontmatter.actualDurationMinutes = 128;
			const library = sync.getData().columns.find(column => column.name === 'Database').libraryConfig;
			await sync.updateLibraryConfig('Database', { ...library, tableColumns: ['total', 'completed', 'tags', 'modified', 'actualDurationMinutes'] });
			await sync.updateHeatmapItem('Tracking', 'fitness', { label: '运动记录', days: 365 });
		});
		assert.equal(await heat.locator('.dashboard-heatmap-item-key').innerText(), 'fitness');
		assert.deepEqual((await root.locator('.dashboard-recent-folder').allTextContents()).sort(), ['Learning/', 'Plan/']);
		const label = root.locator('.dashboard-qa-name').filter({ hasText: '本周工作计划与复盘' });
		assert.equal(await label.evaluate(el => el.scrollWidth <= el.clientWidth), true);
		const actions = root.locator('.dashboard-sidebar .dashboard-qa-item');
		assert.equal(await actions.locator('.dashboard-reorder').count(), 0);
		const firstKey = await actions.first().getAttribute('data-qa-key');
		await actions.first().locator('.dashboard-qa-name').dragTo(actions.nth(1));
		assert.equal(await actions.nth(1).getAttribute('data-qa-key'), firstKey);
		await actions.nth(1).locator('.dashboard-qa-run').press('ArrowUp');
		assert.equal(await actions.first().getAttribute('data-qa-key'), firstKey);
		await label.click();
		assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Plan/中文.md');
		await label.hover();
		await actions.last().locator('.dashboard-qa-remove').click();
		const dialog = page.locator('.modal--dashboard');
		assert.equal(await dialog.locator('.mod-cta').innerText(), '移除');
		assert.ok((await dialog.innerText()).includes(await label.innerText()));
		await dialog.locator('.mod-cta').click();
		await label.waitFor({ state: 'detached' });
		const table = root.locator('.dashboard-library-table');
		const header = table.locator('th').nth(1);
		const cell = table.locator('tbody td').nth(1);
		const aligned = async direction => {
			for (const part of [header, cell]) {
				assert.equal(await part.evaluate(el => getComputedStyle(el).textAlign), direction);
			}
		};
		await aligned('right');
		assert.equal(await header.innerText(), 'total');
		// 类型按属性保留，切换测试样本来核对文本列与数字列的对齐。
		for (const [value, direction] of [['待核对', 'left'], [123, 'right']]) {
			await page.evaluate(async value => {
				dashboard.app.files[1].frontmatter.total = value;
				const sync = dashboard.view.sync;
				await sync.updateLibraryConfig('Database', sync.getData().columns.find(c => c.name === 'Database').libraryConfig);
			}, value);
			assert.equal(await cell.innerText(), String(value));
			await aligned(direction);
		}
		const title = root.locator('[data-card-id=memo-1] .dashboard-card-title');
		await title.hover();
		assert.equal(await title.getAttribute('aria-label'), '项目记录'.repeat(20));
		assert.equal(await title.getAttribute('title'), null);
		// 浅色卡片也应在悬停卡片时看清更多按钮，不必先移到图标上。
		const palette = root.locator('[data-card-id=memo-1] .dashboard-card-more');
		const other = root.locator('[data-card-id=memo-2] .dashboard-card-more');
		assert.equal(await palette.getAttribute('aria-label'), '更多操作');
		assert.equal(await palette.evaluate(el => getComputedStyle(el).getPropertyValue('--db-card-accent').trim()), '#f5f7f5');
		const color = el => getComputedStyle(el).color;
		assert.equal(await palette.evaluate(color), await other.evaluate(color));
		const visible = el => getComputedStyle(el.parentElement).opacity === '1' && el.offsetWidth > 0;
		await page.waitForFunction(visible, await palette.elementHandle());
		await page.mouse.move(1, 1);
		await page.waitForFunction(el => getComputedStyle(el.parentElement).opacity === '0', await palette.elementHandle());
		await palette.focus();
		await page.waitForFunction(visible, await palette.elementHandle());
		const before = await heat.elementHandle();
		const archive = root.locator('.dashboard-section-archive-toggle');
		await archive.press('Enter');
		assert.equal(await archive.getAttribute('aria-expanded'), 'true');
		const toggle = root.locator('[data-column=Todo] .dashboard-section-toggle');
		await toggle.press('Enter');
		assert.ok(await root.locator('.dashboard-archive-panel').isHidden());
		await toggle.press('Enter');
		assert.ok(await root.locator('.dashboard-archive-row').isVisible());
		await archive.press('Enter');
		assert.ok(await archive.evaluate(el => document.activeElement === el));
		assert.ok(await before.evaluate(el => el.isConnected));
		assert.equal(await cell.innerText(), '123');
		const task = root.locator('[data-card-id=todo-1] .dashboard-task-item').first();
		const bounds = await task.boundingBox();
		await task.hover();
		assert.deepEqual(await task.boundingBox(), bounds);
		const background = async el => {
			await Promise.all(el.getAnimations().map(animation => animation.finished));
			return getComputedStyle(el).backgroundColor;
		};
		const hover = await task.evaluate(background);
		assert.match(hover, /(?:\/ |, )0\.65\)$/);
		const checkbox = task.locator('.dashboard-task-checkbox');
		await checkbox.focus();
		const focused = await task.evaluate(background);
		assert.notEqual(focused, hover);
		assert.notEqual(focused, 'rgba(0, 0, 0, 0)');
		await checkbox.blur();
		const memo = root.locator('[data-card-id=memo-1] .dashboard-memo-view');
		await memo.hover();
		assert.equal(await memo.evaluate(background), hover);
		// 只有当前悬停的分区显示滑块，内层待办沿用分区显隐和宿主配色。
		const host = await page.addStyleTag({ content: `
			body { --scrollbar-thumb-bg: #58705d; --scrollbar-bg: #e4ebe6; --scrollbar-active-thumb-bg: #384e40; }
			body.theme-dark { --scrollbar-thumb-bg: #92aa98; --scrollbar-bg: #242b26; --scrollbar-active-thumb-bg: #9ab29f; --text-normal: #eee; }
		` });
		const strip = root.locator('[data-column=Memo] .dashboard-section-cards');
		const list = root.locator('.dashboard-task-list[data-card-id=todo-1]');
		const scrollStyle = el => [getComputedStyle(el).scrollbarWidth, getComputedStyle(el).scrollbarColor];
		const hidden = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)';
		for (const [theme, colors] of [
			['theme-light', 'rgb(88, 112, 93) rgb(228, 235, 230)'],
			['theme-dark', 'rgb(146, 170, 152) rgb(36, 43, 38)'],
		]) {
			await page.evaluate(name => { document.body.className = name; }, theme);
			await memo.hover();
			assert.deepEqual(await strip.evaluate(scrollStyle), ['thin', colors]);
			assert.deepEqual(await list.evaluate(scrollStyle), ['auto', hidden]);
			await task.hover();
			assert.deepEqual(await strip.evaluate(scrollStyle), ['thin', hidden]);
			assert.deepEqual(await list.evaluate(scrollStyle), ['auto', colors]);
			// 无头模式隐藏系统滑块，直接检查按住容器与按住子项时的样式区别。
			await page.mouse.down();
			assert.deepEqual(await list.evaluate(scrollStyle), ['auto', colors]);
			await page.mouse.up();
			const outer = root.locator('[data-column=Todo] .dashboard-section-cards');
			await list.hover({ position: { x: 4, y: (await list.boundingBox()).height - 4 } });
			await page.mouse.down();
			const [width, pressed] = await list.evaluate(scrollStyle);
			assert.equal(width, 'auto');
			assert.notEqual(pressed, colors);
			assert.ok(pressed.endsWith(colors.slice(colors.lastIndexOf('rgb('))));
			assert.deepEqual(await outer.evaluate(scrollStyle), ['thin', colors]);
			await page.mouse.up();
			assert.deepEqual(await list.evaluate(scrollStyle), ['auto', colors]);
		}
		await host.evaluate(el => el.remove());
		await page.mouse.move(1, 1);
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.waitForFunction(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)', await task.elementHandle());
		for (const [width, size, dark] of [[1280, 14, false], [641, 18, true], [390, 16, false], [320, 20, true]]) {
			await page.setViewportSize({ width, height: 960 });
			await page.evaluate(({ size, dark }) => {
				document.body.className = dark ? 'theme-dark' : 'theme-light';
				document.body.style.cssText = dark ? '--background-primary:#202020;--background-secondary:#292929;--text-normal:#eee;--text-muted:#aaa;--background-modifier-border:#444;--interactive-accent:#a598ff;' : '';
				document.body.style.fontSize = size + 'px';
			}, { size, dark });
			await page.waitForFunction(compact => document.querySelector('.reman-workspace-root').classList.contains('is-compact') === compact, width <= 640);
			const issues = await root.evaluate(el => {
				const failures = [];
				for (const item of el.querySelectorAll('.dashboard-qa-item,.dashboard-project-doc-item,.dashboard-task-item,.dashboard-heatmap-item-stat,.dashboard-add-section[role=button],.dashboard-memo-view')) {
					const css = getComputedStyle(item);
					const clear = 'rgba(0, 0, 0, 0)';
					const border = css.borderTopWidth !== '0px' && css.borderTopColor !== clear;
					if (css.backgroundColor !== clear || border || css.boxShadow !== 'none') failures.push(item.className);
				}
				for (const item of el.querySelectorAll('.dashboard-section-header,.dashboard-card-header,.dashboard-library-toolbar,.dashboard-library-content,.dashboard-heatmap-item,.dashboard-heatmap-item-header,.dashboard-tracker-stats')) {
					if (item.scrollWidth > item.clientWidth + 1) failures.push([item.className, item.scrollWidth, item.clientWidth]);
				}
				if (el.scrollWidth > el.clientWidth + 1) failures.push('pane');
				return failures;
			});
			assert.deepEqual(issues, [], 'Layout at ' + width + 'px / ' + size + 'px: ' + JSON.stringify(issues));
			if (width <= 390) {
				assert.ok(await root.locator('.dashboard-library-page-controls').evaluate(el => {
					const count = el.querySelector('.dashboard-library-count').getBoundingClientRect();
					const size = el.querySelector('.dashboard-library-more').getBoundingClientRect();
					return count.top < size.bottom && size.top < count.bottom;
				}));
				const gap = await root.evaluate(el => {
					const todo = el.querySelector('[data-column=Todo]');
					return todo.getBoundingClientRect().bottom - todo.querySelector('.dashboard-card').getBoundingClientRect().bottom;
				});
				assert.ok(gap >= 0 && gap < 30, 'Unused space below Todo: ' + gap);
				assert.ok(await root.evaluate(el => el.querySelector('.dashboard-banner-content').getBoundingClientRect().bottom <=
					el.querySelector('.dashboard-mobile-actions').getBoundingClientRect().top));
				assert.ok(await heat.locator('.dashboard-heatmap-item-grid').evaluate(el => el.scrollWidth > el.clientWidth));
				assert.ok(await root.locator('.dashboard-library-table-scroll').evaluate(el => el.scrollWidth > el.clientWidth));
			}
			if (width === 320 || width === 1280) {
				await root.evaluate(el => { el.scrollTop = 0; el.querySelector('.dashboard-kanban').scrollTop = 0; });
				await page.screenshot({ path: '.test-output/hierarchy-' + width + '.png' });
			}
		}
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS visual hierarchy: quiet rows, duplicate names, numeric edits, archives, large fonts and local scrolling');
	} finally {
		await page.close();
	}
}
