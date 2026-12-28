import assert from 'node:assert/strict';

export async function checkTodoCheckboxes(page) {
	// 用宿主配色检查悬停和聚焦时插件没有覆盖复选框外观。
	const style = await page.addStyleTag({ content: `
		.theme-light { accent-color: #265d36; }
		.theme-dark { accent-color: #8cd69d; }
		input[type=checkbox] { appearance: none; border: 1px solid #ccdccc; }
	` });
	const source = page.locator('[data-source-kind=monthly] .dashboard-task-checkbox');
	const checked = page.locator('[data-card-id=todo-1] .dashboard-task-checkbox:checked').first();
	const appearance = el => {
		const css = getComputedStyle(el);
		return [css.accentColor, css.borderTopColor, css.appearance];
	};
	try {
		for (const theme of ['theme-light', 'theme-dark']) {
			await page.evaluate(name => { document.body.className = name; }, theme);
			const accent = await page.evaluate(() => getComputedStyle(document.body).accentColor);
			for (const box of [source.first(), source.nth(1), checked]) {
				await box.hover();
				assert.deepEqual(await box.evaluate(appearance), [accent, 'rgb(204, 220, 204)', 'none']);
				await page.mouse.move(1, 1);
				await box.focus();
				assert.deepEqual(await box.evaluate(appearance), [accent, 'rgb(204, 220, 204)', 'none']);
			}
		}
	} finally {
		await page.evaluate(() => { document.body.className = 'theme-light'; });
		await style.evaluate(el => el.remove());
	}

	const progress = source.first();
	const status = page.locator('[data-source-kind=monthly] .dashboard-source-status').first();
	assert.equal(await progress.evaluate(el => el.indeterminate && !el.checked), true);
	assert.equal(await status.isVisible(), true);
	// 模拟只在已选中时为 [/] 提供遮罩的主题。
	const marker = await page.addStyleTag({ content: `
		.task-list-item-checkbox[data-task="/"]:checked { mask-image: linear-gradient(black 50%, transparent 50%); }
	` });
	await page.evaluate(() => dashboard.app.workspace.trigger('css-change'));
	assert.equal(await progress.evaluate(el => el.checked && !el.indeterminate && getComputedStyle(el).maskImage !== 'none'), true);
	assert.equal(await progress.getAttribute('aria-description'), '进行中');
	assert.ok(await progress.evaluate(el => Math.abs(el.getBoundingClientRect().width / el.offsetWidth - 0.85) < 0.01));
	assert.equal(await checked.evaluate(el => getComputedStyle(el).scale), 'none');
	assert.equal(await status.isVisible(), false);
	assert.equal(await page.locator('[data-source-kind=monthly] .dashboard-progress-text').innerText(), '0%');
	await progress.press('Space');
	await page.locator('[data-source-kind=monthly] .dashboard-source-task[data-state="x"]').waitFor();
	await marker.evaluate(el => el.remove());
	await page.evaluate(() => dashboard.app.workspace.trigger('css-change'));
}

export async function checkTodoRows(page) {
	for (const card of ['.dashboard-card[data-card-id=todo-1]', '[data-source-kind=monthly]', '[data-source-kind=daily]']) {
		const row = page.locator(card + ' .dashboard-task-item').first();
		const metrics = await row.evaluate(el => {
			const label = el.querySelector('.dashboard-task-text');
			const extra = document.createElement(el.matches('.dashboard-source-task') ? 'p' : 'span');
			extra.textContent = '数据结构与算法学习 '.repeat(12);
			label.append(extra);
			const css = getComputedStyle(label);
			const result = {
				ellipsis: css.textOverflow === 'ellipsis' && css.overflow === 'hidden' && label.scrollWidth > label.clientWidth,
				singleLine: label.clientHeight <= Math.ceil(parseFloat(css.lineHeight)),
				fits: label.clientWidth > 0 && el.scrollWidth <= el.clientWidth,
				compact: getComputedStyle(el.parentElement).rowGap === '2px' && el.clientHeight <= 30,
				touch: !el.closest('.is-compact') || el.querySelector('.dashboard-source-locate, .dashboard-task-reminder-btn').clientHeight >= 30,
			};
			extra.remove();
			return result;
		});
		assert.deepEqual(metrics, { ellipsis: true, singleLine: true, fits: true, compact: true, touch: true }, card);
	}
}

export async function checkFeedback(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true });
	page.setDefaultTimeout(4000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		const root = page.locator('.reman-workspace-root');
		const modal = page.locator('.modal--dashboard');
		await root.locator('.dashboard-card-reorder-handle').first().waitFor();
		const checkIcons = async scope => {
			const issues = await scope.locator('button[data-icon]').evaluateAll(buttons => buttons
				.filter(button => !button.matches('.rm-icon[type=button]') || !button.getAttribute('aria-label')?.trim() ||
					button.closest('[title]') || button.querySelector('[title]'))
				.map(button => button.outerHTML));
			assert.deepEqual(issues, []);
		};
		await checkIcons(root);
		assert.equal(await root.locator('[title]').count(), 0);
		await page.mouse.move(1, 1);
		await root.locator('[data-card-id=todo-1] .dashboard-task-checkbox').first().focus();
		await page.keyboard.press('Tab');
		assert.equal(await page.evaluate(() => document.activeElement.matches('.dashboard-task-text')), true);
		const checkFocus = async button => {
			await button.focus();
			await page.waitForFunction(el => {
				if (el !== document.activeElement || getComputedStyle(el).outlineStyle === 'none') return false;
				for (let node = el; node; node = node.parentElement) {
					const css = getComputedStyle(node);
					if (css.visibility !== 'visible' || Number(css.opacity) === 0 || css.pointerEvents === 'none') return false;
				}
				return true;
			}, await button.elementHandle(), { timeout: 1800 }).catch(() => assert.fail('Invisible focus on ' + button));
		};
		for (const width of [1440, 390]) {
			await page.setViewportSize({ width, height: 900 });
			await page.evaluate(dark => {
				document.body.className = dark ? 'theme-dark' : 'theme-light';
				if (dark) document.body.style.cssText = '--interactive-accent:#a598ff;--background-primary:#232323;--text-normal:#eee;--text-error:#ff7777';
			}, width === 390);
			await page.keyboard.press('Tab');
			for (const selector of [
				'.dashboard-banner-edit-btn', '[data-column=Todo] .dashboard-section-toggle',
				'.dashboard-source-configure', '[data-card-id=todo-1] .dashboard-card-btn',
				width > 640 ? '.dashboard-task-delete' : '.dashboard-task-item .dashboard-reorder', '.dashboard-task-reminder-btn', '.dashboard-library-more',
				...(width > 640 ? ['.dashboard-banner-pin-btn', '.dashboard-qa-remove', '.dashboard-qa-pin-btn'] : []),
			]) await checkFocus(root.locator(selector).first());
			const toggle = root.locator('[data-column=Todo] .dashboard-section-toggle');
			await toggle.press('Enter');
			assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
			assert.equal(await toggle.getAttribute('aria-label'), '展开分区');
			await toggle.press('Space');
			assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
			const sort = root.locator('.dashboard-library-more');
			await sort.press('Enter');
			const direction = page.getByRole('menuitemradio', { name: /升序|降序/, checked: false });
			const next = await direction.innerText();
			await direction.click();
			await sort.press('Enter');
			assert.equal(await page.getByRole('menuitemradio', { name: next }).getAttribute('aria-checked'), 'true');
			await page.keyboard.press('Escape');
			if (width === 390) {
				await root.locator('.dashboard-library-more').blur();
				assert.ok(await root.locator('.dashboard-banner-edit-btn').evaluate(el => Number(getComputedStyle(el).opacity) > 0));
				await root.locator('.dashboard-banner-edit-btn').tap();
				assert.equal(await modal.locator('.modal-title').textContent(), '编辑横幅');
				await page.keyboard.press('Escape');
			}
		}

		const invalid = async (field, message) => {
			assert.ok(await field.evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid') === 'true'));
			const id = await field.getAttribute('aria-describedby');
			assert.match(await page.locator('#' + id).innerText(), message);
		};
		const add = root.locator('.dashboard-add-section');
		await add.press('Enter');
		await add.locator('input').press('Enter');
		await invalid(add.locator('input'), /分区名称/);
		await page.keyboard.press('Escape');
		assert.ok(await add.evaluate(el => el === document.activeElement));
		for (const kind of ['Tracking', 'Legacy']) {
			await root.locator('[data-column=' + kind + '] .dashboard-section-add-btn[data-icon=plus]').press('Enter');
			const input = modal.locator('input').last();
			await input.fill('  ');
			await input.press('Enter');
			await invalid(input, /属性名/);
			await input.press('Enter');
			assert.equal(await modal.locator('[role=alert]').count(), 1);
			await input.fill('fitness');
			assert.equal(await input.getAttribute('aria-invalid'), null);
			assert.equal(await modal.locator('[role=alert]').count(), 0);
			await page.keyboard.press('Escape');
		}
		await page.evaluate(() => {
			const { app, plugin } = dashboard;
			plugin.settings.taskTemplates = [{ id: 'a', name: '模板', tasks: ['任务'] }];
			new window.core.TemplatePickerModal(app, plugin, () => {}).open();
		});
		const confirm = modal.locator('.template-modal-actions button');
		assert.ok(await confirm.isDisabled());
		await modal.locator('.template-modal-item').press('Space');
		assert.ok(await confirm.isEnabled());
		await modal.locator('.template-modal-manage-btn').click();
		await checkIcons(modal);
		await modal.locator('.template-modal-create-btn').click();
		const save = modal.locator('.template-modal-form-actions .mod-cta');
		await save.click();
		await invalid(modal.locator('input').first(), /模板名称/);
		await modal.locator('input').first().fill('旅行');
		await save.click();
		await invalid(modal.locator('input').last(), /至少一条任务/);
		await modal.locator('input').last().fill('订票');
		await save.click();
		assert.ok(await modal.getByText('旅行', { exact: true }).isVisible());
		await page.keyboard.press('Escape');

		await page.evaluate(() => {
			const { app, plugin } = dashboard;
			app.workspace.getLeavesOfType = () => [];
			plugin.saveData = async () => {
				plugin.saveData = async () => {};
				throw new Error('Simulated failure');
			};
			window.core.DashboardPlugin.prototype.manageUsage.call(plugin);
		});
		await modal.getByText('添加项目', { exact: true }).click();
		await page.locator('[role=menu]').getByText('添加手动项目').click();
		const editor = modal.locator('.dashboard-usage-editor');
		await editor.getByLabel('名称').fill('测试');
		await modal.getByText('保存', { exact: true }).click();
		await invalid(editor.getByLabel('剩余'), /剩余量/);
		await editor.getByLabel('剩余').fill('10');
		await editor.getByLabel('单位').fill('GB');
		await modal.getByText('保存', { exact: true }).click();
		assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /保存失败/);
		assert.equal(await editor.getByLabel('剩余').inputValue(), '10');
		assert.equal(await page.evaluate(() => dashboard.plugin.settings.usageItems.length), 0);
		await modal.getByText('保存', { exact: true }).click();
		await modal.waitFor({ state: 'detached' });
		assert.equal(await page.evaluate(() => dashboard.plugin.settings.usageItems[0].remaining), 10);
		await page.evaluate(() => {
			window.core.setLanguage('en');
			new window.core.TemplatePickerModal(dashboard.app, dashboard.plugin, () => {}).open();
		});
		await modal.locator('.template-modal-manage-btn').click();
		assert.equal(await modal.locator('.template-modal-manage-edit').first().getAttribute('aria-label'), 'Edit');
		await page.keyboard.press('Escape');
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS themed icon labels, focus, keyboard controls, field errors, save failure and retry');
	} finally {
		await page.close();
	}
}
