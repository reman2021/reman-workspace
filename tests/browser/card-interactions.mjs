import assert from 'node:assert/strict';

async function checkDrops(page) {
	await page.evaluate(async () => {
		const { app, view } = dashboard;
		await view.sync.addCard('Empty', { id: 'docs', title: 'Documents', body: '备注\n[[Library/quotes.md]]' });
		window.dropFiles = async (selector, paths, type = 'files') => {
			const files = paths.map(path => app.vault.getFileByPath(path));
			app.dragManager = { draggable: type === 'file' ? { type, file: files[0] }
				: type === 'stale' ? { type: 'file', file: new window.core.TFile(paths[0]) }
				: type === 'text' ? null : { type, files } };
			const target = document.querySelector(selector);
			const card = target.closest('.dashboard-card');
			const dataTransfer = new DataTransfer();
			dataTransfer.setData('text/plain', paths[0]);
			const dispatch = name => target.dispatchEvent(new DragEvent(name, { bubbles: true, cancelable: true, dataTransfer }));
			dispatch('dragover');
			const marked = card.classList.contains('db-file-over');
			dispatch('drop');
			if (card.classList.contains('db-file-over')) throw Error('drop highlight remained');
			app.dragManager = null;
			await view.sync.writeQueue;
			return marked;
		};
	});
	const memo = '[data-card-id=memo-1] .dashboard-memo-view';
	const todo = '[data-card-id=todo-1] .dashboard-task-text';
	const docs = '[data-card-id=docs] .dashboard-project-doc-name';
	const drop = (selector, paths, type) => page.evaluate(args => window.dropFiles(...args), [selector, paths, type]);
	const state = () => page.evaluate(() => {
		const { app } = dashboard;
		const cards = window.core.parse(app.files[0].text).columns.flatMap(col => col.cards);
		return { writes: app.modifyCount, memo: cards.find(c => c.id === 'memo-1').body,
			docs: cards.find(c => c.id === 'docs').body, tasks: cards.find(c => c.id === 'todo-1').tasks.map(t => t.text) };
	});
	const start = await state();
	const paths = ['Learning/中文.md', 'Plan/中文.md'];
	assert.ok(await drop(memo, paths, 'file'));
	assert.ok(await drop(todo, [...paths, paths[0]]));
	assert.ok(await drop(docs, paths));
	const saved = await state();
	assert.equal(saved.writes, start.writes + 3);
	assert.equal(saved.memo, start.memo + '\n[[Learning/中文.md]]');
	assert.equal(saved.docs, start.docs + '\n[[Learning/中文.md]]\n[[Plan/中文.md]]');
	assert.deepEqual(saved.tasks, [...start.tasks, ...paths.map(path => '[[' + path + ']]')]);
	await drop(memo, paths, 'file');
	await drop(todo, paths);
	await drop(docs, paths);
	for (const type of ['text', 'stale', 'folder']) assert.equal(await drop(memo, ['Plan/中文.md'], type), false);
	assert.equal(await drop('[data-card-id=tracker-1]', paths), false);
	await page.evaluate(() => {
		dashboard.app.files.push(new window.core.TFile('.internal/a.md'), new window.core.TFile('bad#part.md'));
	});
	for (const path of ['.internal/a.md', 'bad#part.md']) assert.equal(await drop(memo, ['Plan/中文.md', path]), false);
	await page.locator(todo).first().press('F2');
	await page.locator(todo + ' textarea').fill('保留编辑');
	assert.equal(await drop(todo, ['Library/quotes.md']), false);
	assert.equal(await page.locator(todo + ' textarea').inputValue(), '保留编辑');
	await page.keyboard.press('Escape');
	assert.deepEqual(await state(), saved);
	console.log('PASS vault file drops, one write per batch, Markdown roundtrip, duplicates, unsupported and editing targets');
}

async function checkThemeAndTouch(page) {
	await page.setViewportSize({ width: 320, height: 820 });
	const root = page.locator('.reman-workspace-root');
	await page.waitForSelector('.reman-workspace-root.is-compact');
	await page.evaluate(async () => {
		document.body.style.fontSize = '18px';
		document.body.style.setProperty('--text-on-accent', '#102030');
		const { sync } = dashboard.view;
		const config = sync.getData().columns.find(c => c.name === 'Database').libraryConfig;
		await sync.updateLibraryConfig('Database', { ...config, filters: [], pageSize: 10 });
	});
	assert.equal(await root.locator('.dashboard-library-pagination-page.active').evaluate(el => getComputedStyle(el).color), 'rgb(16, 32, 48)');
	const row = root.locator('[data-card-id=todo-1] .dashboard-task-item').first();
	const label = row.locator('.dashboard-task-text');
	const link = label.locator('.dashboard-wikilink');
	const before = await row.boundingBox();
	assert.ok(before.height <= 30);
	for (const selector of ['[data-column=Todo] .dashboard-section-title', '[data-card-id=todo-1] .dashboard-card-title']) {
		const title = root.locator(selector).first();
		const box = await title.boundingBox();
		assert.ok(box.height >= 29, selector + JSON.stringify(box));
		await title.tap({ position: { x: 6, y: 2 } });
		await title.locator('input').waitFor();
		await page.keyboard.press('Escape');
	}
	const box = await label.boundingBox();
	assert.ok(box.height >= 29);
	await label.tap({ position: { x: 3, y: 2 } });
	await label.locator('textarea').waitFor();
	await page.keyboard.press('Escape');
	await label.locator('textarea').waitFor({ state: 'detached' });
	const point = await link.evaluate(el => {
		el.scrollIntoView({ block: 'center', behavior: 'instant' });
		const rect = el.getBoundingClientRect();
		const parent = el.parentElement.getBoundingClientRect();
		const x = rect.left + 3;
		const y = parent.top + 2;
		return [x, y, document.elementFromPoint(x, y) === el];
	});
	assert.ok(point[2], JSON.stringify(point));
	await page.touchscreen.tap(point[0], point[1]);
	assert.equal(await label.locator('textarea').count(), 0);
	assert.equal(await row.locator('input[type=checkbox]').isChecked(), false);
	assert.equal((await row.boundingBox()).height, before.height);
	await page.evaluate(() => {
		const { view } = dashboard;
		view.openBannerEditModal(view.sync.getData());
	});
	const preview = page.locator('.db-quote-preview');
	const warning = page.locator('.db-quote-warning');
	const color = page.locator('.dashboard-banner-color-input');
	await page.locator('.modal textarea').first().fill('预览文字');
	assert.equal(await preview.innerText(), '预览文字');
	await color.fill('#ffffff');
	await warning.waitFor();
	await root.evaluate(el => {
		document.body.className = 'theme-dark';
		el.style.setProperty('--db-bg-banner', '#181818');
		el.style.setProperty('--db-banner-text', '#eeeeee');
	});
	await warning.waitFor({ state: 'hidden' });
	await color.fill('#191919');
	await warning.waitFor();
	await page.locator('.dashboard-banner-color-reset').tap();
	assert.ok(await warning.isHidden());
	assert.equal(await preview.evaluate(el => getComputedStyle(el).color), 'rgb(238, 238, 238)');
	await page.locator('.modal .mod-cta').tap();
	await page.locator('.modal-container').waitFor({ state: 'detached' });
	assert.ok(!await page.evaluate(() => dashboard.view.sync.getData().banner.quoteColor));
	console.log('PASS 320px touch edges, compact Todo spacing, accent foreground, quote preview, theme switch and reset');
}

async function checkOtherWindow(page) {
	await page.setViewportSize({ width: 1400, height: 980 });
	const popupPromise = page.waitForEvent('popup');
	await page.evaluate(() => { window.popout = window.open('about:blank', '_blank', 'width=520,height=750'); });
	const popup = await popupPromise;
	const errors = [];
	popup.on('pageerror', error => errors.push(error.message));
	popup.setDefaultTimeout(5000);
	try {
		await page.evaluate(async () => {
			const { app, plugin } = dashboard;
			const win = window.popout;
			window.core.installDom(win);
			const doc = window.activeDocument = win.document;
			for (const style of document.querySelectorAll('head style')) doc.head.append(style.cloneNode(true));
			doc.body.className = 'theme-light';
			window.secondary = new window.core.DashboardView({ app, doc }, plugin);
			await window.secondary.onOpen();
			doc.querySelector('.reman-workspace-root').style.setProperty('--db-accent', '#177ead');
		});
		const picker = '.dashboard-task-reminder-popup';
		const bell = '[data-card-id=todo-1] .dashboard-task-reminder-btn';
		await page.locator(bell).first().click();
		await popup.locator(bell).first().click();
		assert.equal(await popup.locator(picker).evaluate(el => getComputedStyle(el).getPropertyValue('--db-accent').trim()), '#177ead');
		await popup.keyboard.press('Escape');
		assert.equal(await popup.locator(picker).count(), 0);
		assert.equal(await page.locator(picker).count(), 1);
		await page.keyboard.press('Escape');
		await page.evaluate(async () => {
			const { view } = dashboard;
			await view.sync.editTaskReminder('todo-1', 0, '2020-01-01 09:00');
			await window.secondary.sync.refresh();
			view.reminderController.check(); // 后台窗口的计时器先到期。
		});
		const notice = popup.locator('.dashboard-reminder-message');
		await notice.waitFor();
		assert.equal(await page.locator('.dashboard-reminder-message').count(), 0);
		assert.equal(await notice.evaluate(el => getComputedStyle(el).getPropertyValue('--db-accent').trim()), '#177ead');
		await page.evaluate(() => {
			void window.core.showConfirmDialog(dashboard.app, {
				source: window.popout.document.querySelector('.dashboard-modal'), title: '确认', message: '检查关闭',
			}).then(ok => { window.nested = ok; });
		});
		assert.equal(await popup.locator('.modal-container').count(), 2);
		await popup.keyboard.press('Escape');
		assert.equal(await page.evaluate(() => window.nested), false);
		assert.ok(await notice.isVisible());
		await page.evaluate(async () => {
			await window.secondary.onClose();
			delete window.activeDocument;
		});
		assert.equal(await popup.locator('.modal-container, .dashboard-task-reminder-popup').count(), 0);
		await popup.close();
		await page.evaluate(() => dashboard.view.reminderController.check());
		assert.equal(await page.locator('.dashboard-reminder-message').count(), 0);
		await page.locator(bell).first().click();
		await page.locator(picker).waitFor();
		await page.keyboard.press('Escape');
		assert.equal(await page.locator(picker).count(), 0);
		assert.deepEqual(errors, []);
		console.log('PASS separate Chrome window: reminder ownership, independent date pickers, nested dialog dismissal and cleanup');
	} finally {
		if (!popup.isClosed()) await popup.close();
	}
}

export async function checkCardInteractions(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1400, height: 980 }, hasTouch: true });
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		await checkDrops(page);
		await checkThemeAndTouch(page);
		await checkOtherWindow(page);
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
	} finally {
		await page.close();
	}
}
