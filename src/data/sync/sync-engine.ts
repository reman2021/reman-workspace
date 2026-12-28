import { dayKey } from '../../utils/calendar-day';
import { ensureNoteFolders, movedPath, validNoteLocation } from '../vault-paths';
import { markdownPath } from '../../utils/markdown-path';
import { updateReferences, type VaultMove } from './references';
import { protectHome, isProtectedHome } from '../home-protection';
import { resolveSourcePath } from '../../features/todo-source/model';
import { taskEnd, withoutTask } from '../markdown/task-blocks';
import { remapOrder, shortcutKeys } from '../../core/quick-actions';
import { parseDocPaths, withDocPaths } from '../../core/project-links';
import { App, Notice, TAbstractFile, TFile, TFolder, type EventRef } from 'obsidian';
import type { DashboardSettings, DashboardCard, DashboardData, DashboardUpdate, TaskItem, QuickAction, BannerData, CardType } from '../../core/types';
import { parse, parseDashboardFile, matchesDashboard, serialize, generateDefaultMarkdown } from '../markdown';
import { t } from '../../core/i18n';
import { createDashboardBackup } from './backup-store';
import { hasDuplicateCardIds, hasDuplicateSections, sectionNameTaken } from '../../core/sections';
import { mergeSections } from './merge';
import { getDateStamp } from './utils';

type DataCallback = (data: DashboardData, update: DashboardUpdate) => void;


export class SyncEngine {
	private app: App;
	private settings: DashboardSettings;
	private file: TFile | null = null;
	private data: DashboardData | null = null;
	private baseline = '';
	private revision = 0;
	private readVersion = 0;
	private committedData: DashboardData | null = null;
	private blocked?: string;
	private disposed = false;
	private releaseHome?: () => void;
	private debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly debounceMs = 300;
	private writeQueue: Promise<boolean> = Promise.resolve(true);
	private callbacks: DataCallback[] = [];
	private events: EventRef[] = [];
	private path?: string;
	private moves: VaultMove[] = [];
	private backupDir: string;
	private backupWarning?: string;

	constructor(app: App, settings: DashboardSettings, backupDir: string) {
		this.app = app;
		this.settings = settings;
		this.backupDir = backupDir;
	}

	updateSettings(settings: DashboardSettings): void {
		this.settings = settings;
	}

	onDataUpdate(cb: DataCallback): void {
		this.callbacks.push(cb);
	}

	async init(): Promise<void> {
		this.path = markdownPath(this.settings.dashboardFile);
		this.releaseHome = protectHome(this.app, () => this.dashboardPath, () => this.blocked === 'sync.missing');
		this.registerFileWatcher();
		try {
			await this.findOrCreateFile();
			await this.load('initial');
		} catch {
			if (!this.disposed) this.pause('sync.location');
		}
	}

	destroy(): void {
		this.disposed = true;
		this.releaseHome?.();
		this.callbacks = [];
		this.moves = [];
		for (const ref of this.events) this.app.vault.offref(ref);
		this.events = [];
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
	}

	get blockedReason(): string | undefined { return this.blocked; }

	get dashboardPath(): string | undefined { return this.file?.path ?? this.path; }

	get homeFile(): TFile | null { return this.file; }

	getData(): DashboardData | null {
		return this.data;
	}

	isDashboardFile(file: TAbstractFile | null | undefined): boolean {
		return Boolean(file && (file === this.file || file.path === this.path));
	}

	async refresh(): Promise<void> {
		if (this.disposed) return;
		await this.load('external');
	}

	async retry(): Promise<void> {
		if (this.disposed) return;
		try {
			if (this.blocked === 'sync.location' && !this.committedData) {
				await this.findOrCreateFile();
				await this.load('initial');
			} else await this.refresh();
		} catch {
			if (!this.disposed) new Notice(t('sync.location'));
		}
	}

	async toggleTask(cardId: string, taskIndex: number, checked: boolean): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
					const newTasks: TaskItem[] = card.tasks.map((t, i) =>
						i === taskIndex ? { ...t, checked } : t
					);
					if (checked && !newTasks[taskIndex]?.markdown?.depth) {
						const count = taskEnd(newTasks, taskIndex) - taskIndex;
						const completed = newTasks.splice(taskIndex, count);
						newTasks.push(...completed);
					}
					return { ...card, tasks: newTasks };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async reorderTask(cardId: string, fromIndex: number, toIndex: number): Promise<boolean> {
		if (!this.data) return false;
		const list = this.data.columns.flatMap(col => col.cards).find(card => card.id === cardId)?.tasks;
		if (!list?.[fromIndex] || !list[toIndex]) return false;
		if (list[fromIndex]?.markdown?.depth || list[toIndex]?.markdown?.depth) {
			new Notice(t('sync.nestedTask'));
			return false;
		}

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (fromIndex < 0 || fromIndex >= card.tasks.length) return card;
					if (toIndex < 0 || toIndex >= card.tasks.length) return card;
					const tasks = [...card.tasks];
					const end = taskEnd(tasks, fromIndex);
					const to = fromIndex < toIndex ? taskEnd(tasks, toIndex) - (end - fromIndex) : toIndex;
					const moved = tasks.splice(fromIndex, end - fromIndex);
					tasks.splice(to, 0, ...moved);
					return { ...card, tasks };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async moveTaskToCard(srcCardId: string, taskIndex: number, destCardId: string, destIndex: number): Promise<boolean> {
		if (!this.data || srcCardId === destCardId) return false;
		if (!this.data.columns.some(col => col.cards.some(card => card.id === destCardId && !card.archived))) return false;

		const cards = this.data.columns.flatMap(col => col.cards);
		if (cards.find(card => card.id === srcCardId)?.tasks[taskIndex]?.markdown?.depth ||
			cards.find(card => card.id === destCardId)?.tasks[destIndex]?.markdown?.depth) {
			new Notice(t('sync.nestedTask'));
			return false;
		}
		let movedTasks: TaskItem[] | undefined;

		const columnsWithout = this.data.columns.map(col => ({
			...col,
			cards: col.cards.map(card => {
				if (card.id !== srcCardId) return card;
				if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
				const tasks = [...card.tasks];
				movedTasks = tasks.splice(taskIndex, taskEnd(tasks, taskIndex) - taskIndex);
				return { ...card, tasks };
			}),
		}));

		if (!movedTasks) return false;

		this.data = {
			...this.data,
			columns: columnsWithout.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== destCardId) return card;
					const tasks = [...card.tasks];
					const clamped = Math.min(destIndex, tasks.length);
					tasks.splice(clamped, 0, ...movedTasks!);
					return { ...card, tasks };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(srcCardId, destCardId));
	}

	async editTask(cardId: string, taskIndex: number, newText: string): Promise<boolean> {
		if (!this.data || !newText) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
					const tasks = card.tasks.map((t, i) => i === taskIndex ? { ...t, text: newText } : t);
					return { ...card, tasks };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async addTask(cardId: string, text: string): Promise<boolean> {
		return this.addTasks(cardId, [text]);
	}

	async addTasks(cardId: string, texts: string[]): Promise<boolean> {
		if (!this.data || !texts.length || texts.some(text => !text.trim())) return false;
		const tasks = texts.map(text => ({ text: text.trim(), checked: false }));
		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					return { ...card, tasks: [...card.tasks, ...tasks] };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async deleteTask(cardId: string, taskIndex: number): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
					return { ...card, tasks: withoutTask(card.tasks, taskIndex) };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async updateCard(cardId: string, updates: Partial<Pick<DashboardCard, 'title' | 'body' | 'dueDate' | 'color' | 'coverImage' | 'archived' | 'archivedAt' | 'width' | 'size' | 'gridCols' | 'gridRows' | 'gridCol' | 'gridRow'>>): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, ...updates } : card
				),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), updates.title !== undefined || updates.archived === true);
	}

	async editTaskReminder(cardId: string, taskIndex: number, reminder: string | undefined): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
					const tasks = card.tasks.map((t, i) =>
						i === taskIndex ? { ...t, reminder } : t
					);
					return { ...card, tasks };
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async deleteCard(cardId: string): Promise<boolean> {
		if (!this.data) return false;
		const update = this.columnsUpdateForCards(cardId);

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.filter(c => c.id !== cardId),
			})),
		};
		return this.writeToDisk(update, true);
	}

	async archiveCard(cardId: string): Promise<boolean> {
		return this.updateCard(cardId, { archived: true, archivedAt: getDateStamp() });
	}

	async restoreCard(cardId: string): Promise<boolean> {
		return this.updateCard(cardId, { archived: false, archivedAt: '' });
	}

	async reorderCard(
		columnName: string,
		sourceCardId: string,
		targetCardId: string,
		position: 'before' | 'after',
	): Promise<boolean> {
		if (!this.data || sourceCardId === targetCardId) return false;
		const column = this.data.columns.find(col => col.name === columnName);
		if (!column || (column.sectionType !== 'memo' && column.name.toLowerCase() !== 'memo')) return false;

		const isVisible = (card: DashboardCard): boolean => card.type !== 'weather' && !card.archived;
		const visibleCards = column.cards.filter(isVisible);
		const sourceIndex = visibleCards.findIndex(card => card.id === sourceCardId);
		if (sourceIndex < 0 || !visibleCards.some(card => card.id === targetCardId)) return false;

		const reordered = [...visibleCards];
		const [sourceCard] = reordered.splice(sourceIndex, 1);
		const targetIndex = reordered.findIndex(card => card.id === targetCardId);
		if (!sourceCard || targetIndex < 0) return false;
		reordered.splice(targetIndex + (position === 'after' ? 1 : 0), 0, sourceCard);
		if (reordered.every((card, index) => card.id === visibleCards[index]?.id)) return false;

		let visibleIndex = 0;
		const cards = column.cards.map(card => isVisible(card) ? reordered[visibleIndex++]! : card);
		this.data = {
			...this.data,
			columns: this.data.columns.map(col => col === column ? { ...col, cards } : col),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addCard(columnName: string, overrides?: Partial<DashboardCard>): Promise<boolean> {
		if (!this.data) return false;
		const column = this.data.columns.find(col => col.name === columnName);
		if (!column) return false;
		const sectionType = column.sectionType;
		const cardTitle = overrides?.title ?? this.getDefaultCardTitle(columnName, sectionType);
		const cardType = overrides?.type ?? this.getDefaultCardType(columnName, sectionType);

		const newCard: DashboardCard = {
			id: `card-${crypto.randomUUID()}`,
			title: cardTitle,
			type: cardType,
			column: columnName,
			body: '',
			tasks: cardType === 'task' ? [{ text: t('sync.todoDefaultTask'), checked: false }] : [],
			url: '',
			wikiLink: '',
			progress: -1,
			streak: 0,
			dueDate: '',
			blockquote: '',
			color: '',
			coverImage: '',
			archived: false,
			archivedAt: '',
				width: 0,
			size: 'M' as const,
			gridCols: 0,
			gridRows: 0,
			gridCol: 0,
			gridRow: 0,
			...overrides,
		};

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, cards: [...col.cards, newCard] }
					: col
			),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addColumn(name: string, sectionType?: string): Promise<boolean> {
		name = name.trim();
		if (!this.data || !name) return false;
		if (sectionNameTaken(this.data, name)) return this.rejectDuplicate();

		this.data = {
			...this.data,
			columns: [...this.data.columns, { name, color: '#6366f1', sectionType, cards: [] }],
		};
		return this.writeToDisk({ scope: 'full', reason: 'structure' }, true);
	}

	async updateLibraryConfig(columnName: string, config: import('../../core/types').LibraryConfig, notify = true): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName ? { ...col, libraryConfig: structuredClone(config) } : col
			),
		};
		return this.writeToDisk(notify ? { scope: 'columns', columnNames: [columnName] } : null);
	}


	async renameColumn(oldName: string, newName: string): Promise<boolean> {
		newName = newName.trim();
		if (!this.data || !newName || oldName === newName) return false;
		if (sectionNameTaken(this.data, newName)) return this.rejectDuplicate();
		if (this.data.columns.filter(col => col.name === oldName).length !== 1) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === oldName ? { ...col, name: newName, cards: col.cards.map(card => ({ ...card, column: newName })) } : col
			),
		};
		return this.writeToDisk({ scope: 'full', reason: 'structure' }, true);
	}

	async updateBanner(updates: Partial<BannerData>): Promise<boolean> {
		if (!this.data) return false;
		this.data = {
			...this.data,
			banner: { ...this.data.banner, ...updates },
		};
		return this.writeToDisk({ scope: 'banner' });
	}

	async addQuickAction(action: QuickAction): Promise<boolean> {
		if (!this.data) return false;
		this.data = {
			...this.data,
			quickActions: [...this.data.quickActions, action],
		};
		return this.writeToDisk({ scope: 'quick-actions' });
	}

	async removeQuickAction(index: number): Promise<boolean> {
		if (!this.data?.quickActions[index]) return false;
		const quickActions = this.data.quickActions.filter((_, i) => i !== index);
		this.data = {
			...this.data, quickActions,
			quickActionOrder: remapOrder(this.data.quickActionOrder, this.data.quickActions, quickActions, index),
		};
		return this.writeToDisk({ scope: 'quick-actions' }, true);
	}

	async reorderQuickActions(order: string[]): Promise<boolean> {
		if (!this.data) return false;
		this.data = {
			...this.data,
			quickActionOrder: order,
		};
		return this.writeToDisk({ scope: 'quick-actions' });
	}

	async removeQuickActionByKey(key: string): Promise<boolean> {
		if (!this.data) return false;
		if (key.startsWith('p:')) {
			// Preset: add to hiddenPresets and remove from order
			const hidden = [...(this.data.hiddenPresets ?? [])];
			if (!hidden.includes(key)) hidden.push(key);
			this.data = {
				...this.data,
				hiddenPresets: hidden,
				quickActionOrder: (this.data.quickActionOrder ?? []).filter(k => k !== key),
			};
		} else {
			return this.removeQuickAction(shortcutKeys(this.data.quickActions).indexOf(key));
		}
		return this.writeToDisk({ scope: 'quick-actions' }, true);
	}

	async updateMemoCard(cardId: string, updates: { body: string; blockquote: string }): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, ...updates } : card
				),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async reorderDocPaths(cardId: string, fromIndex: number, toIndex: number): Promise<boolean> {
		const card = this.data?.columns.flatMap(col => col.cards).find(item => item.id === cardId);
		if (!card) return false;
		const paths = parseDocPaths(card.body);
		if (!paths[fromIndex] || !paths[toIndex]) return false;
		const [moved] = paths.splice(fromIndex, 1);
		paths.splice(toIndex, 0, moved!);
		return this.updateProjectDocs(cardId, paths);
	}

	async moveDocToCard(srcCardId: string, docIndex: number, destCardId: string, destIndex: number): Promise<boolean> {
		if (!this.data || srcCardId === destCardId) return false;
		const cards = this.data.columns.flatMap(column => column.cards);
		const source = cards.find(card => card.id === srcCardId);
		const target = cards.find(card => card.id === destCardId);
		if (!source || !target || target.archived) return false;
		const before = parseDocPaths(source.body);
		const after = parseDocPaths(target.body);
		const path = before[docIndex];
		if (!path || after.includes(path)) return false;
		before.splice(docIndex, 1);
		after.splice(Math.max(0, destIndex), 0, path);
		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card === source) return { ...card, body: withDocPaths(card.body, before) };
					if (card === target) return { ...card, body: withDocPaths(card.body, after) };
					return card;
				}),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(srcCardId, destCardId));
	}

	async updateProjectDocs(cardId: string, docPaths: string[]): Promise<boolean> {
		if (!this.data) return false;
		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, body: withDocPaths(card.body, docPaths) } : card
				),
			})),
		};
		return this.writeToDisk(this.columnsUpdateForCards(cardId), true);
	}

	async addDocToCard(cardId: string, filePath: string): Promise<boolean> {
		const card = this.data?.columns.flatMap(col => col.cards).find(item => item.id === cardId);
		if (!card) return false;
		const paths = parseDocPaths(card.body);
		if (paths.includes(filePath)) return false;
		return this.updateProjectDocs(cardId, [...paths, filePath]);
	}


	async updateMemoColor(cardId: string, color: string): Promise<boolean> {
		return this.updateCard(cardId, { color });
	}

	async updateCardWidth(cardId: string, width: number): Promise<boolean> {
		return this.updateCard(cardId, { width });
	}

	async updateCardSize(cardId: string, size: import('../../core/types').CardSize): Promise<boolean> {
		return this.updateCard(cardId, { size });
	}

	async updateCardGrid(cardId: string, gridCols: number, gridRows: number): Promise<boolean> {
		return this.updateCard(cardId, { gridCols, gridRows });
	}

	async updateCardGridMove(cardId: string, gridCol: number, gridRow: number): Promise<boolean> {
		return this.updateCard(cardId, { gridCol, gridRow });
	}

	async updateProjectCover(cardId: string, coverImage: string): Promise<boolean> {
		return this.updateCard(cardId, { coverImage });
	}

	async replaceData(newData: DashboardData): Promise<boolean> {
		this.data = newData;
		return this.writeToDisk({ scope: 'full', reason: 'structure' });
	}

	async updateTodoSources(columnName: string, config: import('../../core/types').TodoSourceConfig): Promise<boolean> {
		if (!this.data) return false;
		for (const option of [config.monthly, config.daily]) {
			if (!option.enabled) continue;
			try {
				if (!isProtectedHome(this.app, resolveSourcePath(option.pathTemplate))) continue;
				new Notice(t('source.home'));
			} catch {
				new Notice(t('source.invalidPath'));
			}
			return false;
		}
		this.data = { ...this.data, columns: this.data.columns.map(column => column.name === columnName ? { ...column, todoSources: config } : column) };
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addHeatmapItem(columnName: string, item: import('../../core/types').HeatmapItem): Promise<boolean> {
		if (!this.data) return false;
		const entries = this.data.columns.find(col => col.name === columnName)?.heatmapItems ?? [];
		if (!item.id || entries.some(entry => entry.id === item.id)) {
			new Notice(t('sync.heatmapIdentity'));
			return false;
		}

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapItems: [...(col.heatmapItems ?? []), item] }
					: col
			),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async updateHeatmapItem(columnName: string, itemId: string, updates: Partial<import('../../core/types').HeatmapItem>): Promise<boolean> {
		if (!this.data) return false;
		const entries = this.data.columns.find(col => col.name === columnName)?.heatmapItems ?? [];
		if (entries.filter(entry => entry.id === itemId).length !== 1 || (updates.id !== undefined && updates.id !== itemId)) {
			new Notice(t('sync.heatmapIdentity'));
			return false;
		}

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? {
						...col,
						heatmapItems: (col.heatmapItems ?? []).map(item =>
							item.id === itemId ? { ...item, ...updates } : item
						),
					}
					: col
			),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async deleteHeatmapItem(columnName: string, itemId: string): Promise<boolean> {
		if (!this.data) return false;
		const entries = this.data.columns.find(col => col.name === columnName)?.heatmapItems ?? [];
		if (entries.filter(entry => entry.id === itemId).length !== 1) {
			new Notice(t('sync.heatmapIdentity'));
			return false;
		}

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapItems: (col.heatmapItems ?? []).filter(item => item.id !== itemId) }
					: col
			),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] }, true);
	}

	async toggleHeatmapLayout(columnName: string): Promise<boolean> {
		if (!this.data) return false;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapLayout: col.heatmapLayout === 'row' ? 'column' : 'row' }
					: col
			),
		};
		return this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}


	private getDefaultCardTitle(columnName: string, sectionType?: string): string {
		const effective = sectionType?.toLowerCase();
		if (effective === 'memo' || (!effective && columnName.toLowerCase() === 'memo')) {
			const date = dayKey(new Date());
			return t('sync.memoTitle', { date });
		}
		if (effective === 'todo' || (!effective && columnName.toLowerCase() === 'todo')) return t('sync.todoTitle');
		if (columnName.toLowerCase() === 'projects') return t('sync.projectTitle');
		return t('sync.newCard');
	}

	private getDefaultCardType(columnName: string, sectionType?: string): CardType {
		const effective = sectionType?.toLowerCase();
		if (effective === 'todo' || (!effective && columnName.toLowerCase() === 'todo')) return 'task';
		if (effective === 'memo' || (!effective && columnName.toLowerCase() === 'memo')) return 'generic';
		if (effective === 'dashboard' || (!effective && columnName.toLowerCase() === 'dashboard')) return 'tracker';
		return 'project';
	}

	private columnsUpdateForCards(...cardIds: string[]): DashboardUpdate {
		const ids = new Set(cardIds);
		const columnNames = this.data?.columns
			.filter(column => column.cards.some(card => ids.has(card.id)))
			.map(column => column.name) ?? [];
		return columnNames.length > 0
			? { scope: 'columns', columnNames: [...new Set(columnNames)] }
			: { scope: 'full', reason: 'mixed' };
	}

	private async findOrCreateFile(): Promise<void> {
		const vault = this.app.vault;
		const path = this.path;
		if (!path || !validNoteLocation(vault, path) ||
			path.toLowerCase() === markdownPath(this.settings.calendarFile ?? '')?.toLowerCase()) {
			throw new Error('Invalid dashboard path');
		}
		if (isProtectedHome(this.app, path, true)) {
			this.pause('sync.missing');
			return;
		}
		let file = vault.getFileByPath(path);
		if (!file) {
			await ensureNoteFolders(vault, path);
			if (this.disposed || path !== this.path) return;
			if (!validNoteLocation(vault, path) || path.toLowerCase() === markdownPath(this.settings.calendarFile ?? '')?.toLowerCase()) {
				throw new Error('Dashboard location changed');
			}
			file = vault.getFileByPath(path);
			if (!file) {
				try {
					file = await vault.create(path, generateDefaultMarkdown());
				} catch (error) {
					// 另一个视图可能已抢先完成创建，仍须按正常打开流程校验内容。
					file = vault.getFileByPath(path);
					if (!file) throw error;
				}
			}
		}
		if (path === this.path) this.file = file;
	}

	private pause(reason: string): void {
		this.revision++;
		this.readVersion++;
		this.moves = [];
		this.file = null;
		this.blocked = reason;
		this.data = this.committedData ?? parse('');
		this.notifyCallbacks({ scope: 'full', reason: 'mixed' });
	}

	private registerFileWatcher(): void {
		const vault = this.app.vault;
		const changed = (entry: TAbstractFile) => {
			if (entry instanceof TFile && entry.path === this.path) this.onFileModify();
		};
		this.events = [
			vault.on('modify', changed),
			vault.on('create', changed),
			vault.on('delete', entry => {
				if (entry !== this.file && !(entry instanceof TFolder && this.path?.startsWith(entry.path + '/'))) return;
				this.pause('sync.missing');
				this.onFileModify();
			}),
			vault.on('rename', (entry, old) => {
				if (!this.path || this.disposed) return;
				const folder = entry instanceof TFolder;
				const path = movedPath(this.path, old, entry.path, folder);
				if (path !== this.path && (folder || entry === this.file)) {
					this.path = path;
					if (markdownPath(path) !== path) {
						this.pause('sync.location');
						return;
					}
				}
				if (this.file && !this.blocked) {
					this.moves.push({ old, next: entry.path, file: entry instanceof TFile ? entry : undefined });
				}
				if (this.moves.length || entry.path === this.path || folder) this.onFileModify();
			}),
		];
	}

	private onFileModify(): void {
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
		this.debounceTimer = setTimeout(() => {
			this.debounceTimer = null;
			void this.refresh().catch(() => new Notice(t('sync.conflict')));
		}, this.debounceMs);
	}

	private rejectDuplicate(): false {
		new Notice(t('sync.duplicate'));
		return false;
	}

	private install(content: string, reason: 'initial' | 'external' | 'mixed'): void {
		const cleared = reason !== 'initial' && !content.trim() && (this.baseline.trim() || this.blocked);
		const parsed = cleared ? null : parseDashboardFile(content);
		this.data = parsed ?? parse('');
		this.baseline = content;
		this.committedData = this.data;
		this.blocked = !parsed ? 'sync.notHome' : hasDuplicateSections(parsed) ? 'sync.ambiguous'
			: hasDuplicateCardIds(parsed) ? 'sync.cardId' : undefined;
		this.notifyCallbacks({ scope: 'full', reason });
	}

	private async load(reason: 'initial' | 'external'): Promise<void> {
		if (!this.path || this.disposed) return;
		const version = ++this.readVersion;
		const queue = this.writeQueue;
		await queue;
		const current = () => !this.disposed && version === this.readVersion && queue === this.writeQueue;
		if (!current()) return;
		const path = this.path;
		if (path.toLowerCase() === markdownPath(this.settings.calendarFile ?? '')?.toLowerCase()) {
			this.pause('sync.location');
			return;
		}
		const vault = this.app.vault;
		const candidate = vault.getFileByPath(path);
		if (!candidate || markdownPath(path) !== path) {
			if (this.file) this.pause('sync.missing');
			return;
		}
		const replaced = candidate !== this.file;
		let content: string;
		try {
			content = await vault.read(candidate);
		} catch (error) {
			if (current() && replaced) this.pause('sync.location');
			throw error;
		}
		if (!current()) return;
		if (path !== this.path || vault.getFileByPath(path) !== candidate) {
			this.onFileModify();
			return;
		}
		if (replaced) {
			this.revision++;
			this.moves = [];
			this.file = candidate;
		}
		if (replaced || !this.data || content !== this.baseline) {
			this.install(content, replaced ? 'mixed' : reason);
		}
		if (!current() || !this.moves.length) return;
		const moves = this.moves.splice(0);
		if (!this.data || this.blocked) return;
		// 等宿主更新双链并合并同一批文件夹、子文件事件，基于最新磁盘内容修正剩余引用。
		const updated = updateReferences(vault, this.data, moves);
		if (updated === this.data) return;
		this.data = updated;
		await this.writeToDisk({ scope: 'full', reason: 'external' }, true, true);
	}

	private requiresBackup(draft: DashboardData, update: DashboardUpdate | null): boolean {
		if (update?.scope === 'full' || (update?.scope === 'columns' && update.columnNames.length > 1)) return true;
		const before = this.committedData;
		if (!before) return true;
		if (before.quickActions.length > draft.quickActions.length) return true;
		const cards = new Map(draft.columns.flatMap(col => col.cards.map(card => [card.id, card] as const)));
		return before.columns.some((col, i) => (col.heatmapItems?.length ?? 0) > (draft.columns[i]?.heatmapItems?.length ?? 0)
			|| col.cards.some(card => {
				const next = cards.get(card.id);
				return !next || next.tasks.length < card.tasks.length;
			}));
	}

	private writeToDisk(update: DashboardUpdate | null, waitForSave = false, referencesOnly = false): Promise<boolean> {
		if (this.disposed || !this.data) return Promise.resolve(false);
		if (this.blocked) {
			this.data = this.committedData;
			new Notice(t(this.blocked));
			return Promise.resolve(false);
		}
		if (!this.file) return Promise.resolve(false);
		const draft = this.data;
		const invalidIds = hasDuplicateCardIds(draft);
		const file = this.file;
		const revision = this.revision;
		// 同步更新局部界面以保留键盘焦点。每个快照依赖前一项，失败后整条未提交的分支失效。
		const result = this.writeQueue.then(async () => {
			if (revision !== this.revision) return false;
			const vault = this.app.vault;
			let message = 'sync.failed';
			let disk = this.baseline;
			let content: string;
			try {
				if (invalidIds || hasDuplicateSections(draft)) {
					message = invalidIds ? 'sync.cardId' : 'sync.ambiguous';
					throw new Error(message);
				}
				message = 'sync.roundTrip';
				// 路径修正不增删或重排快捷项。以原位关联保留名称与目标同时变化的 YAML 扩展。
				const local = serialize(draft, this.baseline, referencesOnly ? draft.quickActions : this.committedData?.quickActions);
				// 正文误写二级标题或无效 YAML 时不能落盘后才发现分区结构改变。
				const roundTrip = parse(local);
				const sections = roundTrip.columns;
				if (sections.length !== draft.columns.length || sections.some((col, i) => col.name !== draft.columns[i]?.name)) {
					throw new Error('Invalid section structure');
				}
				if (hasDuplicateCardIds(roundTrip) || sections.some((col, i) => {
					const cards = draft.columns[i]!.cards;
					return col.cards.length !== cards.length || col.cards.some((card, j) =>
						card.id !== cards[j]!.id && !cards[j]!.legacyMarkdown);
				})) {
					message = 'sync.cardId';
					throw new Error(message);
				}
				if (!matchesDashboard(draft, roundTrip)) throw new Error(message);
				message = 'sync.failed';
				disk = await vault.read(file);
				if (disk !== this.baseline) {
					const incoming = parseDashboardFile(disk);
					if (!incoming || hasDuplicateCardIds(incoming) || hasDuplicateSections(incoming)) {
						message = 'sync.conflict';
						throw new Error(message);
					}
				}
				const merged = disk === this.baseline ? local : mergeSections(this.baseline, disk, local);
				if (merged === null) {
					message = 'sync.conflict';
					throw new Error(message);
				}
				if (disk !== this.baseline && hasDuplicateCardIds(parse(merged))) {
					message = 'sync.cardId';
					throw new Error(message);
				}
				content = merged;
				if (content.length < disk.length * 0.3) {
					message = 'sync.shrink';
					throw new Error(message);
				}
				const backup = await createDashboardBackup(this.app, this.backupDir, disk);
				if (backup === 'failed' && this.requiresBackup(draft, update)) {
					message = 'sync.backupRequired';
					throw new Error(message);
				}
				const warning = backup === 'failed' ? 'sync.backupFailed' : backup === 'cleanupFailed' ? 'sync.backupCleanup' : undefined;
				if (warning && this.backupWarning !== warning) new Notice(t(warning));
				this.backupWarning = warning;
				await vault.process(file, current => {
					if (revision !== this.revision || current !== disk || vault.getFileByPath(file.path) !== file) {
						message = 'sync.conflict';
						throw new Error(message);
					}
					return content;
				});
			} catch {
				if (revision !== this.revision) return false;
				if (vault.getFileByPath(file.path) !== file) {
					this.pause('sync.missing');
					this.onFileModify();
					return false;
				}
				try {
					disk = await vault.read(file);
				} catch {
					disk = this.baseline;
				}
				if (revision !== this.revision) return false;
				this.revision++;
				if (waitForSave && disk === this.baseline && this.data === draft) {
					// 输入框尚未卸载，仅回退内存，保留草稿以便重试。
					this.data = this.committedData;
				} else {
					this.install(disk, 'mixed');
				}
				if (!this.blocked) new Notice(t(message));
				return false;
			}
			if (revision !== this.revision) return false;
			if (disk !== this.baseline) {
				// 合并改变了其他分区，不能再写入从旧分区派生的快照。
				if (this.data !== draft) new Notice(t('sync.conflict'));
				this.revision++;
				this.install(content, 'external');
			} else {
				this.baseline = content;
				this.committedData = draft;
				if (waitForSave && update) this.notifyCallbacks(update);
			}
			return true;
		});
		// 界面回调异常不能永久阻塞后续写入。
		this.writeQueue = result.catch(() => false);
		if (!waitForSave && update && !invalidIds && !hasDuplicateSections(draft)) this.notifyCallbacks(update);
		return result;
	}

	private notifyCallbacks(update: DashboardUpdate): void {
		if (!this.data) return;
		for (const cb of this.callbacks) {
			cb(this.data, update);
		}
	}
}
