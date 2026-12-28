import assert from 'node:assert/strict';

export async function checkLibraryRefresh(main) {
	const page = await main.context().browser().newPage({ viewport: { width: 1440, height: 980 }, hasTouch: true });
	page.setDefaultTimeout(5000);
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	try {
		await page.clock.install({ time: new Date(2026, 11, 21, 12) });
		await page.goto(main.url());
		await page.waitForSelector('[data-card-id=tracker-1] canvas');
		const root = page.locator('[data-column=Database]');
		const first = root.locator('[aria-label="Learning/中文.md"]');
		const second = root.locator('[aria-label="Plan/中文.md"]');
		await page.evaluate(() => {
			const { app } = dashboard;
			const scan = app.vault.getMarkdownFiles;
			const read = app.vault.cachedRead;
			window.stats = { scans: 0, previews: [] };
			app.vault.getMarkdownFiles = () => { window.stats.scans++; return scan(); };
			app.vault.cachedRead = file => { window.stats.previews.push(file.path); return read(file); };
		});
		const change = async i => {
			await page.evaluate(async i => {
				const { app } = dashboard;
				await app.vault.modify(app.files[i], '---\n内容' + i);
				app.metadataCache.trigger('changed', app.files[i]);
			}, i);
			await page.clock.fastForward(350);
		};
		const row = await first.elementHandle();
		await first.focus();
		for (const i of [5, 6, 7]) await change(i);
		assert.equal(await page.evaluate(() => window.stats.scans), 0);
		assert.ok(await row.evaluate(el => el.isConnected && el === document.activeElement));
		assert.equal(await root.locator('.db-library-folder').count(), 0);
		await page.evaluate(() => {
			const { app } = dashboard;
			app.files[2].frontmatter = { ...app.files[1].frontmatter };
			app.metadataCache.trigger('changed', app.files[2]);
		});
		await page.clock.fastForward(350);
		assert.ok(await row.evaluate(el => el.isConnected && el === document.activeElement));
		await page.evaluate(() => {
			for (const note of dashboard.app.files.slice(1, 3)) {
				note.frontmatter.position = { end: { line: 0 } };
				dashboard.app.metadataCache.trigger('changed', note);
			}
		});
		await page.clock.fastForward(350);
		for (const mode of ['表格', '网格', '列表', '看板']) {
			if (mode !== '表格') {
				await root.locator('.dashboard-library-view-btn').click();
				await page.getByRole('menuitemradio', { name: mode, exact: true }).click();
				await page.evaluate(() => dashboard.view.sync.writeQueue);
				await page.clock.fastForward(350);
			}
			assert.equal(await first.locator('.db-library-folder').textContent(), 'Learning');
			assert.equal(await second.locator('.db-library-folder').textContent(), 'Plan');
			assert.equal(await first.getAttribute('title'), null);
			const link = await first.elementHandle();
			await first.focus();
			await page.evaluate(() => { window.stats.previews = []; });
			await change(2);
			assert.ok(await link.evaluate(el => el.isConnected && el === document.activeElement), mode);
			if (mode === '网格') {
				assert.deepEqual(await page.evaluate(() => window.stats.previews), ['Plan/中文.md']);
				assert.match(await second.innerText(), /内容2/);
			}
			await second.press('Enter');
			assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Plan/中文.md');
		}
		await page.setViewportSize({ width: 390, height: 840 });
		await page.evaluate(() => {
			document.body.className = 'theme-dark';
			const { app } = dashboard;
			app.files[2].path = 'Other/中文.md';
			app.vault.trigger('rename', app.files[2], 'Plan/中文.md');
		});
		await page.clock.fastForward(350);
		assert.equal(await second.count(), 0);
		const moved = root.locator('[aria-label="Other/中文.md"]');
		assert.equal(await moved.locator('.db-library-folder').textContent(), 'Other');
		await moved.tap();
		assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Other/中文.md');
		await page.evaluate(() => {
			const { app } = dashboard;
			app.vault.trigger('delete', app.files.splice(2, 1)[0]);
		});
		await page.clock.fastForward(350);
		assert.equal(await moved.count(), 0);
		assert.equal(await first.locator('.db-library-folder').count(), 0);
		assert.equal(await page.evaluate(() => window.stats.scans), 0);
		await page.evaluate(() => {
			const { app } = dashboard;
			app.files[1].path = 'Moved/中文.md';
			app.vault.trigger('rename', new window.core.TFolder('Moved'), 'Learning');
		});
		await page.clock.fastForward(350);
		assert.equal(await first.count(), 0);
		assert.equal(await root.locator('[aria-label="Moved/中文.md"]').count(), 1);
		assert.equal(await page.evaluate(() => window.stats.scans), 1);
		// 同名项分列在两页。切换布局和翻页均使用整组匹配结果的目录提示。
		await page.evaluate(() => {
			const { app } = dashboard;
			for (let i = 0; i < 25; i++) {
				const path = i === 0 ? 'A/Common/中文.md' : i === 24 ? 'B/Common/中文.md' : 'F/' + i + '.md';
				const file = new window.core.TFile(path, '', { tags: ['Course'], completed: i, total: 25 });
				file.stat.mtime = i === 24 ? 0 : Date.now() + (25 - i) * 1000;
				app.files.push(file);
				app.vault.trigger('create', file);
			}
		});
		await page.clock.fastForward(350);
		for (const mode of ['表格', '网格', '列表', '看板']) {
			await root.locator('.dashboard-library-view-btn').tap();
			await page.getByRole('menuitemradio', { name: mode, exact: true }).tap();
			await page.evaluate(() => dashboard.view.sync.writeQueue);
			await page.clock.fastForward(350);
			assert.equal(await root.locator('[aria-label="A/Common/中文.md"] .db-library-folder').textContent(), 'A/Common');
			await root.locator('.dashboard-library-pagination-page').filter({ hasText: /^2$/ }).tap();
			assert.equal(await root.locator('[aria-label="B/Common/中文.md"] .db-library-folder').textContent(), 'B/Common');
		}
		assert.equal(await page.evaluate(() => window.stats.scans), 1);
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS database path updates, zero rescans, duplicate labels, four layouts, focus, previews and folder invalidation');
	} finally {
		await page.close();
	}
}
