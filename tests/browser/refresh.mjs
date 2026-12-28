import assert from 'node:assert/strict';

export async function checkRefresh(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 1080 }, hasTouch: true });
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		await page.addStyleTag({ content: '.dashboard-task-reminder-btn::after { content: "◷"; font-size: 14px; }' });
		assert.deepEqual(await page.evaluate(async () => {
			const { view, app, plugin } = dashboard;
			const canvas = document.querySelector('canvas');
			const chart = window.core.Chart.getChart(canvas);
			const counts = () => [app.vault.count(), app.workspace.count()].join('/');
			const before = counts();
			const other = new window.core.DashboardView({ app }, plugin);
			await other.onOpen();
			const otherCanvas = other.containerEl.querySelector('canvas');
			const second = window.core.Chart.getChart(otherCanvas);
			const row = view.containerEl.querySelector('[data-card-id=todo-1] .dashboard-task-item');
			const dest = other.containerEl.querySelectorAll('[data-card-id=todo-1] .dashboard-task-item')[1];
			const dt = new DataTransfer();
			row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
			dest.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
			row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
			await other.sync.writeQueue;
			const bell = view.containerEl.querySelector('.dashboard-task-reminder-btn');
			bell.scrollIntoView({ block: 'center' });
			bell.click();
			const popup = document.querySelector('.dashboard-task-reminder-popup');
			const otherBell = other.containerEl.querySelector('.dashboard-task-reminder-btn');
			otherBell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			otherBell.click();
			if (document.querySelectorAll('.dashboard-task-reminder-popup').length !== 2) throw new Error('another view closed the reminder');
			const resize = other.containerEl.querySelector('.dashboard-card-resize-handle');
			resize.dispatchEvent(new MouseEvent('mousedown', { clientX: 20 }));
			await other.onClose();
			document.dispatchEvent(new MouseEvent('mouseup', { clientX: 60 }));
			other.containerEl.remove();
			return [!!chart && !!second && second !== chart, window.core.Chart.getChart(canvas) === chart,
				!window.core.Chart.getChart(otherCanvas), before === counts(), popup.isConnected && document.querySelectorAll('.dashboard-task-reminder-popup').length === 1, app.modifyCount];
		}), [true, true, true, true, true, 0]);

		const hour = page.locator('.dashboard-task-reminder-time input').first();
		await hour.fill('14:12');
		await page.evaluate(async () => {
			const { view, app } = dashboard;
			const root = view.containerEl.querySelector('.reman-workspace-root');
			const card = root.querySelector('[data-card-id=todo-1]');
			const home = app.files[0];
			await app.vault.modify(home, home.text.replace('Second memo line 1', 'External change'));
			await view.sync.refresh();
			if (!card.isConnected || !root.querySelector('[data-card-id=memo-2]').textContent.includes('External change')) throw new Error('external update was not scoped');
			await view.sync.updateCard('memo-2', { body: 'New content' });
			window.beforeRefresh = document.querySelector('.dashboard-library-files tbody tr');
			dashboard.app.files[1].frontmatter.completed++;
			// 属性修改由所属文件的元数据事件通知，另一个文件只变更正文。
			app.metadataCache.trigger('changed', app.files[1]);
			await app.vault.modify(app.files[2], 'changed');
		});
		await page.waitForFunction(() => !window.beforeRefresh.isConnected);
		assert.equal(await hour.inputValue(), '14:12');
		await hour.focus();
		await page.keyboard.press('Escape');
		assert.equal(await page.locator('.dashboard-task-reminder-btn:focus').count(), 1);

		assert.deepEqual(await page.evaluate(async () => {
			const { view } = dashboard;
			await view.sync.addCard('Todo', { id: 'todo-2', title: 'Other' });
			const input = document.querySelector('[data-card-id=todo-1] .dashboard-task-input');
			input.focus();
			input.value = 'waiting';
			input.setSelectionRange(2, 4);
			await view.sync.toggleTask('todo-2', 0, true);
			const same = input.isConnected && input === document.activeElement;
			await view.refresh();
			const next = document.activeElement;
			return [same, next.value, next.selectionStart, next.selectionEnd];
		}), [true, 'waiting', 2, 4]);

		await page.evaluate(async () => {
			const config = window.core.defaultTodoSources();
			config.monthly.enabled = true;
			config.daily.enabled = true;
			await dashboard.view.sync.updateTodoSources('Todo', config);
		});
		await page.waitForSelector('.dashboard-source-task');
		assert.deepEqual(await page.evaluate(async () => {
			const { app } = dashboard;
			const btn = document.querySelector('[data-source-kind=monthly] .dashboard-source-refresh');
			const old = document.querySelector('.dashboard-source-task');
			const read = app.vault.read;
			let release;
			app.vault.read = file => new Promise(resolve => { release = () => resolve(file.text + '\n- [ ] stale'); });
			btn.focus();
			btn.click();
			const retained = old.isConnected && btn === document.activeElement;
			app.vault.read = read;
			btn.click();
			await new Promise(resolve => setTimeout(resolve, 20));
			release();
			await new Promise(resolve => setTimeout(resolve, 20));
			window.daily = document.querySelector('[data-source-kind=daily] .dashboard-source-refresh');
			await app.vault.modify(app.files.at(-1), app.files.at(-1).text + '\n- [ ] new task');
			return [retained, !old.isConnected, document.activeElement.matches('.dashboard-source-refresh'), document.querySelectorAll('.dashboard-source-task').length];
		}), [true, true, true, 2]);
		await page.waitForFunction(() => document.querySelectorAll('.dashboard-source-task').length === 3);
		assert.equal(await page.evaluate(() => window.daily.isConnected && !document.body.innerText.includes('stale')), true);

		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForSelector('.dashboard-mobile-action-btn');
		await page.evaluate(() => dashboard.view.sync.updateHeatmapItem('Tracking', 'fitness', { days: 365 }));
		assert.deepEqual(await page.evaluate(async () => {
			const grid = () => document.querySelector('.dashboard-heatmap-item-grid');
			const end = grid().scrollWidth - grid().clientWidth;
			const right = end > 50 && Math.abs(grid().scrollLeft - end) <= 1;
			grid().scrollLeft = 33;
			const search = document.querySelector('.dashboard-library-search');
			search.value = '中文';
			search.focus();
			search.setSelectionRange(0, 1);
			await dashboard.view.refresh();
			const active = document.activeElement;
			return [right, grid().scrollLeft, active.value, active.selectionStart, active.selectionEnd];
		}), [true, 33, '中文', 0, 1]);
		await page.evaluate(async () => {
			window.search = document.querySelector('.dashboard-library-search');
			window.beforeRefresh = document.querySelector('.dashboard-library-files tbody tr');
			dashboard.app.files[1].frontmatter.completed++;
			await dashboard.app.vault.modify(dashboard.app.files[1], 'changed again');
		});
		await page.waitForFunction(() => !window.beforeRefresh.isConnected);
		assert.deepEqual(await page.evaluate(() => [window.search === document.activeElement, window.search.selectionStart, window.search.selectionEnd]), [true, 0, 1]);
		await page.locator('.dashboard-mobile-action-btn').nth(1).click();
		assert.deepEqual(await page.evaluate(() => {
			const { view, app } = dashboard;
			const first = document.querySelector('.dashboard-mobile-drawer .dashboard-recent-item');
			first.focus();
			app.files[4].stat.mtime = Date.now() + 5000;
			view.refreshRecentDocs();
			const paths = Array.from(document.querySelectorAll('.dashboard-recent-list'), el => el.firstElementChild.dataset.path);
			return [paths, document.activeElement.dataset.path === first.dataset.path];
		}), [['Library/quotes.md', 'Library/quotes.md'], true]);
		const recentPath = await page.evaluate(() => document.activeElement.dataset.path);
		await page.evaluate(() => dashboard.view.refresh());
		assert.equal(await page.evaluate(() => document.activeElement.closest('.dashboard-mobile-drawer') && document.activeElement.dataset.path), recentPath);
		await page.keyboard.press('Escape');
		assert.deepEqual(await page.evaluate(async () => {
			const { view, app, plugin } = dashboard;
			const count = () => document.querySelectorAll('.dashboard-reminder-message').length;
			await view.sync.editTaskReminder('todo-1', 0, '2020-01-01 09:00');
			view.reminderController.check();
			const other = new window.core.DashboardView({ app }, plugin);
			await other.onOpen();
			const open = count();
			await view.refresh();
			view.reminderController.check();
			const rebuilt = count();
			await other.onClose();
			const afterOther = count();
			await view.sync.toggleTask('todo-1', 0, true);
			const completed = count();
			// 完成后任务已移至列表末尾。
			await view.sync.toggleTask('todo-1', 1, false);
			view.reminderController.check();
			const again = count();
			await view.onClose();
			return [open, rebuilt, afterOther, completed, again, count(), app.vault.count(), app.workspace.count()];
		}), [1, 1, 1, 0, 1, 0, 0, 0]);
		assert.deepEqual(await page.evaluate(async () => {
			const { app, plugin } = dashboard;
			const early = new window.core.DashboardView({ app }, plugin);
			const opening = early.onOpen();
			await early.onClose();
			await opening;
			const late = new window.core.DashboardView({ app }, plugin);
			let release;
			const read = app.vault.read;
			app.vault.read = file => new Promise(resolve => { release = () => resolve(file.text); });
			const loading = late.onOpen();
			await new Promise(resolve => setTimeout(resolve, 0));
			await late.onClose();
			app.vault.read = read;
			release();
			await loading;
			return [app.vault.count(), app.workspace.count(), early.reminderController.timer, late.reminderController.timer];
		}), [0, 0, null, null]);
		assert.deepEqual(errors, []);
		console.log('PASS partial refresh, retained drafts, focus, heatmap scroll, slow sources, reminders and two-view isolation');
	} finally {
		await page.close();
	}
}
