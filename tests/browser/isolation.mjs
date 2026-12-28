import assert from 'node:assert/strict';

export async function checkIsolation(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1400, height: 900 }, hasTouch: true });
	page.setDefaultTimeout(4500);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		assert.deepEqual(await page.evaluate(() => {
			const controls = ['template-modal-list', 'template-modal-item', 'dashboard-card',
				'dashboard-library-toolbar', 'dashboard-qa-list', 'dashboard-tracker-stats', 'dashboard-heatmap-item'];
			const outside = document.body.createDiv();
			const result = controls.filter(cls => {
				const el = outside.createDiv({ cls });
				const style = getComputedStyle(el);
				return style.display !== 'block' || style.padding !== '0px' || style.overflow !== 'visible'
					|| style.maxHeight !== 'none' || style.borderWidth !== '0px';
			});
			outside.remove();
			return result;
		}), []);

		const accent = async () => page.locator('.dashboard-modal').last().evaluate(el => getComputedStyle(el).getPropertyValue('--db-accent').trim());
		await page.evaluate(async () => {
			const { view, app, plugin } = dashboard;
			view.getDashboardRoot().style.setProperty('--db-accent', '#cc0000');
			const other = window.other = new window.core.DashboardView({ app }, plugin);
			await other.onOpen();
			other.getDashboardRoot().style.setProperty('--db-accent', '#119944');
			other.getDashboardRoot().querySelector('.dashboard-banner-edit-btn').click();
		});
		assert.equal(await accent(), '#119944');
		await page.keyboard.press('Escape');
		await page.evaluate(() => {
			dashboard.plugin.settings.taskTemplates = [{ id: 'test', name: 'Continuous'.repeat(12), tasks: ['LongTask'.repeat(16)] }];
			window.other.openTemplatePicker('Todo');
		});
		assert.equal(await accent(), '#119944');
		await page.locator('.template-modal-manage-btn').click();
		await page.locator('.template-modal-manage-delete').click();
		assert.equal(await accent(), '#119944');
		assert.ok(await page.locator('.dashboard-modal').last().evaluate(el => el.scrollWidth <= el.clientWidth + 1));
		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');
		await page.evaluate(async () => {
			await window.other.onClose();
			window.other.containerEl.remove();
			dashboard.view.openCalendar(new Date());
		});
		assert.equal(await accent(), '#cc0000');
		await page.keyboard.press('Escape');

		// 宿主在另一份文档中创建弹窗。主窗口宽 1400px，子窗口宽 320px。
		assert.deepEqual(await page.evaluate(async () => {
			const frame = document.createElement('iframe');
			frame.width = '320';
			document.body.append(frame);
			const win = frame.contentWindow;
			window.core.installDom(win);
			const doc = window.activeDocument = win.document;
			for (const style of document.querySelectorAll('head style')) doc.head.append(style.cloneNode(true));
			doc.body.className = 'theme-light';
			const root = doc.body.createDiv('reman-workspace-root');
			root.style.setProperty('--db-accent', '#3399ee');
			const modal = new window.core.CalendarModal(dashboard.app, () => dashboard.plugin.settings, new Date(), () => {});
			modal.open(root);
			await Promise.resolve();
			const data = [win.getComputedStyle(modal.contentEl).getPropertyValue('--db-accent').trim(),
				win.getComputedStyle(doc.querySelector('.db-cal-day[aria-current] .db-cal-number')).backgroundColor,
				!!doc.querySelector('.db-cal-grid'), !!doc.querySelector('.db-cal-bar [data-focus="nav3"]')];
			doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
			data.push(doc.querySelectorAll('.modal-container').length);
			delete window.activeDocument;
			frame.remove();
			return data;
		}), ['#3399ee', 'rgb(51, 153, 238)', true, false, 0]);

		await page.setViewportSize({ width: 320, height: 760 });
		await page.waitForSelector('.reman-workspace-root.is-compact');
		const noOverflow = () => page.locator('.dashboard-modal').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
		for (const language of ['zh', 'en']) {
			await page.evaluate(language => {
				document.body.classList.toggle('theme-dark', language === 'en');
				document.body.style.fontSize = language === 'en' ? '18px' : '14px';
				window.core.setLanguage(language);
				dashboard.view.openTemplatePicker('Todo');
			}, language);
			assert.ok(await noOverflow(), 'template picker overflows');
			assert.equal(await page.locator('.template-modal-item-count').textContent(), language === 'en' ? '1 task' : '1 个任务');
			await page.locator('.template-modal-manage-btn').tap();
			assert.ok(await noOverflow(), 'template list overflows');
			for (const selector of ['.template-modal-manage-edit', '.template-modal-manage-delete']) {
				const box = await page.locator(selector).boundingBox();
				assert.ok(box.width >= 34 && box.height >= 34 && box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box));
			}
			await page.locator('.template-modal-manage-edit').tap();
			assert.ok(await noOverflow(), 'template editor overflows');
			assert.ok((await page.locator('.template-modal-task-remove').boundingBox()).width >= 34);
			await page.keyboard.press('Escape');
			await page.keyboard.press('Escape');
		}
		await page.evaluate(() => window.core.setLanguage('zh'));
		await page.locator('.dashboard-task-reminder-btn').first().tap();
		const today = page.locator('.dashboard-task-reminder-calendar-nav button:not(.rm-icon)');
		assert.equal(await today.textContent(), '今天');
		assert.ok((await today.boundingBox()).height >= 34);
		assert.deepEqual(await today.evaluate(el => {
			const style = getComputedStyle(el);
			return [style.backgroundColor, style.borderWidth, style.boxShadow];
		}), ['rgba(0, 0, 0, 0)', '0px', 'none']);
		await today.tap();
		await page.keyboard.press('Escape');
		await page.evaluate(() => dashboard.view.onClose());
		assert.equal(await page.locator('.modal-container, .dashboard-task-reminder-popup').count(), 0);
		assert.deepEqual(errors, []);
		console.log('PASS CSS isolation, two view accents, nested dialogs, secondary document, 320px templates and touch dates');
	} finally {
		await page.close();
	}
}
