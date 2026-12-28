import { checkCardInteractions } from './card-interactions.mjs';
import { checkFileLifecycle } from './file-lifecycle.mjs';
import { checkContentIntegrity } from './content-integrity.mjs';
import { checkMarkdownSafety } from './markdown-safety.mjs';
import { checkEditProtection } from './edit-protection.mjs';
import { checkTouchAndMotion } from './touch-motion.mjs';
import { checkActionMenus } from './action-menus.mjs';
import { checkLiveRefresh } from './live-refresh.mjs';
import { checkIsolation } from './isolation.mjs';
import { checkRefresh } from './refresh.mjs';
import { checkLibraryRefresh } from './library-refresh.mjs';
import { checkReliability } from './reliability.mjs';
import { checkSubmission } from './submission.mjs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { checkPopupLayout } from './popups.mjs';
import { checkPaneLayout } from './panes.mjs';
import { checkEditing, checkFailedCellSave } from './editing.mjs';
import { checkCalendar } from './calendar.mjs';
import { checkPreferences } from './preferences.mjs';
import { checkInteraction } from './interaction.mjs';
import { checkHierarchy, checkScrollbarHover } from './hierarchy.mjs';
import { checkAccessibility } from './accessibility.mjs';
import { checkFeedback, checkTodoCheckboxes, checkTodoRows } from './feedback.mjs';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';

await mkdir('.test-output', { recursive: true });
const result = await build({ entryPoints: ['tests/support/browser-entry.js'], bundle: true, platform: 'browser', external: ['node:*'], format: 'iife', write: false, alias: { obsidian: './tests/support/obsidian-stub.js' } });
const script = result.outputFiles[0].text;
const styles = await readFile('styles.css', 'utf8');
assert.doesNotMatch(styles, /transition:\s*all\b/);
for (const [name, size] of [['control', 2], ['card', 3], ['panel', 4]]) {
	assert.ok(styles.includes(`--rm-radius-${name}: ${size}px`));
	assert.ok(styles.includes(`--db-radius-${name}: var(--rm-radius-${name})`));
}
assert.match(styles, /dashboard-card-reorder-handle:focus-visible/);
let fixture = await readFile('tests/fixtures/dashboard.md', 'utf8');
fixture = fixture.replace('  images: ["https://example.com/banner.png", "Assets/banner.png"]', '  images: []');
fixture = fixture.replace('  - name: Legacy', '  - name: Empty\n    color: "#6366f1"\n    type: projects\n  - name: Legacy');
fixture = fixture.replace(/\r?\n## Legacy\r?\n/, '\n## Empty\n\n## Legacy\n');
fixture = fixture.replace(/\r?\n## Todo\r?\n/, `
### Second memo
id: memo-2
Second memo line 1
Second memo line 2
Second memo line 3
Second memo line 4
Second memo line 5
Second memo line 6

### Third memo
id: memo-3
1.课题组打卡 2.交行
3.必应 4.WB

### Fourth memo
id: memo-4
Fourth memo

### Fifth memo
id: memo-5
Fifth memo

## Todo
`);
fixture += '\n### Fitness tracker\nid: tracker-1\ntype: tracker\ntrack: fitness\ndays: 7\n';
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
:root { --font-interface: system-ui; --font-text: system-ui; --background-primary: #fff; --background-secondary: #f4f4f4; --background-modifier-hover: #e7e7ee; --background-modifier-border: #ddd; --text-normal: #252525; --text-muted: #666; --text-faint: #999; --text-accent: #514acb; --text-on-accent: #fff; --text-error: #c9363e; --interactive-accent: #6366f1; }
body { margin:0; font:14px system-ui; } * { box-sizing:border-box; } button,input,textarea,select { font:inherit; } [hidden] { display:none!important; }
.modal-container {position:fixed;inset:0;z-index:500;display:flex;align-items:center;justify-content:center;}
.modal-bg {position:absolute;inset:0;background:rgb(0 0 0 / 30%);}
/* The simulated host exposes icon names without the Obsidian SVG renderer. */
.rm-icon[data-icon="chevron-left"]::before {content:"‹";font-size:1.25em;}
.rm-icon[data-icon="chevron-right"]::before {content:"›";font-size:1.25em;}
:is(.rm-icon,.db-cal-add-hint)[data-icon="plus"]::before {content:"+";font-size:1.25em;}
.rm-icon[data-icon="calendar-days"]::before {content:"▦";font-size:1.25em;}
[data-icon="lucide-flag"]::before {content:"⚑";}
[data-icon="lucide-star"]::before {content:"☆";}
[data-icon="lucide-clock"]::before {content:"◷";}
[data-icon="lucide-calendar-days"]::before {content:"▦";}
.db-cal-chevron::before {content:"⌄";}
.db-cal-grip::before {content:"⠿";}
.modal {position:relative;display:flex;flex-direction:column;width:580px;max-width:95vw;max-height:90vh;color:var(--text-normal);background:var(--background-primary);border:1px solid #aaa;padding:24px;border-radius:12px;}
.modal-close-button {position:absolute;right:10px;top:10px;cursor:pointer;color:var(--text-muted);}
.modal-header {padding-right:20px;} .modal-title {font-size:19px;font-weight:600;}
.theme-dark .modal-title {font-size:17px;} .theme-dark .modal {padding:20px;}
.modal-content {margin-top:24px;overflow:auto;} .setting-item {display:flex;justify-content:space-between;gap:10px;padding:6px;} .setting-item button {margin-left:6px;} .setting-item-control {display:flex;align-items:center;} .setting-item-heading {font-weight:600;margin-top:6px;} .setting-item-description {color:var(--text-muted);font-size:.9em;} .dashboard-usage-help::before {content:'ⓘ';} [data-icon=folder-open]::before {content:'▤';}
body { --input-placeholder-color: var(--text-faint); }
input[type=color] { appearance: none; width: 26px; height: 22px; background: transparent; border: none; padding: 0; }
input[type=color]::-webkit-color-swatch-wrapper { padding: 2px; }
input[type=color]::-webkit-color-swatch { width: 22px; height: 22px; align-self: center; border: none; border-radius: 50%; box-shadow: inset 0 0 0 1px #888; }
input[type=color]:focus::-webkit-color-swatch, input[type=color]::-webkit-color-swatch:hover { box-shadow: inset 0 0 0 1px #888, 0 0 0 1px #555; }
</style><style>${styles}</style></head><body class="theme-light"><script>${script}</script><script>startDashboard(${JSON.stringify(fixture)}).catch(error => { throw error; });</script></body></html>`;
const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const executablePath = process.env.CHROME_PATH ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const errors = [];
let browser;
try {
	browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
	const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, hasTouch: true });
	page.on('pageerror', error => errors.push(error.message));
	page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
	await page.goto(`http://127.0.0.1:${server.address().port}`);
	await page.waitForSelector('[data-card-id=tracker-1] canvas');
	await checkCardInteractions(page);
	await checkFileLifecycle(page);
	await checkContentIntegrity(page);
	await checkIsolation(page);
	await checkTouchAndMotion(page);
	await checkActionMenus(page);
	await checkEditProtection(page);
	await checkMarkdownSafety(page);
	await checkLiveRefresh(page);
	await checkLibraryRefresh(page);
	await checkRefresh(page);
	await checkSubmission(page);
	await checkReliability(page);
	await checkPreferences(page);
	await checkInteraction(page);
	await checkHierarchy(page);
	await checkScrollbarHover(page.url(), chromium, executablePath);
	await checkAccessibility(page);
	await checkEditing(page);
	await checkFeedback(page);
	await checkPopupLayout(page);
	await checkPaneLayout(page);
	await checkCalendar(page);
	// Simulate the host's type-specific/focused input rules, absent from the test double.
	await page.addStyleTag({ content: '.modal input[type="text"] { background: #ff00ff !important; } .modal input[type="text"]:focus { background: #00ffff !important; }' });
	const fieldAudit = await page.evaluate(() => {
		const root = document.querySelector('.reman-workspace-root'), originalTheme = root.dataset.theme;
		const originalBodyClass = document.body.className, originalStyle = document.body.getAttribute('style');
		const modes = ['light', 'dark'];
		let checked = 0;
		const errors = [];
		for (const mode of modes) {
			const theme = 'default';
			document.body.className = `theme-${mode}`; root.dataset.theme = theme;
			document.body.style.setProperty('--background-primary', mode === 'dark' ? '#202020' : '#ffffff');
			document.body.style.setProperty('--background-secondary', mode === 'dark' ? '#292929' : '#f4f4f4');
			document.body.style.setProperty('--text-normal', mode === 'dark' ? '#eeeeee' : '#252525');
			const banner = new window.core.BannerEditModal(dashboard.app, dashboard.view.sync.getData().banner, () => {}); banner.open();
			const native = new window.core.Modal(dashboard.app);
			native.titleEl.setText('编辑横幅');
			native.open();
			for (const selector of ['.modal', '.modal-bg', '.modal-header', '.modal-title', '.modal-close-button', '.modal-content']) {
				const style = modal => getComputedStyle(modal.containerEl.querySelector(selector));
				const actual = style(banner), expected = style(native);
				for (const property of ['font', 'color', 'backgroundColor', 'border', 'borderRadius', 'boxShadow', 'margin', 'padding', 'overflow', 'maxHeight', 'width']) {
					if (actual[property] !== expected[property]) errors.push([mode, selector, property, actual[property], expected[property]]);
				}
			}
			native.close();
			const fields = [...banner.contentEl.querySelectorAll('input[type=text], textarea')];
			const background = getComputedStyle(fields[0]).backgroundColor;
			for (const field of fields) {
				if (getComputedStyle(field).borderRadius !== '2px') errors.push(`${mode}/${theme}: field radius mismatch`);
				const usesHostPlaceholder = getComputedStyle(field, '::placeholder').color === 'rgb(153, 153, 153)';
				if (usesHostPlaceholder !== (mode === 'light')) errors.push(`${mode}/${theme}: placeholder color mismatch`);
				field.value = 'Typed value'; field.focus();
				if (getComputedStyle(field).backgroundColor !== background) errors.push(`${mode}/${theme}: focused background mismatch`);
				field.blur();
				if (getComputedStyle(field).backgroundColor !== background) errors.push(`${mode}/${theme}: background mismatch`);
			}
			for (const wrapper of banner.contentEl.querySelectorAll('.dashboard-modal-field')) {
				const label = wrapper.querySelector(':scope > label'), control = wrapper.querySelector(':scope > input, :scope > textarea');
				if (!label?.htmlFor || label.htmlFor !== control?.id) errors.push(`${mode}/${theme}: label association missing`);
			}
			if ([...banner.contentEl.querySelectorAll('input[type=text], textarea')].some(field => !field.placeholder)) errors.push(`${mode}/${theme}: placeholder missing`);
			if (background === 'rgb(255, 0, 255)' || background === 'rgb(0, 255, 255)') errors.push(`${mode}/${theme}: host background leaked`);
			for (const field of banner.contentEl.querySelectorAll('textarea')) {
				field.style.height = '1px';
				const style = getComputedStyle(field);
				const expected = parseFloat(style.lineHeight) + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
				if (Math.abs(field.getBoundingClientRect().height - expected) > 1) errors.push(`${mode}/${theme}: minimum height is not one line`);
			}
			banner.close();
			const settings = new window.core.TodoSourceConfigModal(dashboard.app, undefined, () => {}); settings.open();
			for (const field of settings.contentEl.querySelectorAll('input[type=text]')) {
				field.focus(); if (getComputedStyle(field).backgroundColor !== background) errors.push(`${mode}/${theme}: Setting text background mismatch`);
			}
			settings.close();
			const library = new window.core.LibraryConfigModal(dashboard.app, { filters: [], viewMode: 'grid', sortBy: 'name', sortDesc: false }, () => {}); library.open();
			for (const field of library.contentEl.querySelectorAll('select')) if (getComputedStyle(field).backgroundColor !== background) errors.push(`${mode}/${theme}: select background mismatch`);
			library.close(); checked++;
		}
		root.dataset.theme = originalTheme; document.body.className = originalBodyClass;
		if (originalStyle === null) document.body.removeAttribute('style'); else document.body.setAttribute('style', originalStyle);
		return { checked, errors };
	});
	assert.equal(fieldAudit.checked, 2); assert.deepEqual(fieldAudit.errors, []);
	const foregroundAudit = await page.evaluate(() => {
		const originalBodyClass = document.body.className;
		const dashboardRoot = document.querySelector('.reman-workspace-root');
		const originalRootStyle = dashboardRoot.getAttribute('style');
		const selectors = [
			'.dashboard-banner-author',
			'.dashboard-banner-edit-btn',
			'.dashboard-qa-icon',
			'.dashboard-card-body',
			'.dashboard-sidebar-week-cell:not(.dashboard-sidebar-week-cell--today) .dashboard-sidebar-week-date',
		];
		const palettes = {
			light: { primary: '#ffffff', secondary: '#f4f4f4', hover: '#e7e7ee', border: '#dddddd', normal: '#252525', muted: '#666666', faint: '#999999', accent: '#6366f1', textAccent: '#514acb' },
			dark: { primary: '#202020', secondary: '#292929', hover: '#343434', border: '#474747', normal: '#eeeeee', muted: '#aaaaaa', faint: '#777777', accent: '#8b83ff', textAccent: '#a9a4ff' },
		};
		const result = {};
		for (const [mode, palette] of Object.entries(palettes)) {
			document.body.className = `theme-${mode}`;
			for (const [name, value] of Object.entries({
				'--background-primary': palette.primary,
				'--background-secondary': palette.secondary,
				'--background-modifier-hover': palette.hover,
				'--background-modifier-border': palette.border,
				'--text-normal': palette.normal,
				'--text-muted': palette.muted,
				'--text-faint': palette.faint,
				'--text-accent': palette.textAccent,
				'--interactive-accent': palette.accent,
				'--db-text': palette.normal,
				'--db-text-muted': palette.muted,
				'--db-text-faint': palette.faint,
				'--db-banner-text': palette.normal,
				'--db-banner-text-muted': palette.muted,
				'--db-accent': palette.accent,
			})) dashboardRoot.style.setProperty(name, value);
			result[mode] = selectors.map(selector => getComputedStyle(document.querySelector(selector)).color);
		}
		document.body.className = originalBodyClass;
		if (originalRootStyle === null) dashboardRoot.removeAttribute('style'); else dashboardRoot.setAttribute('style', originalRootStyle);
		return result;
	});
	const foregroundLabels = ['banner author', 'banner edit', 'quick icon', 'card text', 'week text'];
	for (let index = 0; index < foregroundAudit.light.length; index++) {
		assert.notDeepEqual(foregroundAudit.light[index], foregroundAudit.dark[index], foregroundLabels[index]);
	}
	assert.equal(foregroundAudit.light[4], 'rgb(37, 37, 37)');
	assert.equal(foregroundAudit.dark[4], 'rgb(238, 238, 238)');
	const pinButton = page.locator('.dashboard-sidebar .dashboard-qa-pin-btn');
	await pinButton.click();
	assert.deepEqual(await page.locator('.dashboard-sidebar').evaluate(sidebar => ({
		expanded: sidebar.classList.contains('dashboard-sidebar--expanded'),
		pinned: sidebar.classList.contains('dashboard-sidebar--pinned'),
		pinVisible: getComputedStyle(sidebar.querySelector('.dashboard-qa-pin-btn')).opacity !== '0',
	})), { expanded: true, pinned: false, pinVisible: true });
	await page.locator('.dashboard-kanban').click({ position: { x: 600, y: 10 } });
	assert.ok(await page.locator('.dashboard-sidebar').evaluate(sidebar => sidebar.classList.contains('dashboard-sidebar--collapsed')));
	await page.locator('.dashboard-sidebar').dispatchEvent('mousedown');
	assert.ok(await pinButton.evaluate(button => button.getBoundingClientRect().width > 0 && getComputedStyle(button).opacity !== '0'));
	await pinButton.click();
	assert.ok(await page.locator('.dashboard-sidebar').evaluate(sidebar => sidebar.classList.contains('dashboard-sidebar--pinned')));
	assert.deepEqual(await page.evaluate(() => {
		const root = document.querySelector('.reman-workspace-root');
		const rootStyle = getComputedStyle(root);
		const sectionStyle = getComputedStyle(document.querySelector('.dashboard-section-row'));
		const cardStyle = getComputedStyle(document.querySelector('.dashboard-card'));
		return {
			theme: root.dataset.theme,
			radii: ['--db-radius-sm', '--db-radius-md', '--db-radius-lg'].map(name => rootStyle.getPropertyValue(name).trim()),
			section: { border: sectionStyle.borderTopWidth, background: sectionStyle.backgroundColor },
			card: {
				border: cardStyle.borderTopWidth,
				solid: cardStyle.backgroundColor !== 'rgba(0, 0, 0, 0)',
				shadowed: cardStyle.boxShadow !== 'none',
			},
		};
	}), {
		theme: 'default',
		radii: ['2px', '3px', '4px'],
		section: { border: '0px', background: 'rgba(0, 0, 0, 0)' },
		card: { border: '1px', solid: true, shadowed: true },
	});
	assert.equal(await page.locator('[data-card-type=weather]').count(), 0);
	assert.ok(await page.locator('[data-card-id=tracker-1] canvas').evaluate(canvas => canvas.width > 0 && canvas.height > 0));
	await page.locator('.dashboard-file-search input').fill('中文');
	assert.equal(await page.locator('.dashboard-file-search-result').count(), 2);
	await page.locator('.dashboard-file-search input').press('ArrowDown');
	await page.locator('.dashboard-file-search input').press('Enter');
	assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Plan/中文.md');
	assert.ok(await page.locator('.dashboard-quick-actions').evaluate(el => el.getBoundingClientRect().height < 250));
	const emptyMetrics = await page.evaluate(() => ({
		empty: { className: document.querySelector('[data-column="Empty"]').className, height: document.querySelector('[data-column="Empty"]').getBoundingClientRect().height },
		memo: document.querySelector('[data-column="Memo"]').getBoundingClientRect().height,
	}));
	assert.ok(emptyMetrics.empty.className.includes('dashboard-section-row--empty') && emptyMetrics.empty.height < 100);
	assert.equal(emptyMetrics.memo, 169);
	assert.equal(await page.locator('[data-column="Memo"] .dashboard-card-reorder-handle').count(), 5);
	assert.equal(await page.locator('[data-column="Todo"] .dashboard-card-reorder-handle').count(), 0);
	assert.deepEqual(await page.locator('[data-column="Memo"] .dashboard-card-reorder-handle').evaluateAll(handles => handles.map(handle => ({
		icon: handle.dataset.icon,
		labelled: Boolean(handle.getAttribute('aria-label')),
		touchAction: getComputedStyle(handle).touchAction,
	}))), Array.from({ length: 5 }, () => ({ icon: 'grip-vertical', labelled: true, touchAction: 'none' })));
	const reorderHandle = page.locator('[data-column="Memo"] .dashboard-card-reorder-handle').first();
	assert.equal(await reorderHandle.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
	await page.keyboard.press('Tab');
	await reorderHandle.focus();
	assert.equal(await reorderHandle.getAttribute('title'), null);
	assert.deepEqual(await reorderHandle.evaluate(handle => {
		const style = getComputedStyle(handle);
		return { border: style.borderTopWidth, background: style.backgroundColor, shadow: style.boxShadow, outline: style.outlineStyle };
	}), { border: '0px', background: 'rgba(0, 0, 0, 0)', shadow: 'none', outline: 'solid' });
	assert.equal(await page.locator('[data-card-id="memo-2"] .dashboard-card-body').evaluate(el => getComputedStyle(el).overflowY), 'auto');
	const desktopMemoEditor = await page.locator('[data-card-id="memo-2"]').evaluate(card => {
		const body = card.querySelector('.dashboard-card-body');
		const view = card.querySelector('.dashboard-memo-view');
		const viewHeight = view.getBoundingClientRect().height;
		view.click();
		const textarea = card.querySelector('.dashboard-memo-textarea');
		const result = {
			body: body.getBoundingClientRect().height,
			view: viewHeight,
			textarea: textarea.getBoundingClientRect().height,
			maxHeight: getComputedStyle(textarea).maxHeight,
		};
		textarea.blur();
		return result;
	});
	assert.ok(Math.abs(desktopMemoEditor.view - desktopMemoEditor.body) < 1);
	assert.ok(Math.abs(desktopMemoEditor.textarea - desktopMemoEditor.body) < 1);
	assert.equal(desktopMemoEditor.maxHeight, '100%');

	// A horizontal scrollbar can leave just 52px for the two-line memo.
	const twoLinesFit = await page.locator('[data-card-id="memo-3"]').evaluate(card => {
		const body = card.querySelector('.dashboard-card-body');
		const view = card.querySelector('.dashboard-memo-view');
		const editor = card.querySelector('.dashboard-memo-textarea');
		const fits = el => el.clientHeight === 50 && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth;
		body.style.cssText = 'flex: 0 0 52px; width: 170px; font-size: 15.2px';
		const reading = fits(view);
		view.click();
		const editing = fits(editor);
		editor.blur();
		body.removeAttribute('style');
		return { reading, editing };
	});
	assert.deepEqual(twoLinesFit, { reading: true, editing: true });

	// Cancelled touch drags stop edge auto-scroll and clear every temporary state.
	const autoScrollResult = await page.evaluate(async () => {
		const container = document.querySelector('[data-column="Memo"] .dashboard-section-cards');
		const handle = document.querySelector('[data-card-id="memo-1"] .dashboard-card-reorder-handle');
		container.scrollLeft = 0;
		const handleRect = handle.getBoundingClientRect(), containerRect = container.getBoundingClientRect();
		const pointerId = 41;
		handle.dispatchEvent(new PointerEvent('pointerdown', { pointerId, pointerType: 'touch', clientX: handleRect.x + 4, clientY: handleRect.y + 4, bubbles: true }));
		handle.dispatchEvent(new PointerEvent('pointermove', { pointerId, pointerType: 'touch', clientX: containerRect.right - 2, clientY: containerRect.y + containerRect.height / 2, bubbles: true }));
		await new Promise(resolve => setTimeout(resolve, 100));
		const scrolled = container.scrollLeft;
		handle.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType: 'touch', bubbles: true }));
		const stoppedAt = container.scrollLeft;
		await new Promise(resolve => setTimeout(resolve, 80));
		const result = {
			scrolled,
			stopped: container.scrollLeft === stoppedAt,
			indicator: container.querySelector('.dashboard-card-drop-indicator') !== null,
			dragging: handle.closest('.dashboard-card').classList.contains('dashboard-card--dragging'),
		};
		container.scrollLeft = 0;
		return result;
	});
	assert.ok(autoScrollResult.scrolled > 0);
	assert.deepEqual({ ...autoScrollResult, scrolled: true }, { scrolled: true, stopped: true, indicator: false, dragging: false });

	// Moving outside the source Memo section never commits a cross-section reorder.
	const crossSectionResult = await page.evaluate(async () => {
		const handle = document.querySelector('[data-card-id="memo-1"] .dashboard-card-reorder-handle');
		const sourceRect = handle.getBoundingClientRect();
		const todoRect = document.querySelector('[data-column="Todo"] .dashboard-section-cards').getBoundingClientRect();
		const before = dashboard.app.modifyCount;
		const order = dashboard.view.sync.getData().columns[0].cards.map(card => card.id).join(',');
		const pointerId = 42;
		handle.dispatchEvent(new PointerEvent('pointerdown', { pointerId, pointerType: 'touch', clientX: sourceRect.x + 4, clientY: sourceRect.y + 4, bubbles: true }));
		handle.dispatchEvent(new PointerEvent('pointermove', { pointerId, pointerType: 'touch', clientX: todoRect.x + 10, clientY: todoRect.y + 10, bubbles: true }));
		handle.dispatchEvent(new PointerEvent('pointerup', { pointerId, pointerType: 'touch', clientX: todoRect.x + 10, clientY: todoRect.y + 10, bubbles: true }));
		await new Promise(resolve => setTimeout(resolve, 30));
		return {
			writes: dashboard.app.modifyCount - before,
			orderStable: dashboard.view.sync.getData().columns[0].cards.map(card => card.id).join(',') === order,
			indicator: Boolean(document.querySelector('.dashboard-card-drop-indicator')),
		};
	});
	assert.deepEqual(crossSectionResult, { writes: 0, orderStable: true, indicator: false });

	// A real mouse pointer reorders Memo cards and persists their Markdown order.
	const firstHandleBox = await page.locator('[data-card-id="memo-1"] .dashboard-card-reorder-handle').boundingBox();
	const secondCardBox = await page.locator('[data-card-id="memo-2"]').boundingBox();
	await page.mouse.move(firstHandleBox.x + firstHandleBox.width / 2, firstHandleBox.y + firstHandleBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(secondCardBox.x + secondCardBox.width - 8, secondCardBox.y + secondCardBox.height / 2, { steps: 4 });
	await page.mouse.up();
	await page.waitForFunction(() => dashboard.view.sync.getData().columns[0].cards.filter(card => card.type !== 'weather').slice(0, 2).map(card => card.id).join(',') === 'memo-2,memo-1');
	await page.evaluate(async () => { await dashboard.view.sync.writeQueue; });
	assert.ok(await page.evaluate(() => {
		const markdown = dashboard.app.files.find(file => file.path === 'Home.md').text;
		return markdown.indexOf('id: memo-2') < markdown.indexOf('id: memo-1');
	}));
	assert.deepEqual(await page.locator('[data-column="Tracking"] .dashboard-heatmap-item-stat-icon').evaluateAll(icons => icons.map(icon => icon.dataset.icon)), ['chart-no-axes-column-increasing', 'flame', 'circle-check']);

	// Drag past the Memo minimum and check the persisted width after a redraw.
	const memoCard = page.locator('.dashboard-card[data-card-id="memo-1"]');
	assert.equal((await memoCard.boundingBox()).width, 260);
	assert.equal(await memoCard.evaluate(el => getComputedStyle(el).minWidth), '160px');
	const edge = await memoCard.locator('.dashboard-card-resize-handle').boundingBox();
	await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
	await page.mouse.down();
	await page.mouse.move(edge.x - 130, edge.y + edge.height / 2, { steps: 4 });
	assert.equal((await memoCard.boundingBox()).width, 160);
	await page.mouse.up();
	await page.waitForFunction(() => dashboard.view.sync.getData().columns[0].cards.find(card => card.id === 'memo-1').width === 160);
	await page.evaluate(async () => { await dashboard.view.sync.writeQueue; });
	assert.match(await page.evaluate(() => dashboard.app.files.find(file => file.path === 'Home.md').text), /id: memo-1\s+width: 160\b/);
	await page.evaluate(() => dashboard.view.refresh());
	assert.equal((await memoCard.boundingBox()).width, 160);
	assert.ok(await memoCard.evaluate(card => {
		const header = card.querySelector('.dashboard-card-header');
		const title = header.querySelector('.dashboard-card-title');
		const original = title.textContent;
		title.textContent = '喝水提醒';
		const fits = header.scrollWidth <= header.clientWidth && title.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(title).lineHeight));
		title.textContent = original;
		return fits;
	}));
	assert.equal(await page.locator('.dashboard-card[data-card-id="todo-1"]').evaluate(el => getComputedStyle(el).minWidth), '200px');

	// Scoped card updates keep the root and unrelated sections mounted.
	await page.evaluate(() => {
		window.scopedNodes = {
			root: document.querySelector('.reman-workspace-root'),
			memo: document.querySelector('[data-column="Memo"]'),
			todo: document.querySelector('[data-column="Todo"]'),
		};
		window.scopedWriteCount = dashboard.app.modifyCount;
	});
	const memoCount = await page.locator('[data-column="Memo"] .dashboard-card').count();
	await page.locator('[data-column="Memo"] .dashboard-section-add-btn').click();
	await page.waitForFunction(count => document.querySelectorAll('[data-column="Memo"] .dashboard-card').length === count + 1, memoCount);
	await page.waitForFunction(count => dashboard.app.modifyCount === count + 1, await page.evaluate(() => window.scopedWriteCount));
	assert.deepEqual(await page.evaluate(() => ({
		root: window.scopedNodes.root === document.querySelector('.reman-workspace-root'),
		memo: window.scopedNodes.memo === document.querySelector('[data-column="Memo"]'),
		todo: window.scopedNodes.todo === document.querySelector('[data-column="Todo"]'),
	})), { root: true, memo: false, todo: true });

	// Database controls render locally and persist once without replacing their section.
	await page.evaluate(() => {
		window.libraryNode = document.querySelector('[data-column="Database"]');
		window.libraryWriteCount = dashboard.app.modifyCount;
	});
	await page.locator('.dashboard-library-view-btn').click();
	await page.getByRole('menuitemradio', { name: '网格' }).click();
	await page.waitForFunction(count => dashboard.app.modifyCount === count + 1, await page.evaluate(() => window.libraryWriteCount));
	await page.waitForTimeout(650);
	assert.deepEqual(await page.evaluate(() => ({
		root: window.scopedNodes.root === document.querySelector('.reman-workspace-root'),
		library: window.libraryNode === document.querySelector('[data-column="Database"]'),
		writes: dashboard.app.modifyCount - window.libraryWriteCount,
		mode: dashboard.view.sync.getData().columns.find(column => column.name === 'Database').libraryConfig.viewMode,
	})), { root: true, library: true, writes: 1, mode: 'grid' });

	await page.evaluate(async () => {
		window.externalNodes = {
			root: document.querySelector('.reman-workspace-root'),
			banner: document.querySelector('.dashboard-banner'),
			todo: document.querySelector('[data-column="Todo"]'),
			library: document.querySelector('[data-column="Database"]'),
			results: document.querySelector('.dashboard-library-grid'),
			card: document.querySelector('.dashboard-library-card[data-library-file="Learning/中文.md"]'),
		};
		const file = dashboard.app.files.find(item => item.path === 'Learning/中文.md');
		await dashboard.app.vault.modify(file, 'External update');
	});
	await page.waitForFunction(() => !window.externalNodes.card.isConnected);
	assert.ok(await page.evaluate(() => window.externalNodes.results === document.querySelector('.dashboard-library-grid') &&
		!!window.externalNodes.results.querySelector('[data-library-file="Learning/中文.md"]')));
	assert.deepEqual(await page.evaluate(() => ({
		root: window.externalNodes.root === document.querySelector('.reman-workspace-root'),
		library: window.externalNodes.library === document.querySelector('[data-column="Database"]'),
		banner: window.externalNodes.banner === document.querySelector('.dashboard-banner'),
		todo: window.externalNodes.todo === document.querySelector('[data-column="Todo"]'),
	})), { root: true, banner: true, todo: true, library: true });

	await page.evaluate(async () => {
		window.quickNodes = {
			root: document.querySelector('.reman-workspace-root'),
			banner: document.querySelector('.dashboard-banner'),
			todo: document.querySelector('[data-column="Todo"]'),
			quick: document.querySelector('.dashboard-quick-actions'),
		};
		await dashboard.view.sync.addQuickAction({ name: 'Scoped action', icon: 'file-text', type: 'file', target: 'Plan/中文.md' });
	});
	assert.deepEqual(await page.evaluate(() => ({
		root: window.quickNodes.root === document.querySelector('.reman-workspace-root'),
		banner: window.quickNodes.banner === document.querySelector('.dashboard-banner'),
		todo: window.quickNodes.todo === document.querySelector('[data-column="Todo"]'),
		quick: window.quickNodes.quick === document.querySelector('.dashboard-quick-actions'),
	})), { root: true, banner: true, todo: true, quick: false });
	await page.evaluate(async () => {
		window.bannerNodes = {
			root: document.querySelector('.reman-workspace-root'),
			banner: document.querySelector('.dashboard-banner'),
			todo: document.querySelector('[data-column="Todo"]'),
			quick: document.querySelector('.dashboard-quick-actions'),
		};
		await dashboard.view.sync.updateBanner({ quote: 'Scoped banner update' });
	});
	assert.deepEqual(await page.evaluate(() => ({
		root: window.bannerNodes.root === document.querySelector('.reman-workspace-root'),
		banner: window.bannerNodes.banner === document.querySelector('.dashboard-banner'),
		todo: window.bannerNodes.todo === document.querySelector('[data-column="Todo"]'),
		quick: window.bannerNodes.quick === document.querySelector('.dashboard-quick-actions'),
	})), { root: true, banner: false, todo: true, quick: true });

	// Configuration stays compact by default; one searchable value list expands at a time.
	await page.locator('.dashboard-library-more').click();
	await page.getByRole('menuitemradio', { name: '配置', exact: true }).click();
	const libraryModal = page.locator('.modal--dashboard');
	assert.equal(await libraryModal.locator('.dashboard-library-filter-config-body').count(), 0);
	assert.equal(await libraryModal.locator('.modal-title').textContent(), '配置数据库');
	assert.equal(await libraryModal.locator('.modal-content h2').count(), 0);
	await libraryModal.locator('.dashboard-library-filter-config-summary').focus();
	await page.keyboard.press('Enter');
	assert.ok(await libraryModal.locator('.dashboard-library-filter-config-summary').evaluate(el => el === document.activeElement));
	await libraryModal.locator('.dashboard-library-filter-config-property').selectOption('type');
	const valueList = libraryModal.locator('.dashboard-library-filter-config-values');
	assert.deepEqual(await valueList.evaluate(el => ({ maxHeight: getComputedStyle(el).maxHeight, scrolls: el.scrollHeight > el.clientHeight })), { maxHeight: '220px', scrolls: true });
	await libraryModal.locator('.dashboard-library-filter-config-search').fill('Option 39');
	assert.deepEqual(await libraryModal.locator('.dashboard-library-filter-config-value').allTextContents(), ['Option 39']);
	const valueSearch = libraryModal.locator('.dashboard-library-filter-config-search');
		await valueSearch.press('Escape');
		assert.equal(await valueSearch.inputValue(), '');
		await valueSearch.fill('Option 39');
		await valueSearch.press('ArrowDown');
		assert.ok(await libraryModal.locator('.dashboard-library-filter-config-value input').evaluate(el => el === document.activeElement));
		await page.keyboard.press('Space');
	assert.match(await libraryModal.locator('.dashboard-library-filter-config-summary').textContent(), /1/);
	await page.keyboard.press('Escape');

	// Table columns are selected, ordered and persisted per database configuration.
	await page.locator('.dashboard-library-more').click();
	await page.getByRole('menuitemradio', { name: '配置', exact: true }).click();
	const tableColumnModal = page.locator('.modal--dashboard');
	const tableColumnEditor = tableColumnModal.locator('.dashboard-library-table-column-editor');
	assert.equal(await tableColumnEditor.evaluate(el => el.open), false);
	assert.ok(await tableColumnModal.evaluate(el => Boolean(el.querySelector('.dashboard-library-filter-editor').compareDocumentPosition(el.querySelector('.dashboard-library-table-column-editor')) & Node.DOCUMENT_POSITION_FOLLOWING)));
	await tableColumnEditor.locator('summary').click();
	await page.screenshot({ path: '.test-output/table-columns-modal-desktop.png', fullPage: true });
	await tableColumnModal.locator('.setting-item select').first().selectOption('table');
	assert.equal(await tableColumnModal.locator('.dashboard-library-table-column-fixed').count(), 0);
	await tableColumnModal.locator('[data-table-column="modified"] input').uncheck();
	await tableColumnModal.locator('[data-table-column="tags"] input').uncheck();
	await tableColumnModal.locator('[data-table-column="total"] [data-direction="up"]').press('Enter');
	assert.ok(await tableColumnModal.locator('[data-table-column="total"] input').evaluate(el => el === document.activeElement));
	await tableColumnModal.getByRole('button', { name: '保存', exact: true }).click();
	await page.waitForFunction(() => {
		const config = dashboard.view.sync.getData().columns.find(column => column.name === 'Database').libraryConfig;
		return config.viewMode === 'table' && JSON.stringify(config.tableColumns) === JSON.stringify(['total', 'completed']);
	});
	const databaseQuery = page.locator('[data-column="Database"] .dashboard-library-search.rm-search-input');
	await databaseQuery.fill('没有匹配的页面');
	await databaseQuery.press('Enter');
	await page.locator('[data-column="Database"] .dashboard-library-empty').waitFor();
	await databaseQuery.press('Escape');
	assert.equal(await databaseQuery.inputValue(), '');
	assert.deepEqual(await page.locator('[data-column="Database"] .dashboard-library-table.rm-data-table th').allTextContents(), ['名称', 'total', 'completed']);
	await page.locator('[data-column="Database"] .dashboard-library-table tbody td').first().click();
	assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Learning/中文.md');
	await checkFailedCellSave(page);
	await page.locator('[data-column="Database"] .dashboard-library-table tbody td').nth(1).dblclick();
	const tableEdit = page.locator('[data-column="Database"] .dashboard-library-table-edit-input');
	await tableEdit.fill('7'); await tableEdit.press('Enter');
	assert.equal(await page.evaluate(() => dashboard.app.files.find(file => file.path === 'Learning/中文.md').frontmatter.total), 7);
	await page.evaluate(async () => {
		await dashboard.view.sync.writeQueue;
		const home = dashboard.app.files.find(file => file.path === 'Home.md');
		if (!home.text.includes('tableColumns: ["total", "completed"]')) throw new Error('table column config was not serialized');
		await dashboard.app.vault.modify(home, `${home.text}\n`);
	});
	await page.waitForFunction(() => JSON.stringify([...document.querySelectorAll('[data-column="Database"] .dashboard-library-table th')].map(cell => cell.textContent)) === JSON.stringify(['名称', 'total', 'completed']));
	// Inline Todo edits, toggles and native drag events exercise the real renderer + sync.
	await page.locator('[data-card-id=todo-1] .dashboard-task-text').first().dblclick();
	const textarea = page.locator('[data-card-id=todo-1] .dashboard-task-text textarea');
	await textarea.fill('Browser edited task'); await textarea.press('Enter');
	await page.waitForFunction(() => dashboard.app.files[0].text.includes('Browser edited task'));
	await page.locator('[data-card-id=todo-1] input[type=checkbox]').first().check();
	await page.waitForFunction(() => dashboard.view.sync.getData().columns[1].cards[0].tasks.every(task => task.checked));
	await page.evaluate(() => {
		const items = document.querySelectorAll('[data-card-id=todo-1] .dashboard-task-item');
		const transfer = new DataTransfer(); items[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true }));
		items[1].dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }));
	});
	await page.evaluate(async () => { await dashboard.view.sync.writeQueue; });
	assert.deepEqual(await page.evaluate(() => dashboard.view.sync.getData().columns[1].cards[0].tasks.map(task => task.text)), ['Browser edited task', 'Finished']);
	assert.match(await page.locator('[data-card-id=tracker-1] canvas').evaluate(canvas => window.core.Chart.getChart(canvas).data.datasets[0].backgroundColor), /^#[0-9a-f]{8}$/i);
	await page.screenshot({ path: '.test-output/desktop.png', fullPage: true });
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
	await page.evaluate(() => { document.body.classList.replace('theme-light', 'theme-dark'); document.body.style.setProperty('--background-primary', '#202020'); document.body.style.setProperty('--background-secondary', '#292929'); document.body.style.setProperty('--text-normal', '#eeeeee'); });
	assert.equal(await page.locator('[data-column="Memo"]').evaluate(el => el.getBoundingClientRect().height), 169);
	await page.locator('[data-column="Database"] .dashboard-library-filter-btn').click();
	const filterPopup = page.locator('.dashboard-library-filter-popup');
	assert.deepEqual(await filterPopup.evaluate(el => {
		const style = getComputedStyle(el), selectStyle = getComputedStyle(el.querySelector('select'));
		return { popupIsWhite: style.backgroundColor === 'rgb(255, 255, 255)', textIsDarkGray: style.color === 'rgb(51, 51, 51)', selectIsWhite: selectStyle.backgroundColor === 'rgb(255, 255, 255)' };
	}), { popupIsWhite: false, textIsDarkGray: false, selectIsWhite: false });
	await filterPopup.locator('.dashboard-library-filter-date-btn').first().click();
	assert.equal(await page.locator('.dashboard-library-calendar-popup').evaluate(el => getComputedStyle(el).backgroundColor === 'rgb(255, 255, 255)'), false);
	await page.locator('.dashboard-library-calendar-popup .dashboard-task-reminder-popup-btns button:not(.mod-cta)').evaluate(el => el.click());
	await page.mouse.click(1, 1);
	await page.locator('[data-card-id="todo-1"] .dashboard-task-reminder-btn').first().evaluate(el => { el.scrollIntoView({ block: 'center' }); el.click(); });
	assert.equal(await page.locator('.dashboard-task-reminder-popup').evaluate(el => getComputedStyle(el).backgroundColor === 'rgb(255, 255, 255)'), false);
	await page.keyboard.press('Escape');
	assert.equal(await page.locator('.dashboard-task-reminder-popup').count(), 0);
	await page.locator('[data-column="Memo"] .dashboard-card-more').first().press('Enter');
	await page.getByRole('menuitemradio', { name: '删除卡片' }).click();
	assert.equal(await page.locator('.modal--dashboard .modal-title').textContent(), '确认删除');
	await page.locator('.modal--dashboard').getByRole('button', { name: '取消' }).click();
	assert.equal(await page.locator('.modal-container').count(), 0);
	await page.evaluate(() => new window.core.BannerEditModal(dashboard.app, dashboard.view.sync.getData().banner, () => {}).open());
	const modalContent = page.locator('.modal--dashboard .modal-content');
	assert.equal(await page.locator('.modal--dashboard .modal-title').textContent(), '编辑横幅');
	assert.deepEqual(await modalContent.locator('input[type="text"], textarea').evaluateAll(fields => fields.map(field => getComputedStyle(field).borderRadius)), ['2px', '2px', '2px', '2px']);
	const colorInput = modalContent.getByLabel('名言颜色', { exact: true });
	const colorRest = await colorInput.evaluate(el => {
		el.style.transition = 'none';
		const style = getComputedStyle(el);
		return { width: style.width, height: style.height, radius: style.borderRadius, border: style.borderColor };
	});
	assert.equal(colorRest.width, '28px');
	assert.equal(colorRest.height, colorRest.width);
	assert.equal(colorRest.radius, '999px');
	const colorLabel = modalContent.getByText('名言颜色', { exact: true });
	const colorBorder = () => colorInput.evaluate(el => getComputedStyle(el).borderColor);
	await colorLabel.hover();
	assert.equal(await colorBorder(), colorRest.border);
	await colorLabel.click();
	assert.equal(await colorBorder(), colorRest.border);
	assert.equal(await colorInput.evaluate(el => el === document.activeElement || el.labels.length > 0), false);
	await colorInput.hover();
	const colorHover = await colorBorder();
	assert.notEqual(colorHover, colorRest.border);
	await colorInput.focus();
	const colorFocus = await colorBorder();
	assert.notEqual(colorFocus, colorRest.border);
	assert.notEqual(colorFocus, colorHover);
	await colorLabel.hover();
	assert.equal(await colorBorder(), colorFocus);
	assert.equal(await colorInput.evaluate(el => getComputedStyle(el).boxShadow), 'none');
	assert.equal(await modalContent.locator('textarea').first().evaluate(el => getComputedStyle(el).resize), 'vertical');
	assert.ok(await modalContent.locator('textarea').first().evaluate(el => { el.style.width = '1200px'; return el.getBoundingClientRect().width <= el.closest('.modal-content').getBoundingClientRect().width + 1; }));
	await page.screenshot({ path: '.test-output/banner-modal-dark.png', fullPage: true });
	await page.keyboard.press('Escape');
	await page.screenshot({ path: '.test-output/desktop-dark.png', fullPage: true });
	await page.evaluate(() => { document.body.classList.replace('theme-dark', 'theme-light'); document.body.removeAttribute('style'); });
	assert.equal(await page.locator('.dashboard-qa-add-btn').evaluate(el => getComputedStyle(el).opacity), '1');
	assert.ok(await page.locator('.dashboard-qa-btn-group').evaluate(el => el.children[0].classList.contains('dashboard-qa-add-btn') && el.children[1].classList.contains('dashboard-qa-pin-btn')));
	await page.locator('.dashboard-source-configure').click();
	await page.locator('.dashboard-source-config-group input[type=checkbox]').nth(0).check();
	await page.locator('.dashboard-source-config-group input[type=checkbox]').nth(1).check();
	const pathField = page.locator('.dashboard-source-config-group input[type=text]').first();
	const sourcePath = await pathField.inputValue();
	await pathField.fill('../outside');
	await page.locator('.modal--dashboard .mod-cta').click();
	assert.ok(await pathField.evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid') === 'true'
		&& document.getElementById(el.getAttribute('aria-describedby')).textContent.includes('路径格式')));
	await pathField.fill(sourcePath);
	await page.locator('.modal--dashboard .mod-cta').click();
	const monthly = page.locator('[data-source-kind=monthly]'), daily = page.locator('[data-source-kind=daily]');
	await monthly.locator('.dashboard-source-task').first().waitFor();
	await checkTodoCheckboxes(page);
	// Host button outlines can look like borders even when border/shadow are cleared.
	const hostButtonStyle = await page.addStyleTag({ content: 'button:focus { outline: 2px solid red; }' });
	for (const card of [monthly, daily]) {
		const refresh = card.locator('.dashboard-source-refresh');
		assert.equal(await refresh.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
		await page.keyboard.press('Tab');
		await refresh.focus();
		assert.deepEqual(await refresh.evaluate(el => {
			const style = getComputedStyle(el);
			return { border: style.borderTopWidth, outline: style.outlineStyle, shadow: style.boxShadow, background: style.backgroundColor };
		}), { border: '0px', outline: 'solid', shadow: 'none', background: 'rgba(0, 0, 0, 0)' });
	}
	await hostButtonStyle.evaluate(el => el.remove());
	assert.ok(await daily.textContent().then(text => text.includes('尚未创建')));
	assert.equal(await daily.getByText('从模板创建', { exact: true }).isDisabled(), true);
	await page.evaluate(() => { window.testBanner = document.querySelector('.dashboard-banner'); });
	await page.waitForFunction(() => dashboard.app.files.find(file => file.path === window.core.resolveSourcePath(window.core.defaultTodoSources().monthly.pathTemplate)).text.includes('[x] [[Learning/中文|学习]]'));
	await page.evaluate(async () => {
		const config = window.core.defaultTodoSources();
		dashboard.app.commands = { commands: { [config.daily.createCommandId]: {} }, executeCommandById: () => { void dashboard.app.vault.create(window.core.resolveSourcePath(config.daily.pathTemplate), '## 今日待办\n- [/] Today task\n## 明日待办\n- [ ] Tomorrow task\n'); return true; } };
	});
	await daily.locator('.dashboard-source-refresh').click();
	await daily.getByText('从模板创建', { exact: true }).click();
	await daily.locator('.dashboard-source-task').waitFor();
	for (const source of [monthly, daily]) {
		const link = source.locator('.dashboard-source-header a.dashboard-source-path');
		await link.focus();
		assert.ok(await link.evaluate(el => {
			const rect = el.getBoundingClientRect();
			const title = el.previousElementSibling.getBoundingClientRect();
			const refresh = el.nextElementSibling.getBoundingClientRect();
			return el === document.activeElement && !el.hasAttribute('title') && el.getAttribute('aria-label') === el.getAttribute('href') && rect.width > 0
				&& title.right < rect.left && rect.right < refresh.left && rect.top < title.bottom && title.top < rect.bottom;
		}));
	}
	assert.ok(!(await daily.textContent()).includes('Tomorrow task'));
	assert.ok(await page.evaluate(() => window.testBanner === document.querySelector('.dashboard-banner')));
	await page.waitForFunction(() => document.querySelectorAll('[data-source-kind=monthly] .dashboard-source-task[data-state="x"]').length === 1);
	assert.deepEqual(await monthly.locator('.dashboard-source-task').evaluateAll(rows => rows.map(row => row.dataset.state)), [' ', 'x']);
	assert.equal(await page.locator('.dashboard-source-show-finished').count(), 0);
	assert.deepEqual(await page.evaluate(async () => {
		const before = {
			root: document.querySelector('.reman-workspace-root'),
			monthly: document.querySelector('[data-source-kind="monthly"]'),
			daily: document.querySelector('[data-source-kind="daily"]'),
			listeners: dashboard.app.vault.count(),
		};
		await dashboard.view.refresh();
		return {
			rootReplaced: before.root !== document.querySelector('.reman-workspace-root'),
			monthlyPreserved: before.monthly === document.querySelector('[data-source-kind="monthly"]'),
			dailyPreserved: before.daily === document.querySelector('[data-source-kind="daily"]'),
			listenersStable: before.listeners === dashboard.app.vault.count(),
		};
	}), { rootReplaced: true, monthlyPreserved: true, dailyPreserved: true, listenersStable: true });
	const cardMetrics = () => page.evaluate(() => {
		const sample = el => {
			const rect = el.getBoundingClientRect();
			const header = el.querySelector('.dashboard-card-header').getBoundingClientRect();
			const list = el.querySelector('.dashboard-task-list').getBoundingClientRect();
			return { width: rect.width, height: rect.height, font: getComputedStyle(el).fontSize, gap: list.top - header.bottom };
		};
		const regular = document.querySelector('[data-card-id="todo-1"]');
		return { regular: sample(regular), sources: [...document.querySelectorAll('.dashboard-source-card')].map(sample),
			regularText: getComputedStyle(regular.querySelector('.dashboard-task-text')).fontSize,
			sourceText: getComputedStyle(document.querySelector('.dashboard-source-task-text')).fontSize };
	});
	let metrics = await cardMetrics();
	assert.equal(metrics.regular.gap, 4);
	for (const source of metrics.sources) assert.deepEqual(source, metrics.regular);
	assert.equal(metrics.sourceText, metrics.regularText);
	await checkTodoRows(page);
	await page.screenshot({ path: '.test-output/plan-sources-desktop.png', fullPage: true });
	assert.equal(await page.locator('.dashboard-usage').count(), 0);
	await page.evaluate(() => {
		const { app, plugin, view } = dashboard;
		app.workspace.getLeavesOfType = type => type === view.getViewType() ? [{ view }] : [];
		plugin.manageUsage = () => window.core.DashboardPlugin.prototype.manageUsage.call(plugin);
		const save = (key, readings) => app.backups.set('.obsidian/plugins/reman-workspace/usage-' + key + '.json',
			JSON.stringify({ collectedAt: Date.now(), readings }));
		save('chatgpt', [{ label: '5h', remaining: 86, limit: 100, unit: '%' }, { label: '7d', remaining: 18, limit: 100, unit: '%' }]);
		save('deepseek', [{ remaining: 25.9, unit: 'CNY' }]);
		save('lisahost', [{ remaining: 545.04, limit: 600, unit: 'GB' }]);
		plugin.manageUsage();
	});
	const usageDialog = page.locator('.modal--dashboard');
	const interval = usageDialog.getByLabel('采集间隔（分钟）');
	assert.equal(await interval.inputValue(), '5');
	assert.ok(await interval.isDisabled());
	for (const toggle of (await usageDialog.locator('input[type=checkbox]').all()).slice(0, 3)) await toggle.check();
	const auto = usageDialog.locator('.dashboard-usage-device input[type=checkbox]');
	await auto.check();
	const togglePositions = await usageDialog.locator('input[type=checkbox]').evaluateAll(els => els.map(el => el.getBoundingClientRect().right));
	assert.equal(new Set(togglePositions).size, 1);
	assert.deepEqual(await usageDialog.locator('h3, summary').allTextContents(), ['DeepSeek 设置', '丽萨主机设置']);
	for (const value of ['', '0', '1.5', '35792']) {
		await interval.fill(value);
		await usageDialog.getByText('保存', { exact: true }).click();
		assert.match(await usageDialog.locator('[role=alert]').textContent(), /采集间隔/);
		assert.ok(await interval.evaluate(el => el === document.activeElement && el.getAttribute('aria-invalid') === 'true'));
	}
	await interval.fill('12');
	assert.equal(await usageDialog.locator('[role=alert]').count(), 0);
	assert.equal(await interval.getAttribute('aria-invalid'), null);
	const envName = usageDialog.getByLabel('密钥的环境变量名');
	await envName.fill('');
	assert.match(await envName.getAttribute('placeholder'), /只填变量名/);
	await usageDialog.screenshot({ path: '.test-output/usage-options-empty.png' });
	assert.equal(await usageDialog.getByText(/只填变量名/).count(), 0);
	await envName.fill('sk-example-only');
	await usageDialog.getByText('保存', { exact: true }).click();
	assert.match(await usageDialog.locator('[role=alert]').textContent(), /不能粘贴密钥/);
	await envName.fill('My_DeepSeekKey');
	await usageDialog.getByText('保存', { exact: true }).click();
	assert.equal(await page.evaluate(() => window.core.deviceConfig(dashboard.app).variable), 'My_DeepSeekKey');
	assert.equal(await page.evaluate(() => JSON.stringify(dashboard.plugin.settings).includes('My_DeepSeekKey')), false);
	assert.equal(await page.evaluate(() => 'intervalMinutes' in dashboard.plugin.settings), false);
	await page.locator('.dashboard-sidebar .dashboard-usage').getByLabel('管理显示项目').click();
	assert.equal(await envName.inputValue(), 'My_DeepSeekKey');
	assert.equal(await interval.inputValue(), '12');
	await usageDialog.locator('details summary').click();
	assert.match(await usageDialog.getByLabel('本次校准').getAttribute('placeholder'), /仅校准时/);
	assert.equal(await usageDialog.getByText(/仅校准时/).count(), 0);
	const displayMode = usageDialog.getByLabel('显示方式');
	assert.equal(await displayMode.inputValue(), 'remaining');
	const checkBillingRow = async () => {
		const direction = await usageDialog.getByLabel('计费方向').boundingBox();
		const bytes = await usageDialog.getByLabel('每 GB 字节数').boundingBox();
		assert.equal(direction.y, bytes.y);
		assert.ok(direction.x + direction.width < bytes.x);
		const mode = await displayMode.boundingBox();
		const calibration = await usageDialog.getByLabel('本次校准').boundingBox();
		assert.equal(mode.y + mode.height, calibration.y + calibration.height);
		assert.ok(mode.x + mode.width < calibration.x);
		assert.ok(await usageDialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	};
	await checkBillingRow();
	await usageDialog.screenshot({ path: '.test-output/usage-options.png' });
	await page.setViewportSize({ width: 390, height: 844 });
	await checkBillingRow();
	await page.setViewportSize({ width: 980, height: 580 });
	await usageDialog.getByLabel('SSH 别名').fill('sample');
	await usageDialog.getByLabel('计费网卡').fill('ens3');
	await usageDialog.getByLabel('每月重置日').fill('32');
	await usageDialog.getByText('保存', { exact: true }).click();
	assert.match(await usageDialog.locator('[role=alert]').textContent(), /重置日/);
	await usageDialog.getByLabel('每月重置日').fill('1');
	await usageDialog.getByLabel('计费方向').selectOption('both');
	await usageDialog.getByLabel('每 GB 字节数').selectOption('1073741824');
	await displayMode.selectOption('used');
	await usageDialog.getByLabel('本次校准').fill('29.91');
	await usageDialog.getByText('保存', { exact: true }).click();
	await page.setViewportSize({ width: 1440, height: 1000 });
	const lisa = page.locator('.dashboard-sidebar .dashboard-usage-item').filter({ hasText: '丽萨主机' });
	await lisa.getByText('54.96/600 GB · 9.16%').waitFor();
	assert.ok(await lisa.locator('progress').evaluate(el => Math.abs(el.value - 54.96) < 1e-8));
	await page.locator('.dashboard-sidebar .dashboard-usage').getByLabel('管理显示项目').click();
	await usageDialog.locator('details summary').click();
	assert.equal(await usageDialog.getByLabel('本次校准').inputValue(), '');
	assert.equal(await usageDialog.getByLabel('计费网卡').inputValue(), 'ens3');
	assert.equal(await usageDialog.getByLabel('计费方向').inputValue(), 'both');
	assert.equal(await usageDialog.getByLabel('每 GB 字节数').inputValue(), '1073741824');
	await auto.uncheck();
	assert.ok(await interval.isDisabled());
	assert.ok(await usageDialog.getByLabel('本次校准').isHidden());
	assert.ok(await usageDialog.getByLabel('SSH 别名').isHidden());
	assert.equal(await displayMode.inputValue(), 'used');
	await displayMode.selectOption('remaining');
	await usageDialog.getByText('添加项目', { exact: true }).click();
	await page.locator('[role=menu]').getByText('添加手动项目').click();
	const editor = usageDialog.locator('.dashboard-usage-editor');
	await editor.getByLabel('名称').fill('云存储');
	await editor.getByLabel('剩余').fill('34');
	await editor.getByLabel('单位').fill('GB');
	await editor.getByLabel('总量').fill('50');
	await usageDialog.getByText('保存', { exact: true }).click();
	const usage = page.locator('.dashboard-sidebar .dashboard-usage');
	await usage.getByText('545.04/600 GB · 90.84%').waitFor();
	assert.equal(await usage.locator('.dashboard-usage-item').count(), 4);
	assert.match(await usage.textContent(), /25.9 CNY/);
	assert.match(await usage.textContent(), /86%/);
	assert.equal(await lisa.locator('progress').evaluate(el => el.value), 545.04);
	assert.equal(await lisa.locator('.dashboard-usage-note').count(), 0);
	assert.match(await usage.textContent(), /16 \/ 50 GB/);
	const noteSize = await usage.locator('.dashboard-usage-note').last().evaluate(el => getComputedStyle(el).fontSize);
	assert.ok(await usage.locator('strong').evaluateAll((els, size) => els.every(el =>
		getComputedStyle(el).fontSize === size && Number(getComputedStyle(el).fontWeight) <= 500), noteSize));
	assert.match(await usage.textContent(), /34 GB/);
	assert.equal(await usage.getByText('丽萨主机', { exact: true }).count(), 1);
	assert.equal(await page.locator('.dashboard-sidebar-scroll > .dashboard-quick-actions + .dashboard-usage + .dashboard-recent').count(), 1);
	const quickAdd = page.locator('.dashboard-sidebar .dashboard-qa-add-btn');
	const hoverStyle = async button => {
		await button.hover();
		return button.evaluate(async el => {
			await Promise.all(el.getAnimations().map(animation => animation.finished));
			const style = getComputedStyle(el);
			return [style.backgroundColor, style.color, style.borderRadius, el.offsetWidth, el.offsetHeight];
		});
	};
	for (const theme of ['light', 'dark']) {
		await page.evaluate(mode => {
			document.body.className = 'theme-' + mode;
			document.body.style.cssText = mode === 'dark' ? '--background-primary:#202020;--background-secondary:#292929;--text-normal:#eee;--text-muted:#aaa;--background-modifier-border:#494949;--background-modifier-hover:#343434;--interactive-accent:#8b83ff;--text-error:#fa7a80' : '';
			document.body.style.setProperty('--h3-color', 'rgb(20, 120, 80)');
			document.body.style.setProperty('--h4-color', 'rgb(30, 100, 180)');
			document.body.style.setProperty('--h5-color', 'rgb(140, 70, 160)');
		}, theme);
		for (const [selector, expected] of [
			['.dashboard-section-title', 'rgb(20, 120, 80)'],
			['.dashboard-card:not([data-archived]) .dashboard-card-title, .dashboard-heatmap-item-label', 'rgb(30, 100, 180)'],
			['.dashboard-source-heading', 'rgb(140, 70, 160)'],
		]) {
			const colors = await page.locator('.reman-workspace-root').locator(selector).evaluateAll(els => els.map(el => getComputedStyle(el).color));
			assert.deepEqual([...new Set(colors)], [expected], selector);
		}
		assert.ok(await usage.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
		const style = await hoverStyle(quickAdd);
		assert.match(style[0], /(?:\/ |, )0\.65\)$/);
		for (const button of await usage.locator('.dashboard-usage-btn').all()) {
			assert.deepEqual(await hoverStyle(button), style);
		}
		await page.mouse.move(1, 1);
		const headers = await page.locator('.dashboard-sidebar :is(.dashboard-usage-header, .dashboard-qa-header) h3').evaluateAll(els =>
			els.map(el => [getComputedStyle(el).color, getComputedStyle(el).fontSize, el.getBoundingClientRect().left]));
		assert.equal(headers.length, 2);
		assert.deepEqual(headers[0], headers[1]);
		const groups = await page.locator('.dashboard-sidebar-scroll').evaluate(el => {
			const week = el.querySelector('.dashboard-sidebar-week-calendar');
			const background = selector => getComputedStyle(el.querySelector(selector)).backgroundColor;
			return {
				week: getComputedStyle(week).backgroundColor,
				divider: getComputedStyle(week, '::after').borderBottomWidth,
				panels: ['.dashboard-file-search', '.dashboard-qa-list', '.dashboard-usage-body', '.dashboard-recent-list'].map(background),
				button: background('.dashboard-qa-item:not(.dashboard-qa-item--preset)'),
				recentDivider: getComputedStyle(el.querySelector('.dashboard-recent-item + .dashboard-recent-item')).borderTopWidth,
			};
		});
		assert.equal(groups.week, 'rgba(0, 0, 0, 0)');
		assert.equal(groups.divider, '1px');
		assert.ok(await page.evaluate(() => {
			const center = selector => {
				const rect = document.querySelector(selector).getBoundingClientRect();
				return rect.top + rect.height / 2;
			};
			return Math.abs(center('.dashboard-sidebar-week-calendar') - center('.dashboard-section-row .dashboard-section-header')) <= 1;
		}));
		assert.ok(await page.locator('.dashboard-sidebar-scroll > .dashboard-section').evaluateAll(els =>
			els.every(el => el.children[1].getBoundingClientRect().top - el.firstElementChild.getBoundingClientRect().bottom <= 4)));
		assert.equal(groups.recentDivider, '1px');
		assert.equal(new Set(groups.panels).size, 1);
		assert.match(groups.panels[0], /(?:\/ |, )0\.5\)$/);
		assert.notEqual(groups.panels[0], groups.week);
		assert.notEqual(groups.button, 'rgb(255, 255, 255)');
		assert.notEqual(groups.button, groups.panels[0]);
		const gaps = await page.locator('.dashboard-sidebar-scroll').evaluate(el => {
			const [week, quick, usage, recent] = el.children;
			const gap = (a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
			return [gap(week, quick.firstElementChild), gap(quick.lastElementChild, usage.firstElementChild),
				gap(usage.lastElementChild, recent.firstElementChild)];
		});
		assert.ok(gaps.every(gap => gap > 0 && gap <= 20), JSON.stringify(gaps));
		await usage.screenshot({ path: '.test-output/usage-' + theme + '.png' });
		await page.locator('.dashboard-sidebar-scroll').screenshot({ path: '.test-output/sidebar-' + theme + '.png' });
		if (theme === 'dark') {
			await usage.getByLabel('管理显示项目').click();
			assert.equal(await interval.inputValue(), '12');
			await auto.check();
			await usageDialog.locator('details summary').click();
			await checkBillingRow();
			await usageDialog.screenshot({ path: '.test-output/usage-options-dark.png' });
			await usageDialog.getByText('取消', { exact: true }).click();
			assert.equal(await page.evaluate(() => window.core.deviceConfig(dashboard.app).enabled), false);
		}
	}
	await page.evaluate(() => { document.body.className = 'theme-light'; document.body.style.cssText = ''; });
	await usage.getByLabel('管理显示项目').click();
	await editor.getByLabel('删除').click();
	await usageDialog.getByText('添加项目', { exact: true }).click();
	await page.locator('[role=menu]').getByText('添加文件项目').click();
	await editor.getByLabel('名称').fill('自定义');
	await editor.getByLabel('文件标识').fill('../outside');
	await usageDialog.getByText('保存', { exact: true }).click();
	assert.match(await usageDialog.locator('[role=alert]').textContent(), /小写字母/);
	assert.ok(await editor.getByLabel('文件标识').evaluate(el => el === document.activeElement));
	await editor.getByLabel('文件标识').fill('storage');
	await usageDialog.getByText('保存', { exact: true }).click();
	await usage.getByText('等待 usage-storage.json').waitFor();
	await usage.getByLabel('管理显示项目').click();
	await editor.getByLabel('删除').click();
	await usageDialog.getByText('保存', { exact: true }).click();
	assert.equal(await usage.locator('.dashboard-usage-item').count(), 3);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.evaluate(() => new window.core.BannerEditModal(dashboard.app, dashboard.view.sync.getData().banner, () => {}).open());
	const mobileColorInput = page.locator('.dashboard-banner-color-input');
	assert.deepEqual(await mobileColorInput.evaluate(el => {
		const { width, height } = el.getBoundingClientRect();
		return { width, height };
	}), { width: 28, height: 28 });
	await page.locator('.dashboard-banner-color-label').tap();
	assert.equal(await mobileColorInput.evaluate(el => el === document.activeElement), false);
	await page.screenshot({ path: '.test-output/banner-modal-mobile.png', fullPage: true });
	await page.keyboard.press('Escape');
	assert.equal(await mobileColorInput.count(), 0);
	metrics = await cardMetrics();
	await checkTodoRows(page);
	assert.equal(metrics.regular.gap, 4);
	for (const source of metrics.sources) assert.deepEqual(source, metrics.regular);
	assert.ok(Math.abs(await page.locator('[data-column="Memo"]').evaluate(el => el.getBoundingClientRect().height) - 844 * 0.24) < 1);
	assert.equal((await memoCard.boundingBox()).width, 273);
	const mobileMemoEditor = await page.locator('[data-card-id="memo-2"]').evaluate(card => {
		const body = card.querySelector('.dashboard-card-body');
		const view = card.querySelector('.dashboard-memo-view');
		const viewHeight = view.getBoundingClientRect().height;
		view.click();
		const textarea = card.querySelector('.dashboard-memo-textarea');
		const result = {
			body: body.getBoundingClientRect().height,
			view: viewHeight,
			textarea: textarea.getBoundingClientRect().height,
		};
		textarea.blur();
		return result;
	});
	assert.ok(Math.abs(mobileMemoEditor.view - mobileMemoEditor.body) < 1);
	assert.ok(Math.abs(mobileMemoEditor.textarea - mobileMemoEditor.body) < 1);

	// Synthetic touch pointer movement uses the same drag handle path on narrow screens.
	await page.evaluate(() => {
		const container = document.querySelector('[data-column="Memo"] .dashboard-section-cards');
		container.scrollLeft = 0;
		const source = document.querySelector('[data-card-id="memo-1"]');
		const target = document.querySelector('[data-card-id="memo-2"]');
		const handle = source.querySelector('.dashboard-card-reorder-handle');
		const handleRect = handle.getBoundingClientRect(), targetRect = target.getBoundingClientRect(), containerRect = container.getBoundingClientRect();
		const pointerId = 43;
		handle.dispatchEvent(new PointerEvent('pointerdown', { pointerId, pointerType: 'touch', clientX: handleRect.x + 4, clientY: handleRect.y + 4, bubbles: true }));
		handle.dispatchEvent(new PointerEvent('pointermove', { pointerId, pointerType: 'touch', clientX: Math.max(containerRect.left + 4, targetRect.left + 4), clientY: containerRect.y + containerRect.height / 2, bubbles: true }));
		handle.dispatchEvent(new PointerEvent('pointerup', { pointerId, pointerType: 'touch', clientX: Math.max(containerRect.left + 4, targetRect.left + 4), clientY: containerRect.y + containerRect.height / 2, bubbles: true }));
	});
	await page.waitForFunction(() => dashboard.view.sync.getData().columns[0].cards.filter(card => card.type !== 'weather').slice(0, 2).map(card => card.id).join(',') === 'memo-1,memo-2');
	await page.evaluate(async () => { await dashboard.view.sync.writeQueue; });
	assert.equal(await page.locator('.dashboard-card-drop-indicator').count(), 0);
	await page.locator('.dashboard-mobile-action-btn').first().click();
	await page.waitForFunction(() => Math.abs(document.querySelector('.dashboard-mobile-drawer-content').getBoundingClientRect().left) < 1);
	const mobileUsage = page.locator('.dashboard-mobile-drawer-content .dashboard-usage');
	await mobileUsage.getByText('545.04/600 GB · 90.84%').waitFor();
	const belowQuick = page.locator('.dashboard-mobile-drawer-content > .dashboard-quick-actions + .dashboard-usage');
	assert.equal(await belowQuick.count(), 1);
	await page.evaluate(() => dashboard.view.refreshUsage());
	await belowQuick.getByText('545.04/600 GB · 90.84%').waitFor();
	assert.equal(await mobileUsage.count(), 1);
	assert.equal(await mobileUsage.locator('.dashboard-usage-item').count(), 3);
	assert.equal(await mobileUsage.locator('.dashboard-usage-body').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
	assert.ok(await mobileUsage.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	await mobileUsage.screenshot({ path: '.test-output/usage-mobile.png' });
	await page.evaluate(() => { document.body.className = 'theme-dark'; document.body.style.cssText = '--background-primary:#202020;--background-secondary:#292929;--text-normal:#eee;--text-muted:#aaa;--background-modifier-border:#494949;--background-modifier-hover:#343434;--interactive-accent:#8b83ff;--text-error:#fa7a80'; });
	assert.ok(await mobileUsage.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	await mobileUsage.screenshot({ path: '.test-output/usage-mobile-dark.png' });
	await page.evaluate(() => { window.core.Platform.isDesktopApp = false; });
	await mobileUsage.getByLabel('管理显示项目').tap();
	assert.equal(await usageDialog.locator('.modal-title').textContent(), '管理显示项目');
	assert.equal(await usageDialog.getByRole('heading', { name: '显示项目', exact: true }).count(), 0);
		const info = usageDialog.locator('.dashboard-usage-help').first();
		assert.equal(await info.getAttribute('aria-expanded'), 'false');
		await info.tap();
		assert.ok(await usageDialog.getByText(/安装 Codex/).isVisible());
		await info.tap();
		assert.ok(await usageDialog.getByText(/安装 Codex/).isHidden());
	assert.equal(await interval.count(), 0);
	await usageDialog.locator('details summary').tap();
	assert.equal(await displayMode.inputValue(), 'remaining');
	assert.equal(await usageDialog.getByLabel('本次校准').count(), 0);
	assert.ok(await usageDialog.getByText(/移动端只读取快照/).isVisible());
	assert.ok(await usageDialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
	await usageDialog.screenshot({ path: '.test-output/usage-options-mobile-dark.png' });
	await usageDialog.getByText('取消', { exact: true }).tap();
	await page.evaluate(() => { window.core.Platform.isDesktopApp = true; });
	await page.evaluate(() => { document.body.className = 'theme-light'; document.body.style.cssText = ''; });
	await page.locator('.dashboard-mobile-drawer-content .dashboard-file-search input').fill('LearningBase');
	assert.equal(await page.locator('.dashboard-mobile-drawer-content .dashboard-file-search-result').count(), 1);
	await page.screenshot({ path: '.test-output/mobile.png', fullPage: true });
	await page.locator('.dashboard-mobile-drawer-content .dashboard-file-search-result').tap();
	assert.equal(await page.evaluate(() => dashboard.app.opened.at(-1)), 'Learning/LearningBase.base');
	await page.locator('.dashboard-mobile-drawer-backdrop').click();
	await page.locator('.dashboard-source-configure').click();
	assert.ok(await page.locator('.modal--dashboard').evaluate(el => el.getBoundingClientRect().width <= innerWidth));
	assert.equal(await page.locator('.modal--dashboard .modal-title').textContent(), '计划卡片配置');
	assert.equal(await page.locator('.modal--dashboard .modal-content h2').count(), 0);
	assert.equal(await page.locator('.modal--dashboard .modal-content > p').count(), 0);
	await page.screenshot({ path: '.test-output/source-config-mobile.png', fullPage: true });
	const mobileSave = page.locator('.modal--dashboard .mod-cta');
	await mobileSave.scrollIntoViewIfNeeded();
	assert.ok(await mobileSave.evaluate(el => {
		const rect = el.getBoundingClientRect();
		return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === el;
	}));
	await page.locator('.modal-close-button').tap();
	assert.equal(await page.locator('.modal-container').count(), 0);
	await page.locator('.dashboard-library-more').click();
	await page.getByRole('menuitemradio', { name: '配置', exact: true }).click();
	const mobileTableColumnModal = page.locator('.modal--dashboard');
	assert.ok(await mobileTableColumnModal.evaluate(el => el.getBoundingClientRect().width <= innerWidth));
	assert.equal(await mobileTableColumnModal.locator('.dashboard-library-table-column-editor').evaluate(el => el.open), false);
	await mobileTableColumnModal.locator('.dashboard-library-table-column-editor summary').click();
	await page.screenshot({ path: '.test-output/table-columns-modal-mobile.png', fullPage: true });
	await page.keyboard.press('Escape');
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
	await page.evaluate(async () => { await dashboard.view.onClose(); dashboard.view.containerEl.remove(); });
	assert.equal(await page.evaluate(() => dashboard.app.vault.count()), 0);
	assert.equal(await page.evaluate(() => Object.keys(window.core.Chart.instances).length), 0);
	assert.deepEqual(errors, []);
	console.log('PASS real Chrome: desktop/mobile layout, Memo mouse/touch reorder, Todo edits/toggle/drag, Chart.js canvas, close cleanup');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
