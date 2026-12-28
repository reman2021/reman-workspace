import { shortcutKeys, uniqueOrder } from '../../core/quick-actions';
import { createButton } from '@reman/obsidian-ui';
import { resultKeys } from '../../ui/keyboard';
import { bindReorder } from '../../ui/reorder';
import { createIconButton } from '../../ui/icon-button';
import { App, setIcon } from 'obsidian';
import type { QuickAction } from '../../core/types';
import { searchCommands } from '../../utils/internal-api';
import { renderFileSearch, searchFiles } from '../../ui/file-search';
import { PRESET_ACTIONS } from '../../core/types';
import { t } from '../../core/i18n';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';

interface OrderedAction {
	action: QuickAction;
	isPreset: boolean;
	key: string;
}

function buildOrderedActions(actions: QuickAction[], order?: string[], hiddenPresets?: string[]): OrderedAction[] {
	const hidden = new Set(hiddenPresets);
	const keys = shortcutKeys(actions);
	const all: OrderedAction[] = [
		...PRESET_ACTIONS.filter(a => !hidden.has('p:' + a.target)).map(a => ({
			action: { ...a, name: t(a.target === 'daily-notes' ? 'quickActions.journal' : 'quickActions.note') },
			isPreset: true, key: 'p:' + a.target,
		})),
		...actions.map((action, index) => ({ action, isPreset: false, key: keys[index]! })),
	];
	const remaining = new Map(all.map(item => [item.key, item]));
	const ordered: OrderedAction[] = [];
	for (const key of uniqueOrder(order ?? [])) {
		const item = remaining.get(key);
		if (item) { ordered.push(item); remaining.delete(key); }
	}
	return [...ordered, ...remaining.values()];
}

export function renderQuickActions(
	container: HTMLElement,
	actions: QuickAction[],
	onExecute: (action: QuickAction) => void,
	onRemove: (key: string, action: QuickAction, index: number) => void,
	onAdd: () => void,
	initialPinned?: boolean,
	onTogglePin?: () => void,
	order?: string[],
	onReorder?: (order: string[]) => void,
	hiddenPresets?: string[],
	search?: { app: App; onOpen: (path: string) => void },
): void {
	const section = container.createDiv({ cls: 'dashboard-section dashboard-quick-actions' });

	const header = section.createDiv({ cls: 'dashboard-qa-header' });
	header.createEl('h3', { text: t('quickActions.title'), cls: 'dashboard-section-title' });

	const btnGroup = header.createDiv({ cls: 'dashboard-qa-btn-group' });

	const addBtn = createIconButton(btnGroup, 'plus', t('quickActions.addAction'), 'dashboard-qa-add-btn');
	addBtn.addEventListener('click', onAdd);

	// Pin button (right of add button)

	if (onTogglePin) {
		let pinned = initialPinned ?? false;
		const pinBtn = createIconButton(btnGroup, pinned ? 'pin' : 'pin-off', t(pinned ? 'ui.unpin' : 'ui.pin'), 'dashboard-qa-pin-btn');
		pinBtn.toggleClass('dashboard-qa-pin-btn--active', pinned);
		pinBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			onTogglePin();
			pinned = !pinned;
			setIcon(pinBtn, pinned ? 'pin' : 'pin-off');
			pinBtn.setAttribute('aria-label', t(pinned ? 'ui.unpin' : 'ui.pin'));
			pinBtn.toggleClass('dashboard-qa-pin-btn--active', pinned);
		});
	}


	if (search) renderFileSearch(section, search.app, search.onOpen);
	const list = section.createDiv({ cls: 'dashboard-qa-list' });

	const ordered = buildOrderedActions(actions, order, hiddenPresets);

	if (ordered.length === 0) {
		section.createSpan({ text: t('quickActions.empty'), cls: 'dashboard-empty' });
		return;
	}

	// DnD state
	let draggedKey: string | null = null;

	const onDragStart = (e: DragEvent, key: string) => {
		draggedKey = key;
		const target = e.currentTarget as HTMLElement;
		target.addClass('dashboard-qa-item--dragging');
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', key);
		}
	};

	const onDragEnd = (e: Event) => {
		(e.currentTarget as HTMLElement).removeClass('dashboard-qa-item--dragging');
		list.querySelectorAll('.dashboard-qa-item--drag-over').forEach(el => el.removeClass('dashboard-qa-item--drag-over'));
		draggedKey = null;
	};

	const onDragOver = (e: DragEvent) => {
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const item = (e.target as HTMLElement).closest('.dashboard-qa-item') as HTMLElement;
		if (item && !item.hasClass('dashboard-qa-item--dragging')) {
			list.querySelectorAll('.dashboard-qa-item--drag-over').forEach(el => el.removeClass('dashboard-qa-item--drag-over'));
			item.addClass('dashboard-qa-item--drag-over');
		}
	};

	const onDragLeave = (e: DragEvent) => {
		const item = (e.target as HTMLElement).closest('.dashboard-qa-item') as HTMLElement;
		if (item) item.removeClass('dashboard-qa-item--drag-over');
	};

	const onDrop = (e: DragEvent) => {
		e.preventDefault();
		list.querySelectorAll('.dashboard-qa-item--drag-over').forEach(el => el.removeClass('dashboard-qa-item--drag-over'));
		if (!draggedKey || !onReorder) return;

		const targetItem = (e.target as HTMLElement).closest('.dashboard-qa-item') as HTMLElement;
		if (!targetItem) return;

		const targetKey = targetItem.dataset.qaKey;
		if (!targetKey || targetKey === draggedKey) return;

		// Build new order from current DOM order with the swap
		const items = Array.from(list.querySelectorAll<HTMLElement>('.dashboard-qa-item'));
		const currentKeys = items.map(el => el.dataset.qaKey ?? '');
		const fromIdx = currentKeys.indexOf(draggedKey);
		const toIdx = currentKeys.indexOf(targetKey);
		if (fromIdx === -1 || toIdx === -1) return;

		const newKeys = currentKeys.filter(k => k !== draggedKey);
		newKeys.splice(toIdx, 0, draggedKey);
		onReorder(newKeys);
	};

	for (const { action, isPreset, key } of ordered) {
		const item = list.createDiv({
			cls: 'dashboard-qa-item' + (isPreset ? ' dashboard-qa-item--preset' : ''),
			attr: { draggable: 'true', 'data-qa-key': key },
		});

		const run = item.createEl('button', { cls: 'dashboard-qa-run', attr: { type: 'button' } });
		const iconEl = run.createSpan({ cls: 'dashboard-qa-icon' });
		setIcon(iconEl, action.icon);
		const label = run.createSpan({ text: action.name, cls: 'dashboard-qa-name' });
		label.addEventListener('mouseenter', () => {
			if (label.scrollWidth > label.clientWidth) label.setAttribute('aria-label', action.name);
			else label.removeAttribute('aria-label');
		});

		const remove = () => onRemove(key, action, actions.indexOf(action));
		const removeLabel = t(isPreset ? 'actions.hideShortcut' : 'common.remove', { name: action.name });
		const removeBtn = createIconButton(item, 'x', removeLabel, 'dashboard-qa-remove');
		removeBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			remove();
		});

		item.addEventListener('click', () => onExecute(action));
		if (onReorder) {
			run.setAttribute('aria-description', t('quickActions.reorder'));
			bindReorder(item, {
				list: '.dashboard-qa-list', row: '.dashboard-qa-item',
				removeLabel,
				remove,
				move: index => {
					const keys = ordered.map(entry => entry.key);
					keys.splice(keys.indexOf(key), 1);
					keys.splice(index, 0, key);
					onReorder(keys);
				},
			}, run, '.dashboard-qa-run', iconEl);
		}

		// DnD events
		item.addEventListener('dragstart', (e) => onDragStart(e, key));
		item.addEventListener('dragend', onDragEnd);
		item.addEventListener('dragover', onDragOver);
		item.addEventListener('dragleave', onDragLeave);
		item.addEventListener('drop', onDrop);
	}

}

function renderFileResults(app: App, container: HTMLElement, q: string, choose: (name: string, path: string) => void, markdownOnly = false): void {
	if (!q) {
		container.createDiv({ cls: 'dashboard-docsearch-hint', attr: { role: 'status' }, text: t('quickActions.typeToSearchFile') });
		return;
	}

	const files = searchFiles(markdownOnly ? app.vault.getMarkdownFiles() : app.vault.getFiles(), q);

	if (files.length === 0) {
		container.createDiv({ cls: 'dashboard-docsearch-hint', attr: { role: 'status' }, text: t('quickActions.noResults') });
		return;
	}

	for (const file of files) {
		const item = container.createDiv({ cls: 'dashboard-docsearch-item' });
		setIcon(item.createSpan({ cls: 'dashboard-docsearch-icon' }), 'file-text');
		const info = item.createDiv({ cls: 'dashboard-docsearch-info' });
		info.createEl('div', { cls: 'dashboard-docsearch-name', text: file.basename });
		info.createEl('div', { cls: 'dashboard-docsearch-path', text: file.path });

		item.addEventListener('click', () => {
			if (app.vault.getFileByPath(file.path)) choose(file.basename, file.path);
		});
	}
}

export class AddActionModal extends DashboardModal {
	private onSelect: (action: QuickAction) => void | Promise<boolean>;
	private activeTab: 'file' | 'command' = 'file';

	constructor(app: App, onSelect: (action: QuickAction) => void | Promise<boolean>) {
		super(app);
		this.onSelect = onSelect;
	}

	onOpen(): void {
		const { contentEl } = this;
		initializeDashboardModal(this, t('quickActions.addAction'));

		const tabBar = contentEl.createDiv({ cls: 'dashboard-action-tabs' });
		const fileTab = createButton(tabBar, t('quickActions.fileTab'), 'dashboard-action-tab active');
		const cmdTab = createButton(tabBar, t('quickActions.commandTab'), 'dashboard-action-tab');

		const searchWrap = contentEl.createDiv({ cls: 'dashboard-docsearch' });

		const switchTab = (tab: 'file' | 'command') => {
			this.activeTab = tab;
			fileTab.setAttribute('aria-pressed', String(tab === 'file'));
			cmdTab.setAttribute('aria-pressed', String(tab === 'command'));
			fileTab.toggleClass('active', tab === 'file');
			cmdTab.toggleClass('active', tab === 'command');
			input.value = '';
			input.dispatchEvent(new Event('input'));
			input.focus();
		};

		fileTab.addEventListener('click', () => switchTab('file'));
		cmdTab.addEventListener('click', () => switchTab('command'));

		const input = searchWrap.createEl('input', {
			cls: 'rm-input dashboard-modal-input dashboard-docsearch-input',
			attr: { type: 'search', 'aria-label': t('quickActions.searchPlaceholder'), placeholder: t('quickActions.searchPlaceholder'), autofocus: 'true' },
		});

		const resultsList = searchWrap.createDiv({ cls: 'dashboard-docsearch-results' });

		const renderResults = (query: string) => {
			const q = query.toLowerCase().trim();
			if (this.activeTab === 'file') {
				renderFileResults(this.app, resultsList, q, (name, path) => {
					void this.saveSelection(() => this.onSelect({ name, icon: 'file-text', type: 'file', target: path }));
				});
			} else {
				this.renderCommandResults(resultsList, q);
			}
		};

		resultKeys(input, resultsList, '.dashboard-docsearch-item', { onQuery: () => renderResults(input.value) });
		switchTab('file');
		createButton(contentEl, t('common.cancel'), 'dashboard-docsearch-cancel').onclick = () => this.close();
	}

	private renderCommandResults(container: HTMLElement, q: string): void {
		if (!q) {
			container.createDiv({ cls: 'dashboard-docsearch-hint', attr: { role: 'status' }, text: t('quickActions.typeToSearchCmd') });
			return;
		}
		const entries = searchCommands(this.app, q);

		if (entries.length === 0) {
			container.createDiv({ cls: 'dashboard-docsearch-hint', attr: { role: 'status' }, text: t('quickActions.noResults') });
			return;
		}

		for (const entry of entries) {
			const item = container.createDiv({ cls: 'dashboard-docsearch-item' });
			setIcon(item.createSpan({ cls: 'dashboard-docsearch-icon' }), 'terminal');
			const info = item.createDiv({ cls: 'dashboard-docsearch-info' });
			info.createEl('div', { cls: 'dashboard-docsearch-name', text: entry.name });
			info.createEl('div', { cls: 'dashboard-docsearch-path', text: entry.id });

			item.addEventListener('click', () => {
				void this.saveSelection(() => this.onSelect({ name: entry.name, icon: 'terminal', type: 'command', target: entry.id }));
			});
		}
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}

// Kept for project search modal reuse
export class DocSearchModal extends DashboardModal {
	private onSelect: (link: { name: string; path: string }) => void | Promise<boolean>;

	constructor(app: App, onSelect: (link: { name: string; path: string }) => void | Promise<boolean>, private markdownTitle?: string) {
		super(app);
		this.onSelect = onSelect;
	}

	onOpen(): void {
		const { contentEl } = this;
		initializeDashboardModal(this, this.markdownTitle ?? t('quickActions.fileTab'));

		const searchWrap = contentEl.createDiv({ cls: 'dashboard-docsearch' });
		const input = searchWrap.createEl('input', {
			cls: 'rm-input dashboard-modal-input dashboard-docsearch-input',
			attr: { type: 'search', 'aria-label': t('quickActions.searchPlaceholder'), placeholder: t('quickActions.searchPlaceholder'), autofocus: 'true' },
		});
		const resultsList = searchWrap.createDiv({ cls: 'dashboard-docsearch-results' });

		resultKeys(input, resultsList, '.dashboard-docsearch-item', { onQuery: () => {
			renderFileResults(this.app, resultsList, input.value.trim(), (name, path) => {
				void this.saveSelection(() => this.onSelect({ name, path }));
			}, !!this.markdownTitle);
		} });
		input.focus();
		createButton(contentEl, t('common.cancel'), 'dashboard-docsearch-cancel').onclick = () => this.close();
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}
