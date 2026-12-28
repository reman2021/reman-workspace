import assert from 'node:assert/strict';

export async function runModalTests({ test, core }) {
	await test('template selection passes the clicked row even if an older in-memory list has duplicate ids', async () => {
		const taskTemplates = ['A', 'B'].map(name => ({ id: 'dup', name, tasks: [name] }));
		let selected;
		const picker = new core.TemplatePickerModal(new core.App([]), { settings: { taskTemplates } },
			template => { selected = template; });
		picker.open();
		picker.contentEl.querySelectorAll('.template-modal-item')[1].click();
		picker.contentEl.querySelector('.template-modal-actions .mod-cta').click();
		await new Promise(resolve => setImmediate(resolve));
		assert.equal(selected, taskTemplates[1]);
	});

	await test('template edits retain drafts and reject a changed, removed or ambiguous original', async () => {
		const original = { id: 'first', name: '模板', tasks: ['A'] };
		const latest = { ...original, name: '外部更新' };
		let saves = 0;
		const plugin = Object.assign(new core.DashboardPlugin(), { app: new core.App([]), settings: { taskTemplates: [original] }, saveData: async () => { saves++; } });
		const picker = new core.TemplatePickerModal(plugin.app, plugin, () => {});
		picker.open();
		const root = picker.contentEl;
		root.querySelector('.template-modal-manage-btn').click();
		root.querySelector('.template-modal-manage-edit').click();
		const input = root.querySelector('.template-modal-input');
		input.value = '编辑草稿';
		const save = root.querySelector('.template-modal-form-actions .mod-cta');
		for (const items of [[latest], [], [original, latest]]) {
			plugin.settings.taskTemplates = items;
			const before = core.Notice.messages.length;
			save.click();
			await new Promise(resolve => setTimeout(resolve, 0));
			assert.equal(core.Notice.messages.length, before + 1);
			assert.match(core.Notice.messages.at(-1), /模板已变更/);
			assert.equal(plugin.settings.taskTemplates, items);
			assert.equal(saves, 0);
			assert.equal(input.value, '编辑草稿');
			assert.ok(input.isConnected && !save.disabled);
		}
		plugin.settings.taskTemplates = [original, { id: 'other', name: '另一项', tasks: [] }];
		save.click();
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.equal(saves, 1);
		assert.deepEqual(plugin.settings.taskTemplates.map(item => item.name), ['编辑草稿', '另一项']);
		picker.close();
	});

	await test('template navigation reuses the native title and Escape only dismisses the nested confirmation', () => {
		const plugin = { settings: { taskTemplates: [{ id: 'first', name: '模板', tasks: ['A'] }] } };
		const picker = new core.TemplatePickerModal(new core.App([]), plugin, () => {});
		const title = picker.titleEl;
		const checkTitle = text => {
			assert.equal(title.textContent, text);
			assert.equal(picker.modalEl.querySelector('.modal-title'), title);
			assert.equal(picker.contentEl.querySelector('h2, .template-modal-header'), null);
		};
		picker.open();
		checkTitle('选择模板');
		picker.contentEl.querySelector('.template-modal-manage-btn').click();
		checkTitle('管理模板');
		picker.contentEl.querySelector('.template-modal-manage-delete').click();
		assert.equal(document.querySelectorAll('.modal-title').length, 2);
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		assert.equal(document.querySelectorAll('.modal-title').length, 1);
		checkTitle('管理模板');
		picker.contentEl.querySelector('.template-modal-manage-edit').click();
		checkTitle('编辑');
		picker.contentEl.querySelector('.template-modal-back-btn').click();
		checkTitle('选择模板');
		picker.contentEl.querySelector('.template-modal-manage-btn').click();
		picker.contentEl.querySelector('.template-modal-create-btn').click();
		checkTitle('新建模板');
		picker.close();
		assert.equal(document.querySelector('.modal-container'), null);
	});

	await test('only explicit confirmation resolves true, all native dismissals cancel', async () => {
		const app = new core.App([]);
		for (const action of ['.modal-close-button', '.modal-bg', 'Escape', 'button:first-child', '.mod-warning']) {
			const result = core.showConfirmDialog(app, { title: '确认归档', message: '归档卡片？', confirmText: '归档' });
			assert.equal(document.querySelector('.modal-title').textContent, '确认归档');
			assert.equal(document.querySelector('.mod-warning').textContent, '归档');
			if (action === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: action }));
			else document.querySelector(action).click();
			assert.equal(await result, action === '.mod-warning');
			assert.equal(document.querySelector('.modal-container'), null);
		}
	});

	await test('pending confirmation blocks native dismissal until the write settles', async () => {
		let settle;
		const result = core.showConfirmDialog(new core.App([]), {
			title: '删除', message: '删除任务？', commit: () => new Promise(resolve => { settle = resolve; }),
		});
		const dialog = document.querySelector('.modal-container');
		dialog.querySelector('.mod-warning').click();
		for (const selector of ['.modal-close-button', '.modal-bg', 'button:first-child']) dialog.querySelector(selector).click();
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		assert.ok(dialog.isConnected);
		assert.equal(dialog.querySelector('.modal-content').getAttribute('aria-busy'), 'true');
		settle(true);
		assert.equal(await result, true);
		assert.equal(dialog.isConnected, false);
	});

	await test('confirmation awaits one commit, retains failures and allows retry', async () => {
		const app = new core.App([]);
		let attempts = 0;
		const result = core.showConfirmDialog(app, {
			title: '移除', message: '移除测试项？', danger: false, confirmText: '移除',
			commit: async () => ++attempts > 1,
		});
		const confirm = document.querySelector('.modal .mod-cta');
		confirm.click();
		confirm.click();
		assert.ok(confirm.disabled);
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.equal(attempts, 1);
		assert.ok(confirm.isConnected && !confirm.disabled);
		confirm.click();
		assert.equal(await result, true);
		assert.equal(attempts, 2);
	});

	await test('named template deletion keeps other templates across a failed save and retry', async () => {
		let attempts = 0;
		const plugin = Object.assign(new core.DashboardPlugin(), { app: new core.App([]), settings: { taskTemplates: [{ id: 'a', name: '晨练', tasks: ['A'] }] },
			saveData: async () => { if (++attempts === 1) throw new Error('failed'); } });
		const picker = new core.TemplatePickerModal(plugin.app, plugin, () => {});
		picker.open();
		picker.contentEl.querySelector('.template-modal-manage-btn').click();
		picker.contentEl.querySelector('.template-modal-manage-delete').click();
		const confirm = document.querySelector('.modal .mod-warning');
		assert.match(confirm.closest('.modal-content').textContent, /晨练/);
		plugin.settings.taskTemplates = [...plugin.settings.taskTemplates, { id: 'b', name: '晚练', tasks: ['B'] }];
		confirm.click();
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.ok(confirm.isConnected && !confirm.disabled);
		assert.equal(plugin.settings.taskTemplates.length, 2);
		confirm.click();
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.deepEqual(plugin.settings.taskTemplates.map(t => t.name), ['晚练']);
		assert.equal(confirm.isConnected, false);
		picker.close();
	});

	await test('reminders keep task text in the body and a short native title', () => {
		let snoozed = false;
		const modal = new core.ReminderNoticeModal(new core.App([]), '检查进度', () => {}, () => { snoozed = true; });
		modal.open();
		assert.equal(modal.titleEl.textContent, '任务到期');
		assert.equal(modal.contentEl.querySelector('.dashboard-reminder-message').textContent, '检查进度');
		modal.contentEl.querySelector('button').click();
		assert.ok(snoozed);
		assert.equal(document.querySelector('.modal-container'), null);
	});

	await test('a failed reminder action stays open and can be retried', async () => {
		let attempts = 0;
		const modal = new core.ReminderNoticeModal(new core.App([]), '重试提醒', async () => ++attempts > 1, () => {});
		modal.open();
		const button = modal.contentEl.querySelector('.mod-cta');
		button.click();
		button.click();
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.equal(button.disabled, false);
		assert.equal(attempts, 1);
		assert.ok(button.isConnected);
		button.click();
		await Promise.resolve();
		assert.equal(attempts, 2);
		assert.equal(button.isConnected, false);
	});
}
