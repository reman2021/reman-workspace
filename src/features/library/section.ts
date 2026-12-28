import { MarkdownIndex } from '../../data/markdown-index';
import { bindFileLink, renderFileItems, setFileName, type PageFile } from './items';
import { isProtectedHome } from '../../data/home-protection';
import { scrollBehavior } from '../../ui/motion';
import { bindActionMenu } from '../../ui/action-menu';
import { dayKey } from '../../utils/calendar-day';
import { startCellEdit } from './cell-edit';
import { createButton, createDataTable, createSearchInput } from '@reman/obsidian-ui';
import { containTab, editable } from '../../ui/keyboard';
import { formatValue } from '../../utils/value';
import { createIconButton } from '../../ui/icon-button';
import { App, setIcon } from 'obsidian';
import type { LibraryConfig, PropertyFilter, LibraryViewMode } from '../../core/types';
import { t } from '../../core/i18n';
import { inheritDashboardThemeVars } from '../../ui/theme';
import { attachPopup, closePopupsIn } from '../../ui/anchored-popup';
import { showCalendarPopup } from './calendar-popup';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, formatDate, LibraryQuery } from './query';
import { resolveTableColumns } from './table-columns';

const libraries = new WeakMap<HTMLElement, { refresh(paths?: ReadonlySet<string>, rollover?: boolean): void; dispose(): void }>();

export function refreshLibraries(root: HTMLElement, paths?: ReadonlySet<string>, rollover = false): void {
	for (const section of Array.from(root.querySelectorAll<HTMLElement>('.dashboard-library-content'))) libraries.get(section)?.refresh(paths, rollover);
}

export function disposeLibraries(root: HTMLElement): void {
	for (const section of Array.from(root.querySelectorAll<HTMLElement>('.dashboard-library-content'))) {
		libraries.get(section)?.dispose();
		libraries.delete(section);
	}
}

export interface LibraryPosition {
	search: string;
	page: number;
}

export function libraryPosition(section: HTMLElement): LibraryPosition {
	return {
		search: section.querySelector<HTMLInputElement>('.dashboard-library-search')?.value ?? '',
		page: Number(section.querySelector('[aria-current=page]')?.textContent) || 1,
	};
}

export function renderLibrarySection(
	el: HTMLElement,
	column: { name: string; color: string; libraryConfig?: LibraryConfig },
	app: App,
	onConfigChange: (config: LibraryConfig) => void,
	position?: LibraryPosition,
	index = new MarkdownIndex(app),
): void {
	const config = structuredClone(column.libraryConfig) ?? {
		filters: [] as PropertyFilter[],
		viewMode: 'grid' as LibraryViewMode,
		sortBy: 'modified',
		sortDesc: true,
	};

	const sectionContent = el.createDiv({ cls: 'dashboard-library-content' });

	// Toolbar
	const toolbar = sectionContent.createDiv({ cls: 'dashboard-library-toolbar' });

	// Search
	const searchControl = createSearchInput(toolbar, {
		cls: 'dashboard-library-search', label: t('library.searchPlaceholder'),
		value: position?.search ?? '', delay: 200,
		onSearch: () => {
			if (!searchInput.isConnected) return;
			currentPage = 1;
			renderContent(config);
		},
	});
	const searchInput = searchControl.input;

	const applyOptions = (patch: Partial<LibraryConfig>) => {
		Object.assign(config, patch);
		currentPage = 1;
		renderContent(config);
		onConfigChange({ ...config });
	};
	const modes: LibraryViewMode[] = ['grid', 'list', 'table', 'kanban'];
	const modeName = (mode: LibraryViewMode) => t('library.view' + mode.charAt(0).toUpperCase() + mode.slice(1));
	const view = createButton(toolbar, '', 'dashboard-library-view-btn');
	const updateMode = () => {
		view.dataset.viewMode = config.viewMode;
		view.setText(modeName(config.viewMode));
		setIcon(view.createSpan({ attr: { 'aria-hidden': 'true' } }), 'chevron-down');
	};
	updateMode();
	bindActionMenu(view, () => [modes.map(mode => ({
		label: modeName(mode), checked: mode === config.viewMode,
		run: () => {
			if (mode === config.viewMode) return;
			applyOptions({ viewMode: mode });
			updateMode();
		},
	}))]);

	// Quick date filter button
	const filterBtn = createIconButton(toolbar, 'filter', t('library.quickFilter'), 'dashboard-library-filter-btn');
	filterBtn.setAttribute('aria-haspopup', 'dialog');
	filterBtn.setAttribute('aria-expanded', 'false');

	// Filter tag
	const filterTag = toolbar.createDiv({ cls: 'dashboard-library-filter-tags' });

	// Quick date filter state (separate from config.filters)
	let quickProp: 'created' | 'modified' = config.quickDateFilter?.property ?? 'created';
	let quickStart = config.quickDateFilter?.start ?? '';
	let quickEnd = config.quickDateFilter?.end ?? '';

	// Popup
	let filterPopup: HTMLElement | null = null;
	let detachFilter: (() => void) | undefined;

	function applyQuickFilter(): void {
		config.quickDateFilter = (quickStart || quickEnd) ? { property: quickProp, start: quickStart, end: quickEnd } : undefined;
		onConfigChange({ ...config });
		currentPage = 1;
		renderContent(config);
		renderFilterTag();
		updateFilterBtnState();
	}

	function openPopup(): void {
		closePopup();
		filterPopup = filterBtn.ownerDocument.body.createDiv({ cls: 'dashboard-library-filter-popup',
			attr: { role: 'dialog', 'aria-label': t('library.quickFilter') } });

		inheritDashboardThemeVars(filterPopup, filterBtn);
		containTab(filterPopup);

		// Property selector
		const propRow = filterPopup.createDiv({ cls: 'dashboard-library-quickfilter-row' });
		propRow.createDiv({ cls: 'dashboard-library-quickfilter-label', text: t('library.filterProperty') });
		const propSelect = propRow.createEl('select', { cls: 'dashboard-library-filter-popup-prop', attr: { 'aria-label': t('library.filterProperty') } });
		propSelect.createEl('option', { text: t('library.created'), attr: { value: 'created' } });
		propSelect.createEl('option', { text: t('library.modified'), attr: { value: 'modified' } });
		propSelect.value = quickProp;
		propSelect.addEventListener('change', () => {
			quickProp = propSelect.value as 'created' | 'modified';
			if (quickStart || quickEnd) applyQuickFilter();
		});

		const ranges = filterPopup.createDiv('dashboard-library-presets');
		for (const preset of ['calendar.today', 'library.week', 'library.month']) {
			createButton(ranges, t(preset)).onclick = () => {
				const start = new Date();
				const end = new Date(start);
				if (preset === 'library.week') {
					start.setDate(start.getDate() - (start.getDay() + 6) % 7);
					end.setTime(start.getTime());
					end.setDate(start.getDate() + 6);
				} else if (preset === 'library.month') {
					start.setDate(1);
					end.setMonth(start.getMonth() + 1, 0);
				}
				quickStart = dayKey(start);
				quickEnd = dayKey(end);
				updateDates();
				applyQuickFilter();
				closePopup();
				filterBtn.focus({ preventScroll: true });
			};
		}

		// Date range
		const dateRow = filterPopup.createDiv({ cls: 'dashboard-library-quickfilter-row' });
		dateRow.createDiv({ cls: 'dashboard-library-quickfilter-label', text: t('library.filterDateRange') });
		const dateWrap = dateRow.createDiv({ cls: 'dashboard-library-filter-popup-dates' });
		const startBtn = createButton(dateWrap, '', 'dashboard-library-filter-date-btn');
		const endBtn = createButton(dateWrap, '', 'dashboard-library-filter-date-btn');
		const clearBtn = createButton(filterPopup, t('library.clearDate'), 'dashboard-library-filter-popup-clear');
		const updateDates = () => {
			for (const [button, value, label] of [
				[startBtn, quickStart, t('library.dateStart')],
				[endBtn, quickEnd, t('library.dateEnd')],
			] as const) {
				button.setText(value || label);
				button.toggleClass('has-value', !!value);
				button.setAttribute('aria-label', value ? label + ' ' + value : label);
			}
			clearBtn.hidden = !quickStart && !quickEnd;
		};
		updateDates();
		startBtn.onclick = () => showCalendarPopup(startBtn, quickStart, date => {
			quickStart = date;
			updateDates();
			applyQuickFilter();
		}, { max: quickEnd });
		endBtn.onclick = () => showCalendarPopup(endBtn, quickEnd, date => {
			quickEnd = date;
			updateDates();
			applyQuickFilter();
		}, { min: quickStart });
		clearBtn.onclick = clearDates;
		detachFilter = attachPopup(filterBtn, filterPopup, closePopup);
		filterBtn.setAttribute('aria-expanded', 'true');
		propSelect.focus({ preventScroll: true });
	}

	function closePopup(): void {
		filterBtn.setAttribute('aria-expanded', 'false');
		detachFilter?.();
		detachFilter = undefined;
		if (filterPopup) closePopupsIn(filterPopup);
		if (filterPopup) {
			filterPopup.remove();
			filterPopup = null;
		}
	}

	function renderFilterTag(): void {
		filterTag.empty();
		if (!quickStart && !quickEnd) return;
		const start = quickStart || '...';
		const end = quickEnd || '...';
		const tag = filterTag.createDiv({
			cls: 'dashboard-library-filter-tag',
			text: `${t('library.' + quickProp)}: ${start} ~ ${end}`,
		});
		const x = createIconButton(tag, 'x', t('library.clearDate'), 'dashboard-library-filter-tag-x');
		x.addEventListener('click', clearDates);
	}

	function clearDates(): void {
		quickStart = '';
		quickEnd = '';
		applyQuickFilter();
		closePopup();
		filterBtn.focus({ preventScroll: true });
	}

	function updateFilterBtnState(): void {
		filterBtn.classList.toggle('active', !!(quickStart || quickEnd));
	}

	filterBtn.addEventListener('click', (e) => {
		e.stopPropagation();
		if (filterPopup) {
			closePopup();
		} else {
			openPopup();
		}
	});

	renderFilterTag();
	updateFilterBtnState();

	const pageControls = toolbar.createDiv({ cls: 'dashboard-library-page-controls' });

	// File count
	const countEl = pageControls.createDiv({ cls: 'dashboard-library-count' });

	const more = createIconButton(pageControls, 'ellipsis', t('actions.more'), 'dashboard-library-more');
	bindActionMenu(more, () => [
		['modified', 'created', 'name'].map((sortBy, index) => ({
			label: t(['library.sortModified', 'library.sortCreated', 'library.sortName'][index]!),
			checked: config.sortBy === sortBy,
			run: () => { if (config.sortBy !== sortBy) applyOptions({ sortBy }); },
		})),
		[false, true].map(sortDesc => ({
			label: t(sortDesc ? 'library.sortDesc' : 'library.sortAsc'), checked: config.sortDesc === sortDesc,
			run: () => { if (config.sortDesc !== sortDesc) applyOptions({ sortDesc }); },
		})),
		PAGE_SIZE_OPTIONS.map(pageSize => ({
			label: t('library.pageSize', { count: pageSize }), checked: pageSize === (config.pageSize ?? DEFAULT_PAGE_SIZE),
			run: () => { if (pageSize !== (config.pageSize ?? DEFAULT_PAGE_SIZE)) applyOptions({ pageSize }); },
		})),
		[{ label: t('library.configure'), run: () => {
			el.dispatchEvent(new CustomEvent('dashboard-library-config', { detail: { columnName: column.name }, bubbles: true }));
		} }],
	]);

	// Content area
	const contentArea = sectionContent.createDiv({ cls: 'dashboard-library-files' });

	// Pagination area
	const paginationArea = sectionContent.createDiv({ cls: 'dashboard-library-pagination' });

	let currentPage = position?.page ?? 1;

	let query = new LibraryQuery(index);
	let paginationKey = '';
	function renderContent(currentConfig: LibraryConfig): void {
		if (contentArea.querySelector('.dashboard-library-table-edit-input')) {
			contentArea.addEventListener('dashboard-cell-end', () => renderContent(config), { once: true });
			return;
		}
		const search = searchInput.value.trim().toLowerCase();
		const range = currentConfig.quickDateFilter;
		const results = query.run(currentConfig, search);
		const totalResults = results.length;
		const effectivePageSize = currentConfig.pageSize ?? DEFAULT_PAGE_SIZE;
		const totalPages = Math.ceil(totalResults / effectivePageSize);
		currentPage = Math.max(1, Math.min(totalPages, currentPage));
		const startIdx = (currentPage - 1) * effectivePageSize;
		const pageResults = results.slice(startIdx, startIdx + effectivePageSize)
			.map(source => ({ ...source, source, folder: query.folder(source) }));
		const mode = currentConfig.viewMode;
		if (!totalResults || mode !== contentArea.dataset.mode || contentArea.querySelector('.dashboard-library-empty')) {
			disposeTable(contentArea);
			contentArea.empty();
		}
		contentArea.dataset.mode = mode;
		const nextKey = [currentPage, totalPages, effectivePageSize].join('/');
		const paginate = paginationKey !== nextKey;
		if (paginate) paginationArea.empty();
		paginationKey = nextKey;
		countEl.textContent = t('library.fileCount', { count: totalResults });
		el.toggleClass('dashboard-section-row--empty', totalResults === 0);

		if (totalResults === 0 && !search && !range && currentConfig.filters.length === 0) {
			contentArea.createDiv({ cls: 'dashboard-library-empty', text: t('library.noConfig') });
			return;
		}

		if (totalResults === 0) {
			contentArea.createDiv({ cls: 'dashboard-library-empty', attr: { role: 'status' }, text: t('library.noFiles') });
			return;
		}

		if (mode === 'table') renderTableView(contentArea, pageResults, app, currentConfig);
		else renderFileItems(contentArea, pageResults, app, mode, currentConfig.kanbanGroupBy ?? currentConfig.filters[0]?.property ?? 'tags');

		if (paginate && totalPages > 1) {
			renderPagination(paginationArea, currentPage, totalPages, totalResults, (page) => {
				currentPage = page;
				renderContent(currentConfig);
				paginationArea.querySelector<HTMLElement>('[aria-current=page]')?.focus({ preventScroll: true });
				// Scroll to top of section content
				sectionContent.scrollIntoView({ behavior: scrollBehavior(sectionContent), block: 'nearest' });
			});
		}
	}

	// 笔记发生变动时只刷新查询结果。工具栏、搜索选区和正在编辑的筛选条件保持原位。
	const refresh = (paths?: ReadonlySet<string>, rollover = false) => {
		if (!sectionContent.isConnected || !libraries.has(sectionContent)) return;
		const previous = query.revision;
		if (!paths) query = new LibraryQuery(index);
		// 即使有草稿也先更新查询，延迟的只是 DOM 替换，避免丢掉中途的多批变更。
		query.run(config, searchInput.value.trim().toLowerCase(), paths);
		if (contentArea.querySelector('.dashboard-library-table-edit-input')) {
			if (!el.hasAttribute('data-refresh-pending')) {
				el.setAttribute('data-refresh-pending', '');
				contentArea.addEventListener('dashboard-cell-end', () => {
					el.removeAttribute('data-refresh-pending');
					queueMicrotask(() => refresh(new Set(), true));
				}, { once: true });
			}
			return;
		}
		if (paths && previous === query.revision && !rollover && !searchControl.pending) return;
		const doc = el.ownerDocument;
		const active = doc.activeElement;
		const file = active?.closest<HTMLElement>('[data-library-file]')?.dataset.libraryFile;
		const group = active?.closest<HTMLElement>('[data-group]')?.dataset.group;
		const col = active?.tagName === 'TD' ? (active as HTMLTableCellElement).cellIndex : -1;
		const pageFocus = active && paginationArea.contains(active);
		const scroller = '.dashboard-library-table-scroll, .dashboard-library-kanban, .dashboard-library-kanban-col';
		const positions = new Map(Array.from(contentArea.querySelectorAll<HTMLElement>(scroller), node =>
			[node.dataset.group ?? node.className, [node.scrollLeft, node.scrollTop] as const]));
		if (searchControl.pending) currentPage = 1;
		searchControl.cancel();
		renderContent(config);
		contentArea.querySelectorAll<HTMLElement>(scroller).forEach(node => {
			const position = positions.get(node.dataset.group ?? node.className);
			if (position) [node.scrollLeft, node.scrollTop] = position;
		});
		if (doc.activeElement !== doc.body) return;
		if (file) {
			const matches = Array.from(contentArea.querySelectorAll<HTMLElement>('[data-library-file]')).filter(node => node.dataset.libraryFile === file);
			const row = matches.find(node => node.parentElement?.dataset.group === group) ?? matches[0];
			const target = col < 0 ? row : row?.children[col];
			(target instanceof doc.defaultView!.HTMLElement ? target : searchInput).focus({ preventScroll: true });
		} else if (pageFocus) {
			(paginationArea.querySelector<HTMLElement>('[aria-current=page]') ?? searchInput).focus({ preventScroll: true });
		}
	};
	libraries.set(sectionContent, { refresh, dispose: () => { searchControl.destroy(); disposeTable(contentArea); } });
	renderContent(config);
}

function renderPagination(
	container: HTMLElement,
	currentPage: number,
	totalPages: number,
	totalResults: number,
	onPageChange: (page: number) => void,
): void {
	const nav = container.createDiv({ cls: 'dashboard-library-pagination-nav' });

	// Previous button
	const prevBtn = createIconButton(nav, 'chevron-left', t('library.prevPage'), 'dashboard-library-pagination-btn');
	prevBtn.disabled = currentPage <= 1;
	if (currentPage > 1) {
		prevBtn.addEventListener('click', () => onPageChange(currentPage - 1));
	}

	// Page buttons
	const maxVisible = 5;
	let startPage = Math.max(1, currentPage - Math.floor(maxVisible / 2));
	const endPage = Math.min(totalPages, startPage + maxVisible - 1);
	startPage = Math.max(1, endPage - maxVisible + 1);

	if (startPage > 1) {
		const firstBtn = nav.createEl('button', { cls: 'dashboard-library-pagination-page', text: '1' });
		firstBtn.addEventListener('click', () => onPageChange(1));
		if (startPage > 2) {
			nav.createDiv({ cls: 'dashboard-library-pagination-ellipsis', text: '...' });
		}
	}

	for (let i = startPage; i <= endPage; i++) {
		const pageBtn = nav.createEl('button', {
			cls: 'dashboard-library-pagination-page' + (i === currentPage ? ' active' : ''),
			text: formatValue(i),
		});
		if (i === currentPage) pageBtn.setAttribute('aria-current', 'page');
		else {
			pageBtn.addEventListener('click', () => onPageChange(i));
		}
	}

	if (endPage < totalPages) {
		if (endPage < totalPages - 1) {
			nav.createDiv({ cls: 'dashboard-library-pagination-ellipsis', text: '...' });
		}
		const lastBtn = nav.createEl('button', { cls: 'dashboard-library-pagination-page', text: formatValue(totalPages) });
		lastBtn.addEventListener('click', () => onPageChange(totalPages));
	}

	// Next button
	const nextBtn = createIconButton(nav, 'chevron-right', t('library.nextPage'), 'dashboard-library-pagination-btn');
	nextBtn.disabled = currentPage >= totalPages;
	if (currentPage < totalPages) {
		nextBtn.addEventListener('click', () => onPageChange(currentPage + 1));
	}
}

interface TableItem {
	result: PageFile;
	path: string;
	readOnly: boolean;
	values: string;
}

const tables = new WeakMap<HTMLElement, { columns: string[]; grid: ReturnType<typeof createDataTable<TableItem>> }>();
const dirtyRows = new WeakSet<HTMLTableRowElement>();

function disposeTable(container: HTMLElement): void {
	tables.get(container)?.grid.destroy();
	tables.delete(container);
}

function alignColumn(table: HTMLTableElement, index: number): void {
	// 同列的标题与内容一起对齐，空值不参与类型判断。
	const cells = Array.from(table.tBodies[0]!.rows, row => row.cells[index]!);
	const types = new Set(cells.map(cell => cell.dataset.valueType).filter(Boolean));
	const numeric = types.size === 1 && types.has('number');
	table.tHead!.rows[0]!.cells[index]?.toggleClass('db-numeric', numeric);
	for (const cell of cells) cell.toggleClass('db-numeric', numeric);
}

function renderTableView(container: HTMLElement, results: PageFile[], app: App, config: LibraryConfig): void {
	// 自动列来自原始属性，排除空键和与内置列重名的键。
	const columns = Array.from(new Set(['name', ...resolveTableColumns(config, results).filter(Boolean)]));
	const items = results.map(result => {
		const path = result.file.path;
		const readOnly = isProtectedHome(app, path);
		const values = String(readOnly) + JSON.stringify(columns.map(col => {
			const value = col === 'name' ? result.basename : col === 'modified' ? formatDate(result.mtime) : result.frontmatter[col];
			return [typeof value, value];
		}));
		return { result, path, readOnly, values };
	});
	let state = tables.get(container);
	if (!state || !container.contains(state.grid.root) || JSON.stringify(columns) !== JSON.stringify(state.columns)) {
		disposeTable(container);
		container.empty();
		const grid = createDataTable<TableItem>(container, {
			label: t('library.viewTable'), emptyText: t('library.noFiles'),
			tableClass: 'dashboard-library-table', scrollClass: 'dashboard-library-table-scroll',
			items, key: item => item.path,
			reuseRow: (row, next, previous) => {
				if (dirtyRows.has(row) || previous.result.file !== next.result.file || previous.values !== next.values) return false;
				setFileName(row.cells[0]!, next.result);
				return true;
			},
			columns: columns.map(col => ({
				id: col,
				label: col === 'name' ? t('library.sortName') : col === 'modified' ? t('library.sortModified') : col,
				render(td, { result, path, readOnly }, tr) {
					if (col === 'name') {
						tr.dataset.libraryFile = path;
						td.addClass('dashboard-library-table-name');
						bindFileLink(app, td, td, result);
					} else if (col === 'modified') {
						td.textContent = formatDate(result.mtime);
					} else {
						let value: unknown = structuredClone(result.frontmatter[col]);
						td.dataset.valueType = value == null ? '' : typeof value;
						if (value == null) {
							td.addClass('dashboard-library-table-empty');
							td.textContent = '—';
						} else if (Array.isArray(value)) {
							td.textContent = value.map(String).join(', ');
						} else {
							td.textContent = formatValue(value);
						}
						if (readOnly) {
							td.setAttribute('aria-description', t('library.home'));
							return;
						}
						td.addClass('dashboard-library-table-editable');
						editable(td, () => {
							startCellEdit(td, result.file, col, value, app, saved => {
								value = saved;
								dirtyRows.add(tr);
								td.dataset.valueType = saved == null ? '' : typeof saved;
								const table = td.closest('table');
								if (table) alignColumn(table, td.cellIndex);
							});
						});
					}
				},
			})),
		});
		state = { columns, grid };
		tables.set(container, state);
	} else {
		state.grid.setItems(items);
	}
	for (let i = 1; i < columns.length; i++) alignColumn(state.grid.table, i);
}
