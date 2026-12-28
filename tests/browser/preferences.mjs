import assert from 'node:assert/strict';

export async function checkPreferences(main) {
	const page = await main.context().browser().newPage({
		viewport: { width: 1280, height: 920 }, hasTouch: true, reducedMotion: 'reduce',
	});
	const errors = [];
	page.on('pageerror', err => errors.push(err.message));
	page.setDefaultTimeout(4000);
	try {
		await page.goto(main.url());
		const tracker = page.locator('[data-card-id=tracker-1]');
		await tracker.locator('canvas').waitFor();
		assert.deepEqual(await tracker.locator('.dashboard-tracker-stat-label').allTextContents(), ['当前', '均值', '趋势']);
		await tracker.locator('.dashboard-card-title').hover();
		assert.match(await tracker.locator('.dashboard-card-title').getAttribute('aria-label'), /fitness/);
		assert.equal(await tracker.locator('[title]').count(), 0);
		const showChart = async (size, style) => page.evaluate(async ({ size, style }) => {
			const { app, view } = dashboard;
			const rows = app.files.filter(f => f.frontmatter.fitness !== undefined);
			rows[0].frontmatter.fitness = -2;
			rows[1].frontmatter.fitness = 0;
			delete rows[2].frontmatter.fitness;
			const card = view.sync.getData().columns.flatMap(c => c.cards).find(c => c.id === 'tracker-1');
			Object.assign(card, { size, trackerConfig: { key: 'fitness', days: 30, style } });
			await view.refresh();
		}, { size, style });
		await page.evaluate(() => {
			document.body.className = 'theme-dark';
			document.body.style.cssText = '--interactive-accent:#f0a244;--text-muted:#bbb;--text-normal:#eee;--background-primary:#202020;--background-secondary:#292929';
		});
		await showChart('L', 'bar');
		const dataset = await tracker.locator('canvas').evaluate(canvas => {
			const chart = window.core.Chart.getChart(canvas);
			return { colors: chart.data.datasets[0].backgroundColor.slice(-3), animation: chart.options.animation };
		});
		assert.equal(dataset.animation, false);
		assert.equal(dataset.colors[0], 'transparent');
		assert.match(dataset.colors[2], /^#[a-f0-9]{8}$/i);
		assert.notEqual(dataset.colors[1], dataset.colors[2]);
		assert.equal(dataset.colors[1].slice(0, 7), dataset.colors[2].slice(0, 7));
		const stats = tracker.locator('.dashboard-tracker-stat-value');
		assert.equal(await stats.nth(2).innerText(), '—');
		assert.equal(await stats.nth(3).innerText(), '2 天');
		await showChart('L', 'heatmap');
		assert.equal(await tracker.locator('.dashboard-tracker-heatmap-labels').textContent(), '一三五日');
		assert.equal(await tracker.locator('.dashboard-tracker-heatmap-cell[tabindex="0"]').count(), 1);
		await showChart('S', 'line');
		assert.equal(await tracker.locator('.dashboard-tracker-compact').textContent(), '-2↓');
		assert.equal(await page.evaluate(() => Object.keys(window.core.Chart.instances).length), 0);

		await page.evaluate(() => {
			new window.core.TrackerConfigModal(dashboard.app, (title, config) => { window.trackChoice = { title, config }; }).open();
		});
		const modal = page.locator('.modal--dashboard');
		assert.equal(await modal.locator('.modal-title').textContent(), '添加追踪器');
		await modal.locator('.mod-cta').click();
		assert.ok(await modal.locator('input[aria-invalid=true]').isVisible());
		await modal.locator('input').fill('fitness');
		await modal.getByText('柱状', { exact: true }).press('Enter');
		await page.setViewportSize({ width: 320, height: 640 });
		await modal.getByText('90 天', { exact: true }).tap();
		assert.deepEqual(await modal.locator('.chart-config-type-btn[aria-pressed=true]').allTextContents(), ['柱状', '90 天']);
		assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
		const options = modal.locator('.chart-config-type-row').last();
		assert.equal(await options.evaluate(row => new Set([...row.children].map(b => b.offsetTop)).size), 2);
		await modal.screenshot({ path: '.test-output/tracker-settings-mobile.png' });
		await modal.locator('.mod-cta').click();
		assert.deepEqual(await page.evaluate(() => window.trackChoice.config), { key: 'fitness', style: 'bar', days: 90 });

		await page.evaluate(() => {
			document.body.className = 'theme-light';
			document.body.style.cssText = '';
			const { app, plugin, view } = dashboard;
			app.workspace.getLeavesOfType = type => type === view.getViewType() ? [{ view }] : [];
			window.changes = [];
			plugin.saveData = async () => window.changes.push('save');
			plugin.refreshAllDashboards = (scope = 'all') => window.changes.push(scope);
			const tab = new window.core.DashboardSettingTab(app, plugin);
			tab.containerEl = document.body.createDiv();
			tab.containerEl.style.cssText = 'position:fixed;inset:0;z-index:100;overflow:auto;background:var(--background-primary);padding:10px';
			tab.display();
		});
		const settings = page.locator('.reman-workspace-settings');
		const changes = () => page.evaluate(() => window.changes.splice(0));
		assert.deepEqual(await settings.locator('.setting-item-heading').allTextContents(), ['基础设置', '数据文件', '显示与行为']);
		assert.equal(await settings.locator('.dashboard-settings-footer').count(), 0);
		assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
		await settings.screenshot({ path: '.test-output/settings-mobile.png' });
		const title = settings.getByLabel('工作台名称', { exact: true });
		await title.pressSequentially('Desk');
		assert.deepEqual(await changes(), []);
		await title.press('Enter');
		await title.blur();
		assert.deepEqual(await changes(), ['save', 'all']);
		await page.evaluate(() => {
			const save = dashboard.plugin.saveData;
			dashboard.plugin.saveData = async () => { dashboard.plugin.saveData = save; throw new Error('mock'); };
		});
		await title.fill('Retry');
		await title.press('Enter');
		assert.equal(await title.inputValue(), 'Retry');
		assert.equal(await title.getAttribute('aria-invalid'), 'true');
		assert.equal(await page.evaluate(() => dashboard.plugin.settings.dashboardTitle), 'Desk');
		await title.press('Enter');
		assert.equal(await title.getAttribute('aria-invalid'), null);
		assert.deepEqual(await changes(), ['save', 'all']);
		await title.fill('cancel');
		await title.press('Escape');
		assert.equal(await title.inputValue(), 'Retry');
		const path = settings.getByLabel('主页文件', { exact: true });
		await path.fill('../escape');
		await path.press('Enter');
		assert.equal(await path.getAttribute('aria-invalid'), 'true');
		await path.fill('calendar');
		await path.press('Enter');
		assert.deepEqual(await changes(), []);
		await path.press('Escape');
		assert.equal(await path.inputValue(), 'Home');
		await path.fill('Library/quotes');
		await path.press('Enter');
		assert.equal(await path.getAttribute('aria-invalid'), 'true');
		assert.match(await settings.locator('[role=alert]').innerText(), /无法识别主页/);
		assert.equal(await page.evaluate(() => dashboard.plugin.settings.dashboardFile), 'Home');
		assert.deepEqual(await changes(), []);
		await path.press('Escape');
		await settings.getByLabel('选择主页文件').tap();
		const search = modal.locator('.dashboard-docsearch-input');
		await search.fill('Learning');
		assert.deepEqual(await modal.locator('.dashboard-docsearch-path').allTextContents(), ['Learning/中文.md']);
		await search.press('Enter');
		assert.equal(await path.inputValue(), 'Learning/中文.md');
		assert.deepEqual(await changes(), ['save']);
		const calendar = settings.getByLabel('日程文件', { exact: true });
		await calendar.fill('Home');
		await calendar.press('Enter');
		assert.match(await settings.locator('[role=alert]').innerText(), /仍是已打开/);
		await calendar.fill('Plans\\日程');
		await calendar.press('Enter');
		assert.equal(await calendar.inputValue(), 'Plans/日程.md');
		assert.deepEqual(await changes(), ['save', 'week']);
		await settings.locator('input[type=range]').press('ArrowRight');
		assert.equal(await settings.locator('.db-setting-count').textContent(), '6');
		assert.deepEqual(await changes(), ['save', 'recent']);
		await page.evaluate(() => {
			dashboard.plugin.saveData = () => new Promise(resolve => { window.finishLanguage = resolve; });
		});
		await settings.locator('select').selectOption('en');
		await title.fill('Uncommitted');
		await page.evaluate(() => window.finishLanguage());
		assert.equal(await settings.locator('.setting-item-heading').first().textContent(), 'General');
		const translated = settings.getByLabel('Dashboard title', { exact: true });
		assert.equal(await translated.inputValue(), 'Uncommitted');
		assert.ok(await translated.evaluate(el => el === document.activeElement));
		await translated.press('Escape');
		assert.equal(await translated.inputValue(), 'Retry');
		await page.evaluate(() => {
			dashboard.plugin.saveData = async () => { throw new Error('mock'); };
		});
		await settings.locator('input[type=range]').press('ArrowRight');
		assert.equal(await settings.locator('.db-setting-count').textContent(), '6');
		assert.match(await page.evaluate(() => window.core.Notice.messages.at(-1)), /Could not save settings/);
		await page.evaluate(() => dashboard.view.onClose());
		assert.deepEqual(errors, []);
		console.log('PASS settings commit and path safety, locale switch, chart choices, zero baseline, negative bars, streaks and cleanup');
	} finally {
		await page.close();
	}
}
