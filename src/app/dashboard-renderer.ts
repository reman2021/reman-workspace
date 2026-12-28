import { readViewPreference, saveViewPreference } from '../data/view-preferences';
import { bindFileDrop } from '../features/cards/file-drop';
import { MarkdownIndex } from '../data/markdown-index';
import { parseDocPaths } from '../core/project-links';
import { bindActionMenu, closeMenusIn } from '../ui/action-menu';
import { CardDrag } from '../ui/card-drag';
import { sectionNameTaken } from '../core/sections';
import { linkedLabel, openLinkedFile } from '../ui/open-file';
import { searchFiles } from '../utils/file-search';
import { editable, keyboardAction, resultKeys } from '../ui/keyboard';
import { addReorderHandle } from '../ui/reorder';
import { showFieldError } from '../ui/field-error';
import { createIconButton } from '../ui/icon-button';
import { bindInlineEdit } from '../ui/inline-edit';
import { isStringArray } from '../utils/validation';
import { handleAsync } from '../utils/async';
import { App, setIcon } from 'obsidian';
import type { DashboardData, DashboardColumn, DashboardCard, RenderCallbacks, DashboardSettings, CardSize } from '../core/types';
import { t } from '../core/i18n';
import { type LibraryPosition, renderLibrarySection, disposeLibraries } from '../features/library/section';
import { resolveVaultImage } from '../features/banner';
import { showConfirmDialog } from '../ui/confirm-dialog';
import { bindTracking } from '../features/tracking/live';
import { latestStreak } from '../features/tracking/service';
import { destroyTrackerChartsIn, enableHeatmapNavigation, renderTrackerBody } from '../features/tracking/render';
import { renderTaskBody } from '../features/cards/task-renderer';
import { renderMemoBody } from '../features/cards/memo-renderer';
import { closePopupsIn } from '../ui/anchored-popup';

export { renderSidebarWeekCalendar } from './sidebar-calendar';
import {
	COLLAPSED_STORAGE_KEY,
	LEGACY_COLLAPSED_STORAGE_KEY,
	SHOW_ARCHIVED_STORAGE_KEY,
	LEGACY_SHOW_ARCHIVED_STORAGE_KEY,
} from '../core/identity';
const cardGestures = new Map<HTMLElement, () => void>();

export function destroyChartsIn(container: HTMLElement): void {
	for (const [card, cancel] of cardGestures) if (container.contains(card)) cancel();
	destroyTrackerChartsIn(container);
	disposeLibraries(container);
	closeMenusIn(container);
	closePopupsIn(container);
}

const docDrag = new CardDrag<{ cardId: string; docIndex: number }>();

export function renderDashboard(
	container: HTMLElement,
	data: DashboardData,
	callbacks: RenderCallbacks,
	app: App,
	settings?: DashboardSettings,
	positions?: Map<string, LibraryPosition>,
	index = new MarkdownIndex(app),
): void {
	container.empty();
	container.addClass('dashboard-kanban');

	for (const original of data.columns) {
		const column = { ...original, cards: original.cards.filter(card => card.type !== 'weather') };
		const section = renderDashboardSection(column, callbacks, app, data, settings, positions?.get(column.name), container.ownerDocument, index);
		container.appendChild(section);
	}

	const addColBtn = container.createDiv({ cls: 'dashboard-add-section' });
	addColBtn.setText(t('renderer.addSection'));
	addColBtn.setAttribute('role', 'button');
	addColBtn.tabIndex = 0;
	addColBtn.addEventListener('keydown', event => {
		if (event.target !== addColBtn || !['Enter', ' '].includes(event.key)) return;
		event.preventDefault();
		addColBtn.click();
	});
	addColBtn.addEventListener('click', () => {
		if (addColBtn.querySelector('input')) return;
		addColBtn.removeAttribute('role');
		addColBtn.removeAttribute('tabindex');
		const reset = () => {
			addColBtn.empty();
			addColBtn.setText(t('renderer.addSection'));
			addColBtn.setAttribute('role', 'button');
			addColBtn.tabIndex = 0;
			addColBtn.focus({ preventScroll: true });
		};
		addColBtn.empty();

		let selectedType = 'projects';

		const row = addColBtn.createDiv({ cls: 'dashboard-add-section-row' });

		const input = row.createEl('input', {
			cls: 'dashboard-task-input',
			attr: { type: 'text', 'aria-label': t('renderer.sectionName'), placeholder: t('renderer.sectionName') },
		});

		const typePicker = row.createDiv({ cls: 'dashboard-section-type-picker',
			attr: { role: 'group', 'aria-label': t('renderer.sectionType') } });
		const selectType = (type: string) => {
			selectedType = type;
			typePicker.querySelectorAll<HTMLElement>('button').forEach(button => {
				const active = button.dataset.type === type;
				button.setAttribute('aria-pressed', String(active));
			});
		};
		const typeOptions = [
			{ value: 'projects', label: t('renderer.typeNotes') },
			{ value: 'todo', label: t('renderer.typeTodo') },
			{ value: 'memo', label: t('renderer.typeMemo') },
			{ value: 'library', label: t('renderer.typeLibrary') },
			{ value: 'heatmap', label: t('renderer.typeHeatmap') },
		];

		for (const opt of typeOptions) {
			const btn = typePicker.createEl('button', {
				cls: 'dashboard-section-type-btn',
				text: opt.label,
				attr: { type: 'button', 'data-type': opt.value, 'aria-pressed': String(opt.value === selectedType) },
			});
			btn.addEventListener('mousedown', (e) => {
				e.preventDefault();
			});
			btn.addEventListener('click', (e) => {
				e.preventDefault();
				e.stopPropagation();
				selectType(opt.value);
			});
		}

		const confirmBtn = createIconButton(row, 'check', t('common.save'), 'dashboard-section-confirm-btn');
		confirmBtn.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			finish();
		});

		const finish = () => {
			if (confirmBtn.disabled) return;
			const name = input.value.trim();
			if (!name) return showFieldError(input, t('field.section'), row);
			if (sectionNameTaken(data, name)) return showFieldError(input, t('sync.duplicate'), row);
			confirmBtn.disabled = true;
			input.readOnly = true;
			void callbacks.onColumnAdd(name, selectedType).then(saved => {
				confirmBtn.disabled = false;
				input.readOnly = false;
				if (saved && input.isConnected) reset();
			});
		};

		input.addEventListener('input', () => {
			const name = input.value.trim().toLowerCase();
			if (name === 'memo' || name === 'todo') selectType(name);
		});

		input.addEventListener('keydown', (ke: KeyboardEvent) => {
			if (ke.isComposing || ke.defaultPrevented) return;
			if (ke.key === 'Enter') {
				ke.preventDefault();
				finish();
			}
		});
		row.addEventListener('keydown', event => {
			if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !confirmBtn.disabled) {
				event.preventDefault();
				event.stopPropagation();
				reset();
			}
		});

		input.focus();
	});
}

function readSectionSet(app: App, key: string, legacy: string): Set<string> {
	try {
		const raw = readViewPreference(app, key, legacy);
		const values: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
		if (isStringArray(values)) return new Set(values);
	} catch {
		// 损坏的 JSON 只重置当前偏好。
		return new Set();
	}
	return new Set();
}

function getCollapsedSections(app: App): Set<string> {
	return readSectionSet(app, COLLAPSED_STORAGE_KEY, LEGACY_COLLAPSED_STORAGE_KEY);
}

function saveCollapsedSections(app: App, collapsed: Set<string>): void {
	saveViewPreference(app, COLLAPSED_STORAGE_KEY, JSON.stringify([...collapsed]));
}

function getShowArchivedSections(app: App): Set<string> {
	return readSectionSet(app, SHOW_ARCHIVED_STORAGE_KEY, LEGACY_SHOW_ARCHIVED_STORAGE_KEY);
}

function saveShowArchivedSections(app: App, sections: Set<string>): void {
	saveViewPreference(app, SHOW_ARCHIVED_STORAGE_KEY, JSON.stringify([...sections]));
}

function renderHeatmapItem(container: HTMLElement, item: import('../core/types').HeatmapItem, columnName: string, callbacks: RenderCallbacks, app: App): void {
	const el = container.createDiv({ cls: 'dashboard-heatmap-item' });
	el.dataset.heatmapId = item.id;

	// Label row
	const headerRow = el.createDiv({ cls: 'dashboard-heatmap-item-header' });
	const titleArea = headerRow.createDiv({ cls: 'dashboard-heatmap-item-title' });
	const label = item.label.trim() || item.key;
	titleArea.createSpan({ cls: 'dashboard-heatmap-item-label', text: label });
	if (label.toLowerCase() !== item.key.trim().toLowerCase()) {
		titleArea.createSpan({ cls: 'dashboard-heatmap-item-key', text: item.key });
	}

	const actions = headerRow.createDiv({ cls: 'dashboard-heatmap-item-actions' });

	const editBtn = createIconButton(actions, 'settings', t('heatmap.editItem'), 'dashboard-heatmap-item-btn');
	editBtn.setAttribute('aria-description', label);
	editBtn.addEventListener('click', (e) => {
		e.stopPropagation();
		callbacks.onHeatmapEdit(columnName, item.id);
	});

	const deleteBtn = createIconButton(actions, 'trash-2', t('heatmap.deleteItem'), 'dashboard-heatmap-item-btn dashboard-heatmap-item-btn--danger');
	deleteBtn.setAttribute('aria-description', label);
	deleteBtn.addEventListener('click', (e) => {
		e.stopPropagation();
		callbacks.onHeatmapDelete(columnName, item.id);
	});

	bindTracking(el, app, item.key, item.days, true, data => drawHeatmap(el, item, data));
}

function drawHeatmap(el: HTMLElement, item: import('../core/types').HeatmapItem, data: import('../core/types').TrackerDataPoint[]): void {
	el.querySelector('.dashboard-heatmap-item-grid')?.remove();
	el.querySelector('.dashboard-heatmap-item-stats')?.remove();
	const heatmapEl = el.createDiv({ cls: 'dashboard-heatmap-item-grid' });
	const validPoints = data.filter(p => p.value !== null);

	if (validPoints.length === 0) {
		heatmapEl.createDiv({ cls: 'dashboard-heatmap-item-no-data', text: t('heatmap.noData', { key: item.key }) });
		return;
	}

	const values = data.map(p => p.value);
	const minVal = Math.min(...values.filter((v): v is number => v !== null));
	const maxVal = Math.max(...values.filter((v): v is number => v !== null));
	const accentColor = 'var(--db-accent)';
	const range = maxVal - minVal || 1;

	const firstDate = data[0] ? new Date(data[0].date + 'T00:00:00') : new Date();
	const startDayOfWeek = firstDate.getDay();
	const mondayOffset = startDayOfWeek === 0 ? 6 : startDayOfWeek - 1;

	const weeks: (import('../core/types').TrackerDataPoint | null)[][] = [];
	let currentWeek: (import('../core/types').TrackerDataPoint | null)[] = [];
	for (let i = 0; i < mondayOffset; i++) {
		currentWeek.push(null);
	}
	for (const point of data) {
		currentWeek.push(point);
		if (currentWeek.length === 7) {
			weeks.push(currentWeek);
			currentWeek = [];
		}
	}
	if (currentWeek.length > 0) {
		weeks.push(currentWeek);
	}

	const visibleWeeks = weeks;
	const grid = heatmapEl.createDiv({ cls: 'dashboard-heatmap-item-grid-inner' });
	grid.setCssProps({ 'display': 'grid' });
	grid.setCssProps({ 'grid-template-columns': `repeat(${visibleWeeks.length}, var(--dashboard-heatmap-cell-size))` });
	grid.setCssProps({ 'grid-template-rows': 'repeat(7, var(--dashboard-heatmap-cell-size))' });
	grid.setCssProps({ 'gap': '2px' });

	for (const week of visibleWeeks) {
		for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
			const point = week[dayIdx] ?? null;
			const cell = grid.createDiv({ cls: 'dashboard-heatmap-item-cell' });
			if (point === null || point.value === null) {
				cell.addClass('dashboard-heatmap-item-cell--empty');
			} else {
				const intensity = (point.value - minVal) / range;
				cell.setCssProps({ 'background-color': item.color || accentColor });
				cell.setCssProps({ 'opacity': String(0.38 + intensity * 0.62) });
				cell.dataset.readingDay = point.date;
				cell.setAttribute('aria-label', `${point.date}: ${point.value}`);
			}
		}
	}

	enableHeatmapNavigation(grid);
	queueMicrotask(() => {
		if (heatmapEl.isConnected && !heatmapEl.dataset.scrollRestored) heatmapEl.scrollLeft = heatmapEl.scrollWidth;
	});

	// Stats row
	const statsRow = el.createDiv({ cls: 'dashboard-heatmap-item-stats' });
	const avgValue = Number((validPoints.reduce((sum, point) => sum + (point.value ?? 0), 0) / validPoints.length).toFixed(2));
	const streak = latestStreak(data);
	const completionRate = Math.round((validPoints.length / data.length) * 100);

	const currentEl = statsRow.createSpan({ cls: 'dashboard-heatmap-item-stat' });
	setIcon(currentEl.createSpan({ cls: 'dashboard-heatmap-item-stat-icon' }), 'chart-no-axes-column-increasing');
	currentEl.createSpan({ text: `${t('heatmap.current')}: ${avgValue}` });

	const streakEl = statsRow.createSpan({ cls: 'dashboard-heatmap-item-stat' });
	setIcon(streakEl.createSpan({ cls: 'dashboard-heatmap-item-stat-icon' }), 'flame');
	streakEl.createSpan({ text: t('heatmap.streak', { count: streak }) });

	const rateEl = statsRow.createSpan({ cls: 'dashboard-heatmap-item-stat' });
	setIcon(rateEl.createSpan({ cls: 'dashboard-heatmap-item-stat-icon' }), 'circle-check');
	rateEl.createSpan({ text: t('heatmap.rate', { rate: completionRate }) });
}

function revealClippedTitle(title: HTMLElement, key?: string): void {
	title.addEventListener('mouseenter', () => {
		if (title.querySelector('input')) return;
		const text = title.getText();
		if (key && key !== text) {
			title.setAttribute('aria-label', text + ' · ' + key);
		} else if (title.scrollWidth > title.clientWidth) {
			title.setAttribute('aria-label', text);
		} else title.removeAttribute('aria-label');
	});
	title.addEventListener('mouseleave', () => title.removeAttribute('aria-label'));
}

export function renderDashboardSection(originalColumn: DashboardColumn, callbacks: RenderCallbacks, app: App, data?: DashboardData, settings?: DashboardSettings, position?: LibraryPosition, doc = document, index?: MarkdownIndex): HTMLElement {
	const column = { ...originalColumn, cards: originalColumn.cards.filter(card => card.type !== 'weather') };
	const el = doc.createElement('div');
	el.addClass('dashboard-section-row');
	el.dataset.column = column.name;
	const sectionType = getSectionType(column);
	el.dataset.sectionType = sectionType;

	const collapsed = getCollapsedSections(app).has(column.name);
	if (collapsed) {
		el.addClass('dashboard-section-row--collapsed');
	}

	const header = el.createDiv({ cls: 'dashboard-section-header' });

	const titleWrap = header.createDiv({ cls: 'dashboard-section-title-wrap' });
	const toggle = createIconButton(titleWrap, 'chevron-down',
		t(collapsed ? 'ui.expandSection' : 'ui.collapseSection'), 'dashboard-section-toggle');
	toggle.setAttribute('aria-expanded', String(!collapsed));
	toggle.setAttribute('aria-description', column.name);
	const titleEl = titleWrap.createEl('h3', { text: column.name, cls: 'dashboard-section-title' });

	revealClippedTitle(titleEl);
	editable(titleEl, () => {
		titleEl.removeAttribute('aria-label');
		const currentName = titleEl.getText();
		titleEl.empty();
		const input = titleEl.createEl('input', {
			cls: 'dashboard-section-rename-input',
			attr: { type: 'text', 'aria-label': t('renderer.sectionName'), value: currentName },
		});
		input.focus();
		input.select();

		bindInlineEdit(input, save => {
			const newName = input.value.trim();
			if (save && newName && newName !== currentName) {
				if (data && sectionNameTaken(data, newName)) {
					showFieldError(input, t('sync.duplicate'));
					return false;
				}
				return callbacks.onColumnRename(column, newName);
			} else {
				titleEl.empty();
				titleEl.setText(currentName);
			}
			return;
		}, '.dashboard-section-title-wrap > .dashboard-section-title');
	});
	titleEl.setCssProps({ 'cursor': 'pointer' });

	toggle.addEventListener('click', (e) => {
		e.stopPropagation();
		const isNowCollapsed = el.hasClass('dashboard-section-row--collapsed');
		const sections = getCollapsedSections(app);
		if (isNowCollapsed) {
			el.removeClass('dashboard-section-row--collapsed');
			sections.delete(column.name);
		} else {
			el.addClass('dashboard-section-row--collapsed');
			sections.add(column.name);
		}
		toggle.setAttribute('aria-expanded', String(isNowCollapsed));
		toggle.setAttribute('aria-label', t(isNowCollapsed ? 'ui.collapseSection' : 'ui.expandSection'));
		saveCollapsedSections(app, sections);
	});

	const headerActions = header.createDiv({ cls: 'dashboard-section-header-actions' });
	const visibleCards = column.cards.filter(card => !card.archived);
	const hasTodoSources = sectionType === 'todo'
		&& Boolean(column.todoSources?.monthly.enabled || column.todoSources?.daily.enabled);
	const empty = visibleCards.length === 0 && !hasTodoSources;
	const archivedCount = sectionType === 'todo' ? column.cards.length - visibleCards.length : 0;
	const showArchived = archivedCount > 0 && getShowArchivedSections(app).has(column.name);

	if (sectionType === 'todo') {
		const sourcesBtn = createIconButton(headerActions, 'settings', t('source.configure'), 'dashboard-section-add-btn dashboard-source-configure');
		sourcesBtn.addEventListener('click', () => callbacks.onTodoSourcesConfigure(column.name));
		const templateBtn = createIconButton(headerActions, 'layout-template', t('template.addFromTemplate'), 'dashboard-section-add-btn');
		templateBtn.addEventListener('click', () => callbacks.onAddFromTemplate(column.name));

		if (archivedCount > 0) {
			const archiveToggle = createIconButton(headerActions, 'archive', t('renderer.showArchived'), 'dashboard-section-add-btn dashboard-section-archive-toggle');
			const updateToggle = (expanded: boolean) => {
				archiveToggle.setAttribute('aria-expanded', String(expanded));
				archiveToggle.setAttribute('aria-label', t(expanded ? 'renderer.hideArchived' : 'renderer.showArchived'));
				archiveToggle.toggleClass('dashboard-section-archive-toggle--active', expanded);
				archiveToggle.empty();
				setIcon(archiveToggle, expanded ? 'archive-x' : 'archive');
				archiveToggle.createSpan({ cls: 'dashboard-section-archive-count', text: String(archivedCount) });
			};
			updateToggle(showArchived);
			archiveToggle.addEventListener('click', event => {
				event.stopPropagation();
				const shown = getShowArchivedSections(app);
				const panel = el.querySelector('.dashboard-archive-panel');
				if (panel) {
					shown.delete(column.name);
					panel.remove();
				} else {
					shown.add(column.name);
					renderArchivedTodoList(el, column, callbacks);
				}
				saveShowArchivedSections(app, shown);
				updateToggle(!panel);
				el.toggleClass('dashboard-section-row--empty', !!panel && empty);
			});
		}
	}

	// Library section: render differently
	// Heatmap section: render heatmap items instead of cards
	if (sectionType === 'heatmap') {
		const isRowLayout = column.heatmapLayout === 'row';
		const layoutBtn = createIconButton(headerActions, isRowLayout ? 'list' : 'columns-3', isRowLayout ? t('heatmap.layoutColumn') : t('heatmap.layoutRow'), 'dashboard-section-add-btn');
		layoutBtn.addEventListener('click', () => {
			callbacks.onHeatmapLayoutToggle(column.name);
		});

		const addHeatmapBtn = createIconButton(headerActions, 'plus', t('heatmap.addItem'), 'dashboard-section-add-btn');
		addHeatmapBtn.addEventListener('click', () => {
			callbacks.onHeatmapAdd(column.name);
		});

		const heatmapContainer = el.createDiv({
			cls: 'dashboard-heatmap-section' + (isRowLayout ? ' dashboard-heatmap-section--row' : ' dashboard-heatmap-section--column'),
		});
		const items = column.heatmapItems ?? [];
		if (items.length === 0) el.addClass('dashboard-section-row--empty');
		for (const item of items) {
			renderHeatmapItem(heatmapContainer, item, column.name, callbacks, app);
		}
		return el;
	}

	if (sectionType === 'library') {
		renderLibrarySection(el, column, app, (config) => {
			callbacks.onLibraryConfigChange(column.name, config);
		}, position, index);
		return el;
	}

	const addCardBtn = createIconButton(headerActions, 'plus', t('renderer.addCardTo'), 'dashboard-section-add-btn');
	addCardBtn.addEventListener('click', handleAsync(async () => callbacks.onCardAdd(column.name)));

	const cardsContainer = el.createDiv({ cls: 'dashboard-section-cards' });
	if (sectionType === 'todo') callbacks.onTodoSourcesMount(cardsContainer, column);

	for (const card of visibleCards) {
		cardsContainer.appendChild(renderCard(card, column.name, sectionType, callbacks, app, data,
			settings, sectionType === 'memo' && visibleCards.length > 1, doc));
	}

	if (showArchived) {
		renderArchivedTodoList(el, column, callbacks);
	}
	if (empty && !showArchived) {
		el.addClass('dashboard-section-row--empty');
	}

	return el;
}

function renderArchivedTodoList(container: HTMLElement, column: DashboardColumn, callbacks: RenderCallbacks): void {
	const archivedCards = column.cards
		.filter(card => card.archived)
		.sort((a, b) => (b.archivedAt || '').localeCompare(a.archivedAt || ''));
	if (archivedCards.length === 0) return;

	const archivePanel = container.createDiv({ cls: 'dashboard-archive-panel' });
	archivePanel.createDiv({ cls: 'dashboard-archive-panel-title', text: t('renderer.archivedCards') });

	const list = archivePanel.createDiv({ cls: 'dashboard-archive-list' });
	for (const card of archivedCards) {
		const row = list.createDiv({ cls: 'dashboard-archive-row' });
		const main = row.createDiv({ cls: 'dashboard-archive-row-main' });
		main.createDiv({ cls: 'dashboard-archive-row-title', text: card.title });
		const meta = main.createDiv({ cls: 'dashboard-archive-row-meta' });
		meta.createSpan({ text: card.archivedAt ? `${t('renderer.archivedAt')} ${card.archivedAt}` : t('renderer.archivedAtUnknown') });
		if (card.tasks.length > 0) {
			meta.createSpan({ text: `${card.tasks.filter(task => task.checked).length}/${card.tasks.length}` });
		}

		const actions = row.createDiv({ cls: 'dashboard-archive-row-actions' });
		const restoreBtn = createIconButton(actions, 'undo-2', t('renderer.restoreCard'), 'dashboard-card-btn dashboard-card-btn--restore');
		restoreBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			callbacks.onCardRestore(card.id);
		});

		const deleteBtn = createIconButton(actions, 'trash-2', t('renderer.deleteCard'), 'dashboard-card-btn dashboard-card-btn--danger');
		deleteBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			callbacks.onCardDelete(card.id);
		});
	}
}

function attachMemoCardReorder(
	handle: HTMLButtonElement,
	cardEl: HTMLElement,
	columnName: string,
	callbacks: RenderCallbacks,
): void {
	let activePointerId: number | null = null;
	let cardsContainer: HTMLElement | null = null;
	let dropTarget: { cardId: string; position: 'before' | 'after' } | null = null;
	let lastClientX = 0;
	let lastClientY = 0;
	let autoScrollDirection = 0;
	let autoScrollFrame: number | null = null;
	const win = cardEl.ownerDocument.defaultView ?? window;
	const indicator = cardEl.ownerDocument.createElement('div');
	indicator.addClass('dashboard-card-drop-indicator');

	const clearDropTarget = () => {
		dropTarget = null;
		indicator.remove();
	};

	const updateDropTarget = (clientX: number, clientY: number) => {
		if (!cardsContainer) return;
		const containerRect = cardsContainer.getBoundingClientRect();
		if (clientX < containerRect.left || clientX > containerRect.right
			|| clientY < containerRect.top || clientY > containerRect.bottom) {
			clearDropTarget();
			return;
		}

		const candidates = Array.from(cardsContainer.querySelectorAll<HTMLElement>(':scope > .dashboard-card'))
			.filter(candidate => candidate !== cardEl);
		if (candidates.length === 0) {
			clearDropTarget();
			return;
		}

		let target = candidates[candidates.length - 1]!;
		let position: 'before' | 'after' = 'after';
		for (const candidate of candidates) {
			const rect = candidate.getBoundingClientRect();
			if (clientX < rect.left + rect.width / 2) {
				target = candidate;
				position = 'before';
				break;
			}
		}

		const targetCardId = target.dataset.cardId;
		if (!targetCardId) {
			clearDropTarget();
			return;
		}
		dropTarget = { cardId: targetCardId, position };
		indicator.setCssProps({
			'left': `${position === 'before' ? target.offsetLeft : target.offsetLeft + target.offsetWidth}px`,
		});
		cardsContainer.appendChild(indicator);
	};

	const stopAutoScroll = () => {
		autoScrollDirection = 0;
		if (autoScrollFrame !== null) {
			win.cancelAnimationFrame(autoScrollFrame);
			autoScrollFrame = null;
		}
	};

	const autoScroll = () => {
		autoScrollFrame = null;
		if (activePointerId === null || !cardsContainer || autoScrollDirection === 0) return;
		const previousScroll = cardsContainer.scrollLeft;
		cardsContainer.scrollLeft += autoScrollDirection * 10;
		updateDropTarget(lastClientX, lastClientY);
		if (cardsContainer.scrollLeft === previousScroll) {
			autoScrollDirection = 0;
			return;
		}
		autoScrollFrame = win.requestAnimationFrame(autoScroll);
	};

	const updateAutoScroll = (clientX: number) => {
		if (!cardsContainer) return;
		const rect = cardsContainer.getBoundingClientRect();
		const edge = Math.min(40, rect.width / 4);
		const direction = clientX < rect.left + edge ? -1 : clientX > rect.right - edge ? 1 : 0;
		if (direction === autoScrollDirection) return;
		stopAutoScroll();
		autoScrollDirection = direction;
		if (direction !== 0) autoScrollFrame = win.requestAnimationFrame(autoScroll);
	};

	const finish = (commit: boolean) => {
		if (activePointerId === null) return;
		const pointerId = activePointerId;
		const target = dropTarget;
		activePointerId = null;
		cardGestures.delete(cardEl);
		stopAutoScroll();
		clearDropTarget();
		cardEl.removeClass('dashboard-card--dragging');
		handle.removeClass('dashboard-card-reorder-handle--dragging');
		try {
			if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
		} catch {
			// Pointer capture is best-effort for synthetic and host-translated events.
		}
		cardsContainer = null;
		if (commit && target) callbacks.onCardReorder(columnName, cardEl.dataset.cardId!, target.cardId, target.position);
	};

	handle.addEventListener('pointerdown', (event) => {
		if (activePointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
		const parent = cardEl.parentElement;
		if (!parent || !parent.hasClass('dashboard-section-cards')) return;
		event.preventDefault();
		event.stopPropagation();
		cardsContainer = parent;
		handle.focus({ preventScroll: true });
		cardGestures.get(cardEl)?.();
		cardGestures.set(cardEl, () => finish(false));
		activePointerId = event.pointerId;
		lastClientX = event.clientX;
		lastClientY = event.clientY;
		cardEl.addClass('dashboard-card--dragging');
		handle.addClass('dashboard-card-reorder-handle--dragging');
		try {
			handle.setPointerCapture(event.pointerId);
		} catch {
			// Synthetic pointer events may not have an active capture target.
		}
	});
	handle.addEventListener('pointermove', (event) => {
		if (event.pointerId !== activePointerId) return;
		event.preventDefault();
		lastClientX = event.clientX;
		lastClientY = event.clientY;
		updateDropTarget(event.clientX, event.clientY);
		updateAutoScroll(event.clientX);
	});
	handle.addEventListener('pointerup', (event) => {
		if (event.pointerId !== activePointerId) return;
		event.preventDefault();
		event.stopPropagation();
		finish(true);
	});
	handle.addEventListener('pointercancel', () => finish(false));
	handle.addEventListener('lostpointercapture', () => finish(false));
	handle.addEventListener('touchstart', event => event.stopPropagation(), { passive: true });
	handle.addEventListener('click', (event) => {
		event.preventDefault();
		event.stopPropagation();
	});
	handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
	handle.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && activePointerId !== null) {
			event.preventDefault();
			event.stopPropagation();
			finish(false);
			return;
		}
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		const sibling = event.key === 'ArrowLeft' ? cardEl.previousElementSibling : cardEl.nextElementSibling;
		if (!(sibling instanceof win.HTMLElement) || !sibling.hasClass('dashboard-card') || !sibling.dataset.cardId) return;
		event.preventDefault();
		event.stopPropagation();
		const root = cardEl.closest('.reman-workspace-root');
		callbacks.onCardReorder(
			columnName,
			cardEl.dataset.cardId!,
			sibling.dataset.cardId,
			event.key === 'ArrowLeft' ? 'before' : 'after',
		);
		Array.from(root?.querySelectorAll<HTMLElement>('.dashboard-card') ?? [])
			.find(el => el.dataset.cardId === cardEl.dataset.cardId)
			?.querySelector<HTMLElement>('.dashboard-card-reorder-handle')?.focus();
	});
}

export function renderCard(card: DashboardCard, columnName: string, sectionType: string, callbacks: RenderCallbacks,
	app: App, data?: DashboardData, settings?: DashboardSettings, canReorder = false, doc = document): HTMLElement {
	const el = doc.createElement('div');
	try {
		return buildCard(el, card, columnName, sectionType, callbacks, app, data, settings, canReorder);
	} catch {
		destroyChartsIn(el);
		const fallback = doc.createElement('div');
		fallback.addClass('dashboard-card', 'dashboard-card--error');
		fallback.dataset.cardId = card.id;
		fallback.createDiv({ cls: 'dashboard-field-error', text: t('renderer.cardFailed'), attr: { role: 'alert' } });
		const retry = fallback.createEl('button', { text: t('renderer.retry'), attr: { type: 'button' } });
		retry.addEventListener('click', () => {
			const replacement = renderCard(card, columnName, sectionType, callbacks, app, data, settings, canReorder, doc);
			fallback.replaceWith(replacement);
			replacement.querySelector<HTMLElement>('button:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true });
		});
		return fallback;
	}
}

function buildCard(el: HTMLElement, card: DashboardCard, columnName: string, sectionType: string, callbacks: RenderCallbacks,
	app: App, data?: DashboardData, settings?: DashboardSettings, canReorder = false): HTMLElement {
	el.addClass('dashboard-card', `dashboard-card--${card.type}`);
	el.dataset.cardId = card.id;
	el.dataset.cardType = card.type;
	if (card.archived) el.dataset.archived = 'true';
	el.setAttribute('role', 'article');

	if (card.color) {
		el.dataset.hasColor = 'true';
		el.style.setProperty('--db-card-accent', card.color);
	}

	const isMemo = sectionType === 'memo';
	const isTask = card.type === 'task' || sectionType === 'todo';
	const isTracker = card.type === 'tracker';
	const isWidget = isTracker;
	const isProjectLike = !isMemo && !isTask && !isWidget;
	const isDashboardSection = sectionType === 'dashboard';
	if (!isWidget && !card.archived && card.type !== 'weather') {
		const kind = isTask ? 'todo' : isMemo ? 'memo' : 'project';
		bindFileDrop(el, app, paths => callbacks.onFileDrop(card, kind, paths));
	}
	const showCover = isProjectLike && !isDashboardSection && Boolean(card.coverImage.trim());

	if (showCover) {
		el.addClass('dashboard-card--cover');
	}

	if (card.coverImage && showCover) {
		const resolved = resolveVaultImage(app, card.coverImage);
		if (resolved) {
			const cover = el.createDiv({ cls: 'dashboard-project-cover' });
			cover.setCssProps({ 'background-image': `url("${resolved}")` });
		} else {
			el.createDiv({ cls: 'dashboard-project-cover dashboard-project-cover--default' });
		}
	}

	const header = el.createDiv({ cls: 'dashboard-card-header' });

	if (canReorder) {
		const reorderHandle = createIconButton(header, 'grip-vertical', t('renderer.reorderCard'), 'dashboard-card-reorder-handle');
		attachMemoCardReorder(reorderHandle, el, columnName, callbacks);
	}

	const titleEl = header.createEl('h4', { text: card.title, cls: 'dashboard-card-title' });

	titleEl.id = 'db-card-' + crypto.randomUUID();
	el.setAttribute('aria-labelledby', titleEl.id);

	const skipEditBtn = isMemo || isTask || (isWidget && isDashboardSection);

	revealClippedTitle(titleEl, card.trackerConfig?.key);
	editable(titleEl, () => {
		titleEl.removeAttribute('aria-label');
		const currentTitle = titleEl.getText();
		titleEl.empty();
		const input = titleEl.createEl('input', {
			cls: 'dashboard-title-edit-input',
			attr: { type: 'text', 'aria-label': t('cardEdit.titleLabel'), value: currentTitle },
		});
		input.focus();
		input.select();

		bindInlineEdit(input, save => {
			const newTitle = input.value.trim();
			if (save && newTitle && newTitle !== currentTitle) {
				return callbacks.onCardTitleEdit(card, newTitle);
			} else {
				titleEl.empty();
				titleEl.setText(currentTitle);
			}
			return;
		}, '.dashboard-card-title');
	});
	titleEl.setCssProps({ 'cursor': 'pointer' });

	const actions = header.createDiv({ cls: 'dashboard-card-actions' });

	// Dashboard grid layout for widget cards
	if (isWidget && isDashboardSection) {
		const currentSize: CardSize = card.size || 'M';
		const sizeToGrid: Record<CardSize, { cols: number; rows: number }> = {
			S: { cols: 1, rows: 1 },
			M: { cols: 2, rows: 1 },
			L: { cols: 2, rows: 2 },
		};
		const grid = sizeToGrid[currentSize];
		el.setCssProps({ 'grid-column': `span ${grid.cols}` });
		el.setCssProps({ 'grid-row': `span ${grid.rows}` });

		// Size selector button for dashboard widgets only
		const sizeBtn = actions.createEl('button', {
			cls: 'dashboard-card-btn dashboard-card-btn--size',
			attr: { 'aria-label': t('ui.cardSize') },
		});
		sizeBtn.setText(t('widget.size' + currentSize));
		sizeBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			const sizes: CardSize[] = ['S', 'M', 'L'];
			const nextIdx = (sizes.indexOf(currentSize) + 1) % sizes.length;
			const nextSize = sizes[nextIdx]!;
			callbacks.onCardSizeChange(card.id, nextSize);
		});
	}

	const more = createIconButton(actions, 'ellipsis', t('actions.more'), 'dashboard-card-btn dashboard-card-more');
	const color = () => {
		actions.querySelector('input[type=color]')?.remove();
		const input = actions.createEl('input', { type: 'color' });
		input.hidden = true;
		input.value = card.color || '#f59e0b';
		input.onchange = () => {
			if (input.value !== card.color) callbacks.onMemoColorChange(card, input.value);
			input.remove();
		};
		input.oncancel = () => input.remove();
		input.click();
	};
	bindActionMenu(more, () => {
		const commands = [];
		if (isMemo && (card.type === 'generic' || card.type === 'note') || isWidget) {
			commands.push({ label: t('renderer.setMemoColor'), run: color });
		}
		if (!skipEditBtn) commands.push({ label: t('renderer.editCard'), run: () => callbacks.onCardEdit(card) });
		if (isTask) commands.push({ label: t('renderer.archiveCard'), run: () => callbacks.onCardArchive(card.id) });
		const widths = isWidget ? [] : [0, isMemo ? 160 : 200, 300, 400, 500].map(width => ({
			label: width ? t('actions.width', { n: width }) : t('actions.auto'),
			checked: (card.width || 0) === width,
			run: () => { if (card.width !== width) callbacks.onCardWidthChange(card.id, width); },
		}));
		return [commands, widths, [{ label: t('renderer.deleteCard'), run: () => callbacks.onCardDelete(card.id) }]];
	});

	const body = el.createDiv({ cls: 'dashboard-card-body' });

	// When this is a project-like card, allow dropping docs onto the card body
	if (isProjectLike) {
		body.addEventListener('dragover', (e) => {
			const docDragSource = docDrag.get(e);
			if (!docDragSource) return;
			if (docDragSource.cardId === card.id) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			body.addClass('dashboard-card-body--doc-drop');
		});

		body.addEventListener('dragleave', (e) => {
			if (!body.contains(e.relatedTarget as Node)) {
				body.removeClass('dashboard-card-body--doc-drop');
			}
		});

		body.addEventListener('drop', (e) => {
			body.removeClass('dashboard-card-body--doc-drop');
			const docDragSource = docDrag.get(e);
			if (!docDragSource) return;
			if (docDragSource.cardId === card.id) return;
			if (e.defaultPrevented) return;
			e.preventDefault();
			const destIndex = parseDocPaths(card.body).length;
			callbacks.onDocMoveToCard(docDragSource.cardId, docDragSource.docIndex, card.id, destIndex);
		});
	}

	renderCardBody(body, card, columnName, sectionType, callbacks, app, data, settings);

	if (card.dueDate) {
		const due = el.createDiv({ cls: 'dashboard-card-due' });
		due.createSpan({ text: card.dueDate });
	}

	// Dashboard grid layout for widget cards (styles only, button already created above)
	if (isWidget && isDashboardSection) {
		// grid styles already set above when creating the size button
	} else if (isMemo || isTask || isProjectLike) {
		const minW = isMemo ? 160 : 200;
		const maxW = 600;
		if (card.width > 0) {
			const w = Math.max(minW, Math.min(isMemo ? maxW : 500, card.width));
			el.setCssProps({ 'flex': `0 0 ${w}px` });
			el.setCssProps({ 'min-width': `${w}px` });
			el.setCssProps({ 'max-width': `${w}px` });
		}
		const handle = el.createDiv({ cls: 'dashboard-card-resize-handle' });
		handle.addEventListener('mousedown', (e) => {
			e.preventDefault();
			e.stopPropagation();
			const startX = e.clientX;
			const startWidth = el.offsetWidth;
			cardGestures.get(el)?.();
			const doc = el.ownerDocument;
			el.addClass('dashboard-card--resizing');

			const onMove = (ev: MouseEvent) => {
				const delta = ev.clientX - startX;
				const newWidth = Math.max(minW, Math.min(maxW, startWidth + delta));
				el.setCssProps({ 'flex': `0 0 ${newWidth}px` });
				el.setCssProps({ 'min-width': `${newWidth}px` });
				el.setCssProps({ 'max-width': `${newWidth}px` });
			};

			const cancel = () => {
				doc.removeEventListener('mousemove', onMove);
				doc.removeEventListener('mouseup', onUp);
				cardGestures.delete(el);
				el.removeClass('dashboard-card--resizing');
			};
			const onUp = (ev: MouseEvent) => {
				cancel();
				const finalWidth = Math.max(minW, Math.min(maxW, startWidth + (ev.clientX - startX)));
				if (finalWidth !== card.width) {
					callbacks.onCardWidthChange(card.id, finalWidth);
				}
			};

			cardGestures.set(el, cancel);
			doc.addEventListener('mousemove', onMove);
			doc.addEventListener('mouseup', onUp);
		});
	}

	return el;
}

function renderCardBody(container: HTMLElement, card: DashboardCard, columnName: string, sectionType: string, callbacks: RenderCallbacks, app: App, data?: DashboardData, settings?: DashboardSettings): void {
	if (card.type === 'weather') {

		return;
	}

	if (card.type === 'tracker') {
		renderTrackerBody(container, card, app, settings);
		return;
	}

	const isMemo = sectionType === 'memo';
	const isTaskCard = card.type === 'task' || sectionType === 'todo';

	if (isTaskCard) {
		renderTaskBody(container, card, callbacks, app);
		return;
	}

	if (isMemo) {
		renderMemoBody(container, card, callbacks, app);
		return;
	}

	// All non-memo, non-task cards render as project body
	renderProjectBody(container, card, callbacks, app);
}

function renderProjectBody(container: HTMLElement, card: DashboardCard, callbacks: RenderCallbacks, app: App): void {

		const docPaths = parseDocPaths(card.body);

		const docList = container.createDiv({ cls: 'dashboard-project-docs' });
		docList.dataset.cardId = card.id;

		// Empty list drop target so docs can be dragged in
		docList.addEventListener('dragover', (e) => {
			const docDragSource = docDrag.get(e);
			if (!docDragSource) return;
			if (docDragSource.cardId === card.id) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			docList.addClass('dashboard-project-docs--drop-target');
		});

		docList.addEventListener('dragleave', (e) => {
			if (!docList.contains(e.relatedTarget as Node)) {
				docList.removeClass('dashboard-project-docs--drop-target');
			}
		});

		docList.addEventListener('drop', (e) => {
			e.preventDefault();
			docList.removeClass('dashboard-project-docs--drop-target');
			const docDragSource = docDrag.get(e);
			if (!docDragSource) return;
			if (docDragSource.cardId === card.id) return;
			const destIndex = docPaths.length;
			callbacks.onDocMoveToCard(docDragSource.cardId, docDragSource.docIndex, card.id, destIndex);
		});

		if (docPaths.length > 0) {

			docPaths.forEach((docPath, idx) => {
				const docItem = docList.createDiv({ cls: 'dashboard-project-doc-item' });
				docItem.setAttribute('draggable', 'true');
				docItem.dataset.docIndex = String(idx);
				docItem.dataset.docPath = docPath;
				const docName = docItem.createSpan({ text: linkedLabel(docPath, docPaths), cls: 'dashboard-project-doc-name' });
				keyboardAction(docName, 'link');

				const removeBtn = createIconButton(docItem, 'x', t('actions.unlink'), 'dashboard-project-doc-remove');
				removeBtn.addEventListener('click', handleAsync(async (e: MouseEvent) => {
					e.stopPropagation();
					const currentPaths = parseDocPaths(card.body);
					const newPaths = currentPaths.filter((_, i) => i !== idx);
					await showConfirmDialog(app, {
						source: docItem,
						title: t('actions.unlink'), confirmText: t('actions.unlink'), danger: false,
						message: t('actions.unlinkDoc', { name: docPath }),
						commit: () => callbacks.onProjectDocsUpdate(card, newPaths),
					});
				}));

				docItem.addEventListener('click', (e) => {
					if ((e.target as HTMLElement).tagName === 'BUTTON') return;
					void openLinkedFile(app, docPath, docName);
				});

				addReorderHandle(docItem, {
					list: '.dashboard-project-docs', row: '.dashboard-project-doc-item',
					removeLabel: t('actions.unlink'), remove: () => removeBtn.click(),
					move: (to, id) => {
						if (id && id !== card.id) callbacks.onDocMoveToCard(card.id, idx, id, to);
						else callbacks.onProjectDocsReorder(card.id, idx, to);
					},
				});

				docItem.addEventListener('dragstart', (e) => {
					e.stopPropagation();
					docDrag.start(docItem, { cardId: card.id, docIndex: idx });
					docItem.addClass('dashboard-task-item--dragging');
					if (e.dataTransfer) {
						e.dataTransfer.effectAllowed = 'move';
						e.dataTransfer.setData('text/plain', String(idx));
					}
				});

				docItem.addEventListener('dragend', () => {
					docItem.removeClass('dashboard-task-item--dragging');
					docItem.closest('.reman-workspace-root')?.querySelectorAll('.dashboard-task-item--drag-over').forEach(el => {
						(el as HTMLElement).removeClass('dashboard-task-item--drag-over');
					});
					docDrag.end(docItem);
				});

				docItem.addEventListener('dragover', (e) => {
					e.preventDefault();
					e.stopPropagation();
					const docDragSource = docDrag.get(e);
					if (!docDragSource) return;
					if (docDragSource.cardId === card.id && docDragSource.docIndex === idx) return;
					if (e.dataTransfer) {
						e.dataTransfer.dropEffect = 'move';
					}
					docItem.closest('.reman-workspace-root')?.querySelectorAll('.dashboard-task-item--drag-over').forEach(el => {
						(el as HTMLElement).removeClass('dashboard-task-item--drag-over');
					});
					docItem.addClass('dashboard-task-item--drag-over');
				});

				docItem.addEventListener('dragleave', () => {
					docItem.removeClass('dashboard-task-item--drag-over');
				});

				docItem.addEventListener('drop', (e) => {
					e.preventDefault();
					e.stopPropagation();
					docItem.removeClass('dashboard-task-item--drag-over');
					const docDragSource = docDrag.get(e);
					if (!docDragSource) return;
					if (docDragSource.cardId === card.id && docDragSource.docIndex === idx) return;

					if (docDragSource.cardId === card.id) {
						callbacks.onProjectDocsReorder(card.id, docDragSource.docIndex, idx);
					} else {
						callbacks.onDocMoveToCard(docDragSource.cardId, docDragSource.docIndex, card.id, idx);
					}
				});
			});
		}

		const addDocRow = container.createDiv({ cls: 'dashboard-project-add-doc' });
		const docInput = addDocRow.createEl('input', {
			cls: 'dashboard-task-input',
			attr: { type: 'text', 'aria-label': t('ui.addDoc'), placeholder: t('renderer.addDocument') },
		});

		const docResults = addDocRow.createDiv({ cls: 'dashboard-project-doc-results' });

		const results = resultKeys(docInput, docResults, '.dashboard-project-doc-result', { inline: true, onQuery: () => {
			if (!docInput.value.trim()) return;
			const files = searchFiles(app.vault.getFiles(), docInput.value, 50, new Set(parseDocPaths(card.body)));
			if (!files.length) docResults.createDiv({ text: t('search.empty'), attr: { role: 'status' } });
			for (const file of files) {
				const item = docResults.createDiv({ cls: 'dashboard-project-doc-result' });
				item.createDiv({ text: file.basename });
				item.createEl('small', { text: file.path });
				item.addEventListener('click', () => {
					const paths = parseDocPaths(card.body);
					if (!app.vault.getFileByPath(file.path) || paths.includes(file.path)) return;
					results.close();
					void callbacks.onProjectDocsUpdate(card, [...paths, file.path]);
				});
			}
		} });
		docInput.addEventListener('focus', results.query);
	}

function getSectionType(column: DashboardColumn): string {
	if (column.sectionType) return column.sectionType === 'notes' ? 'projects' : column.sectionType;
	const lower = column.name.toLowerCase();
	if (lower === 'memo') return 'memo';
	if (lower === 'todo') return 'todo';
	if (lower === 'projects') return 'projects';
	if (lower === 'notes') return 'projects';
	if (lower === 'dashboard') return 'dashboard';
	if (lower === 'library') return 'library';
	if (lower === 'heatmap') return 'heatmap';
	if (column.cards.length > 0) {
		const types = new Set(column.cards.map(c => c.type));
		const dashboardTypes = new Set(['chart', 'weather', 'tracker']);
		if ([...types].every(t => dashboardTypes.has(t)) && types.size > 0) return 'dashboard';
		if (types.has('task') && types.size === 1) return 'todo';
		if (types.has('task') && !types.has('project')) return 'todo';
		if (types.has('project') && types.size === 1) return 'projects';
		if (types.has('generic') && !types.has('project') && !types.has('task')) return 'memo';
	}
	return 'projects';
}
