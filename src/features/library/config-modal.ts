import { MarkdownIndex } from '../../data/markdown-index';
import { bindFilterSearch } from '../../ui/keyboard';
import { createSaveActions } from '../../ui/modal-form';
import { createIconButton } from '../../ui/icon-button';
import { App, Setting } from 'obsidian';
import type { LibraryConfig, LibraryViewMode, PropertyFilter } from '../../core/types';
import { extractFrontmatterProperties, LibraryQuery } from './query';
import { collectTableColumnCandidates, normalizeTableColumns, resolveTableColumns } from './table-columns';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { t } from '../../core/i18n';

export class LibraryConfigModal extends DashboardModal {
	constructor(
		app: App, private config: LibraryConfig, private onSave: (config: LibraryConfig) => void | Promise<boolean>,
		private index = new MarkdownIndex(app),
	) { super(app); }
	onOpen(): void {
		const root = this.contentEl;
		initializeDashboardModal(this, t('library.configTitle'));
		const config: LibraryConfig = JSON.parse(JSON.stringify(this.config)) as LibraryConfig;
		new Setting(root).setName(t('library.viewMode')).addDropdown(control => control
			.addOptions({ grid: t('library.viewGrid'), list: t('library.viewList'), table: t('library.viewTable'), kanban: t('library.viewKanban') })
			.setValue(config.viewMode).onChange(value => { config.viewMode = value as LibraryViewMode; }));
		const properties = extractFrontmatterProperties(this.index);
		const query = new LibraryQuery(this.index);
		// 列候选只受持久筛选规则约束，临时日期范围不能删掉已有列。
		const matches = () => query.run({ ...config, quickDateFilter: undefined });
		const names = [...properties.keys()].sort();

		let tableColumnsTouched = config.tableColumns !== undefined;
		let selectedTableColumns = config.tableColumns !== undefined
			? normalizeTableColumns(config.tableColumns) ?? []
			: resolveTableColumns(config, matches());

		const filterArea = root.createDiv({ cls: 'dashboard-library-filter-editor' });
		let expandedIndex: number | null = null;
		const renderFilters = () => {
			const active = filterArea.ownerDocument.activeElement;
			const cardIndex = Array.from(filterArea.children).findIndex(card => card.contains(active));
			filterArea.empty();
			config.filters.forEach((filter, index) => {
				const card = filterArea.createDiv({ cls: 'dashboard-library-filter-config' });
				const header = card.createDiv({ cls: 'dashboard-library-filter-config-header' });
				const propertySelect = header.createEl('select', {
					cls: 'dashboard-library-filter-config-property',
					attr: { 'aria-label': t('library.filterProperty') },
				});
				for (const name of [...new Set([filter.property, ...names])]) {
					const option = propertySelect.createEl('option', { text: name, attr: { value: name } });
					option.selected = name === filter.property;
				}
				propertySelect.addEventListener('change', () => {
					filter.property = propertySelect.value;
					filter.values = [];
					expandedIndex = index;
					renderFilters();
				});

				const summary = header.createEl('button', {
					cls: 'dashboard-library-filter-config-summary',
					attr: { type: 'button', 'aria-expanded': String(expandedIndex === index) },
				});
				const updateSummary = () => {
					summary.textContent = filter.values.length > 0
						? t('library.filterSelectedCount', { count: filter.values.length })
						: t('library.filterAnyValue');
				};
				updateSummary();
				summary.addEventListener('click', () => {
					expandedIndex = expandedIndex === index ? null : index;
					renderFilters();
				});

				const remove = createIconButton(header, 'trash-2', t('common.delete'), 'dashboard-library-filter-config-remove');
				remove.addEventListener('click', () => {
					config.filters.splice(index, 1);
					expandedIndex = null;
					renderFilters();
				});

				if (expandedIndex !== index) return;
				const body = card.createDiv({ cls: 'dashboard-library-filter-config-body' });
				const search = body.createEl('input', {
					cls: 'rm-input dashboard-modal-input dashboard-library-filter-config-search',
					attr: { type: 'search', 'aria-label': t('library.filterSearchPlaceholder'), placeholder: t('library.filterSearchPlaceholder') },
				});
				const list = body.createDiv({ cls: 'dashboard-library-filter-config-values' });
				const values = [...new Set([...(properties.get(filter.property) ?? []), ...filter.values])].sort();
				const renderValues = () => {
					list.empty();
					const query = search.value.trim().toLowerCase();
					const filtered = query ? values.filter(value => value.toLowerCase().includes(query)) : values;
					if (filtered.length === 0) {
						list.createDiv({ cls: 'dashboard-library-filter-config-empty', attr: { role: 'status' }, text: t('library.filterNoValues') });
						return;
					}
					for (const value of filtered) {
						const label = list.createEl('label', { cls: 'dashboard-library-filter-config-value' });
						const checkbox = label.createEl('input', { attr: { type: 'checkbox' } });
						checkbox.checked = filter.values.includes(value);
						label.createSpan({ text: value });
						checkbox.addEventListener('change', () => {
							filter.values = checkbox.checked
								? [...new Set([...filter.values, value])]
								: filter.values.filter(item => item !== value);
							updateSummary();
							renderTableColumns();
						});
					}
				};
				bindFilterSearch(search, renderValues, list);
				renderValues();
			});
			renderTableColumns();
			if (cardIndex >= 0) {
				const current = filterArea.children[Math.min(cardIndex, filterArea.children.length - 1)];
				const selector = active?.matches('select') ? 'select' : '.dashboard-library-filter-config-summary';
				(current?.querySelector<HTMLElement>(selector) ?? addFilter.settingEl.querySelector('button'))?.focus();
			}
		};
		const addFilter = new Setting(root).addButton(button => button.setButtonText(t('library.addFilter')).onClick(() => {
			const property = names[0]; if (!property) return;
			const filter: PropertyFilter = { property, values: [] };
			config.filters.push(filter);
			expandedIndex = config.filters.length - 1;
			renderFilters();
		}));

		if (!names.length) {
			const button = addFilter.settingEl.querySelector('button');
			if (button) button.disabled = true;
			addFilter.setDesc(t('library.noProperties'));
		}

		const tableColumnEditor = root.createEl('details', { cls: 'dashboard-library-table-column-editor' });
		tableColumnEditor.createEl('summary', { text: t('library.tableColumns') });
		const tableColumnSearch = tableColumnEditor.createEl('input', {
			cls: 'rm-input dashboard-modal-input dashboard-library-table-column-search',
			attr: {
				type: 'search',
				placeholder: t('library.tableColumnSearchPlaceholder'),
				'aria-label': t('library.tableColumnSearchPlaceholder'),
			},
		});
		const tableColumnList = tableColumnEditor.createDiv({ cls: 'dashboard-library-table-column-list' });

		const displayTableColumn = (column: string): string => column === 'modified' ? t('library.sortModified') : column;
		const commitTableColumns = () => {
			tableColumnsTouched = true;
			config.tableColumns = [...selectedTableColumns];
		};
		let previousResults: ReturnType<LibraryQuery['run']> | undefined;
		let candidates: string[] = [];
		const renderTableColumns = () => {
			const active = tableColumnList.ownerDocument.activeElement;
			const activeColumn = tableColumnList.contains(active)
				? active?.closest<HTMLElement>('[data-table-column]')?.dataset.tableColumn : undefined;
			const results = matches();
			if (previousResults !== results) {
				candidates = collectTableColumnCandidates(results);
				previousResults = results;
			}
			const candidateSet = new Set(candidates);
			if (!tableColumnsTouched) selectedTableColumns = resolveTableColumns(config, results);
			const availableSelection = selectedTableColumns.filter(column => candidateSet.has(column));
			if (availableSelection.length !== selectedTableColumns.length) {
				selectedTableColumns = availableSelection;
				if (tableColumnsTouched) config.tableColumns = [...selectedTableColumns];
			}
			const selected = new Set(selectedTableColumns);
			const ordered = [
				...selectedTableColumns,
				...candidates.filter(column => !selected.has(column)).sort((a, b) => a.localeCompare(b)),
			];
			const search = tableColumnSearch.value.trim().toLowerCase();
			const visible = search
				? ordered.filter(column => displayTableColumn(column).toLowerCase().includes(search))
				: ordered;

			tableColumnList.empty();
			if (visible.length === 0) {
				tableColumnList.createDiv({ cls: 'dashboard-library-table-column-empty', attr: { role: 'status' }, text: t('library.tableColumnNoMatches') });
				return;
			}
			for (const column of visible) {
				const isSelected = selected.has(column);
				const row = tableColumnList.createDiv({
					cls: 'dashboard-library-table-column-row' + (isSelected ? ' is-selected' : ''),
				});
				row.dataset.tableColumn = column;
				const label = row.createEl('label');
				const checkbox = label.createEl('input', {
					attr: { type: 'checkbox', 'aria-label': t('library.tableColumnToggle', { property: displayTableColumn(column) }) },
				});
				checkbox.checked = isSelected;
				label.createSpan({ text: displayTableColumn(column) });
				checkbox.addEventListener('change', () => {
					selectedTableColumns = checkbox.checked
						? [...selectedTableColumns, column]
						: selectedTableColumns.filter(item => item !== column);
					commitTableColumns();
					renderTableColumns();
				});

				const actions = row.createDiv({ cls: 'dashboard-library-table-column-actions' });
				if (activeColumn === column && (!isSelected || active?.matches('input'))) checkbox.focus();
				if (!isSelected) continue;
				const selectedIndex = selectedTableColumns.indexOf(column);
				for (const [direction, offset, icon] of [['up', -1, 'arrow-up'], ['down', 1, 'arrow-down']] as const) {
					const targetIndex = selectedIndex + offset;
					const button = createIconButton(actions, icon,
						t(direction === 'up' ? 'library.tableColumnMoveUp' : 'library.tableColumnMoveDown', { property: displayTableColumn(column) }),
						'dashboard-library-table-column-move');
					button.dataset.direction = direction;
					button.disabled = targetIndex < 0 || targetIndex >= selectedTableColumns.length;
					if (activeColumn === column && active?.getAttribute('data-direction') === direction) {
						(button.disabled ? checkbox : button).focus();
					}
					button.addEventListener('click', () => {
						if (button.disabled) return;
						const current = selectedTableColumns[selectedIndex]!;
						selectedTableColumns[selectedIndex] = selectedTableColumns[targetIndex]!;
						selectedTableColumns[targetIndex] = current;
						commitTableColumns();
						renderTableColumns();
					});
				}
			}
		};
		bindFilterSearch(tableColumnSearch, renderTableColumns, tableColumnList);
		renderFilters();
		const sortOptions = Object.fromEntries(['modified', 'created', 'name', ...names].map(name => [name, name]));
		new Setting(root).setName(t('library.sortBy')).addDropdown(control => control.addOptions(sortOptions).setValue(config.sortBy).onChange(value => { config.sortBy = value; }));
		new Setting(root).setName(t('library.sortDesc')).addToggle(control => control.setValue(config.sortDesc).onChange(value => { config.sortDesc = value; }));
		new Setting(root).setName(t('library.kanbanGroupBy')).addDropdown(control => control.addOptions({ '': '—', ...Object.fromEntries(names.map(name => [name, name])) })
			.setValue(config.kanbanGroupBy ?? '').onChange(value => { config.kanbanGroupBy = value; }));
		createSaveActions(root, async () => {
			if (await this.onSave(config) !== false) this.close();
		}, () => this.close());
	}
	onClose(): void { this.contentEl.empty(); }
}
