import { initializeModal } from '@reman/obsidian-ui';
import type { Modal } from 'obsidian';
import { findDashboardRoot } from '../core/identity';

/** 标题和外框由 Obsidian 渲染，工作台变量仅供正文控件使用。 */
export function initializeDashboardModal(modal: Modal & { themeSource?: HTMLElement | null }, title: string, source = modal.themeSource): void {
	initializeModal(modal, title, 'dashboard-modal', 'modal--dashboard');
	inheritDashboardThemeVars(modal.contentEl, source);
	const root = modal.contentEl;
	queueMicrotask(() => {
		if (!root.isConnected || root.contains(root.ownerDocument.activeElement)) return;
		const modals = root.ownerDocument.querySelectorAll('.modal-container');
		if (modals[modals.length - 1] !== modal.containerEl) return;
		const first = (selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector))
			.find(el => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length);
		(first('input, textarea, select') ?? first('button:not(.mod-warning)'))?.focus({ preventScroll: true });
	});
}

export function inheritDashboardThemeVars(target: HTMLElement, source?: HTMLElement | null): void {
	// 二级弹窗和日期选择器优先沿用上一级弹窗或浮层。
	const owner = source?.closest<HTMLElement>('.dashboard-modal, .dashboard-task-reminder-popup, .dashboard-library-filter-popup')
		?? findDashboardRoot(source);
	const styles = owner?.ownerDocument.defaultView?.getComputedStyle(owner);
	if (!styles) return;
	const themeVars = [
		'--db-bg',
		'--db-bg-card',
		'--db-bg-card-hover',
		'--db-bg-hover',
		'--db-bg-hover-soft',
		'--db-bg-hover-strong',
		'--db-link',
		'--db-bg-input',
		'--db-bg-btn',
		'--db-bg-btn-hover',
		'--db-border',
		'--db-border-card',
		'--db-border-btn',
		'--db-border-input',
		'--db-border-input-focus',
		'--db-text',
		'--db-text-muted',
		'--db-text-faint',
		'--db-text-secondary',
		'--db-text-inverse',
		'--db-text-inverse-muted',
		'--db-accent',
		'--db-accent-light',
		'--db-danger',
		'--db-radius-control',
		'--db-radius-card',
		'--db-radius-panel',
		'--db-radius-round',
		'--db-radius-md',
		'--db-radius-sm',
		'--db-radius-lg',
		'--db-focus-ring',
		'--db-font',
		'--db-backdrop-blur',
		'--db-shadow-card',
		'--db-shadow-card-hover',
	];
	for (const name of themeVars) {
		const value = styles.getPropertyValue(name).trim();
		if (!value) continue;
		target.style.setProperty(name, value);
		// 月历和公共控件直接使用 --rm-*，沿用所属视图解析后的对应值。
		const token = name.replace('--db-', '--rm-');
		if (styles.getPropertyValue(token)) target.style.setProperty(token, value);
	}
}
