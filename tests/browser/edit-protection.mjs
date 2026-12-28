import assert from 'node:assert/strict';

export async function checkEditProtection(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true });
	page.setDefaultTimeout(4500);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	const read = () => page.evaluate(async () => {
		const { view, app } = dashboard;
		await view.sync.writeQueue;
		return [app.files[0].text, app.modifyCount, app.files[1].frontmatter.total];
	});
	const external = text => page.evaluate(async value => {
		const { view, app } = dashboard;
		await app.vault.modify(app.files[0], value);
		await view.sync.refresh();
	}, text);
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		const memo = page.locator('[data-card-id=memo-1] .dashboard-memo-view');
		const draft = page.locator('[data-db-editing]');
		const start = async selector => {
			if (selector) await page.locator(selector).first().press('F2');
			else await memo.click();
			await draft.fill('unsaved123');
			await draft.evaluate(input => input.setSelectionRange(2, 5));
		};
		const initial = await read();
		for (const [selector, old, replacement] of [
			[null, 'See [[Learning/Learning.md]]', 'External memo'],
			['[data-card-id=memo-1] .dashboard-card-title', '### Ideas', '### External title'],
			['[data-card-id=todo-1] .dashboard-task-text', 'Read [[Learning/Learning.md]]', 'External task'],
			['[data-column=Todo] .dashboard-section-title', '## Todo', '## External section'],
		]) {
			await start(selector);
			const before = await read();
			await page.evaluate(async () => {
				await dashboard.view.refresh();
				await dashboard.view.refresh();
			});
			assert.deepEqual(await read(), before);
			assert.deepEqual(await draft.evaluate(input => [input === document.activeElement, input.value,
				input.selectionStart, input.selectionEnd]), [true, 'unsaved123', 2, 5]);
			const changed = initial[0].replace(old, replacement);
			assert.notEqual(changed, initial[0]);
			await external(changed);
			await draft.blur();
			assert.deepEqual(await read(), [changed, before[1] + 1, 5]);
			assert.equal(await draft.inputValue(), 'unsaved123');
			assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /草稿未保存/);
			await draft.press(selector ? 'Enter' : 'Control+Enter');
			assert.deepEqual(await read(), [changed, before[1] + 1, 5]);
			await draft.press('Escape');
			await draft.waitFor({ state: 'detached' });
			assert.ok((await page.locator('.reman-workspace-root').textContent()).includes(replacement.replace(/^#+ /, '')));
			await external(initial[0]);
		}

		// 让实际的防抖监听触发局部刷新。原索引对应的新任务不可被误改。
		const taskSelector = '[data-card-id=todo-1] .dashboard-task-text';
		await start(taskSelector);
		const reordered = initial[0].replace(/(- \[ \] Read .+)\r?\n(- \[x\] Finished)/, '$2\n$1');
		const beforeReorder = await read();
		await page.evaluate(text => dashboard.app.vault.modify(dashboard.app.files[0], text), reordered);
		await page.waitForFunction(() => dashboard.view.sync.getData().columns.find(col => col.name === 'Todo')
			.cards[0].tasks[0].text === 'Finished');
		assert.equal(await draft.inputValue(), 'unsaved123');
		assert.ok(await page.locator('[data-card-id=todo-1] .dashboard-task-checkbox').first().evaluate(el => !!el.closest('[inert]')));
		await draft.press('Enter');
		assert.deepEqual(await read(), [reordered, beforeReorder[1] + 1, 5]);
		await draft.press('Escape');
		assert.equal(await page.locator(taskSelector).first().textContent(), 'Finished');
		assert.equal(await page.locator('.reman-workspace-root [inert]').count(), 0);
		await external(initial[0]);

		await start(null);
		await external(initial[0].replace('Second memo line 1', 'Other card'));
		assert.match(await page.locator('[data-card-id=memo-2]').textContent(), /Other card/);
		await draft.blur();
		assert.match((await read())[0], /unsaved123[\s\S]*Other card/);
		await page.evaluate(async () => {
			const sync = dashboard.view.sync;
			const config = sync.getData().columns.find(c => c.name === 'Database').libraryConfig;
			await sync.updateLibraryConfig('Database', { ...config, tableColumns: ['total'] });
		});
		await page.locator('[data-column=Database] tbody td').nth(1).press('F2');
		await draft.fill('456');
		const saved = await read();
		await page.evaluate(() => dashboard.view.refresh());
		assert.equal(await draft.inputValue(), '456');
		assert.deepEqual(await read(), saved);
		await draft.press('Escape');
		assert.deepEqual(await read(), saved);

		for (const [raw, expected] of [[initial[0].replace('id: memo-2', 'id: memo-1'), /ID/], ['# Ordinary note', /无法识别主页/]]) {
			await external(raw);
			assert.match(await page.locator('[data-blocked] [role=alert]').innerText(), expected);
			assert.equal(await page.locator('.dashboard-card, .dashboard-add-section').count(), 0);
			assert.equal((await read())[0], raw);
			await external(initial[0]);
			await memo.waitFor();
		}
		// 新建任务的属性顺序与 Markdown 解析结果不同，失败回滚后仍能重试。
		await page.evaluate(async () => {
			const { app, view } = dashboard;
			await view.sync.addTask('todo-1', '追加任务');
			const process = app.vault.process;
			app.vault.process = async () => {
				app.vault.process = process;
				throw new Error('disk full');
			};
		});
		await page.locator(taskSelector).last().press('F2');
		await draft.fill('追加任务已重试');
		await draft.press('Enter');
		assert.doesNotMatch((await read())[0], /追加任务已重试/);
		await draft.press('Enter');
		assert.match((await read())[0], /追加任务已重试/);
		await start(null);
		const beforeClose = await read();
		await page.evaluate(async () => {
			await dashboard.view.onClose();
			dashboard.view.containerEl.remove();
		});
		assert.deepEqual(await read(), beforeClose);
		assert.deepEqual(errors, []);
		console.log('PASS programmatic refresh, caret, external conflicts, ordinary notes, duplicate IDs, recovery and close');
	} finally {
		await page.close();
	}
}
