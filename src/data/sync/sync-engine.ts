import { App, TAbstractFile, TFile } from 'obsidian';
import type { DashboardSettings, DashboardCard, DashboardData, DashboardUpdate, TaskItem, QuickAction, BannerData, CardType } from '../../core/types';
import { parse, serialize, generateDefaultMarkdown } from '../markdown';
import { t } from '../../core/i18n';
import { createDashboardBackup } from './backup-store';
import { getDateStamp, simpleHash } from './utils';

type DataCallback = (data: DashboardData, update: DashboardUpdate) => void;


export class SyncEngine {
	private app: App;
	private settings: DashboardSettings;
	private file: TFile | null = null;
	private data: DashboardData | null = null;
	private lastWrittenHash = '';
	private debounceTimer: ReturnType<typeof setTimeout> | null = null;
	private readonly debounceMs = 300;
	private writeQueue: Promise<void> = Promise.resolve();
	private callbacks: DataCallback[] = [];
	private eventRef: ReturnType<typeof this.app.vault.on> | null = null;
	private backupDir: string;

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
		await this.findOrCreateFile();
		this.registerFileWatcher();
		await this.load('initial');
	}

	destroy(): void {
		if (this.eventRef) {
			this.app.vault.offref(this.eventRef);
			this.eventRef = null;
		}
		if (this.renameEventRef) {
			this.app.vault.offref(this.renameEventRef);
			this.renameEventRef = null;
		}
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
		}
		if (this.deferredWriteTimer) {
			clearTimeout(this.deferredWriteTimer);
		}
	}

	getData(): DashboardData | null {
		return this.data;
	}

	isDashboardFile(file: TAbstractFile | null | undefined): boolean {
		return Boolean(file && this.file && file.path === this.file.path);
	}

	async refresh(): Promise<void> {
		await this.load('external');
	}

	async toggleTask(cardId: string, taskIndex: number, checked: boolean): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex >= card.tasks.length) return card;
					const newTasks: TaskItem[] = card.tasks.map((t, i) =>
						i === taskIndex ? { ...t, checked } : t
					);
					if (checked) {
						const [moved] = newTasks.splice(taskIndex, 1);
						newTasks.push(moved!);
					}
					return { ...card, tasks: newTasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async reorderTask(cardId: string, fromIndex: number, toIndex: number): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (fromIndex < 0 || fromIndex >= card.tasks.length) return card;
					if (toIndex < 0 || toIndex >= card.tasks.length) return card;
					const tasks = [...card.tasks];
					const moved = tasks[fromIndex]!;
					tasks.splice(fromIndex, 1);
					tasks.splice(toIndex, 0, moved);
					return { ...card, tasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async moveTaskToCard(srcCardId: string, taskIndex: number, destCardId: string, destIndex: number): Promise<void> {
		if (!this.data) return;

		let movedTask: TaskItem | undefined;

		const columnsWithout = this.data.columns.map(col => ({
			...col,
			cards: col.cards.map(card => {
				if (card.id !== srcCardId) return card;
				if (taskIndex < 0 || taskIndex >= card.tasks.length) return card;
				movedTask = card.tasks[taskIndex];
				return { ...card, tasks: card.tasks.filter((_, i) => i !== taskIndex) };
			}),
		}));

		if (!movedTask) return;

		this.data = {
			...this.data,
			columns: columnsWithout.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== destCardId) return card;
					const tasks = [...card.tasks];
					const clamped = Math.min(destIndex, tasks.length);
					tasks.splice(clamped, 0, movedTask!);
					return { ...card, tasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(srcCardId, destCardId));
	}

	async editTask(cardId: string, taskIndex: number, newText: string): Promise<void> {
		if (!this.data || !newText) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex >= card.tasks.length) return card;
					const tasks = card.tasks.map((t, i) => i === taskIndex ? { ...t, text: newText } : t);
					return { ...card, tasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async addTask(cardId: string, text: string): Promise<void> {
		if (!this.data || !text.trim()) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					return { ...card, tasks: [...card.tasks, { text: text.trim(), checked: false }] };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async deleteTask(cardId: string, taskIndex: number): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex >= card.tasks.length) return card;
					const newTasks = card.tasks.filter((_, i) => i !== taskIndex);
					return { ...card, tasks: newTasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async updateCard(cardId: string, updates: Partial<Pick<DashboardCard, 'title' | 'body' | 'dueDate' | 'color' | 'coverImage' | 'archived' | 'archivedAt' | 'width' | 'size' | 'gridCols' | 'gridRows' | 'gridCol' | 'gridRow'>>): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, ...updates } : card
				),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async editTaskReminder(cardId: string, taskIndex: number, reminder: string | undefined): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					if (taskIndex >= card.tasks.length) return card;
					const tasks = card.tasks.map((t, i) =>
						i === taskIndex ? { ...t, reminder } : t
					);
					return { ...card, tasks };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async deleteCard(cardId: string): Promise<void> {
		if (!this.data) return;
		const update = this.columnsUpdateForCards(cardId);

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.filter(c => c.id !== cardId),
			})),
		};
		await this.writeToDisk(update);
	}

	async archiveCard(cardId: string): Promise<void> {
		await this.updateCard(cardId, { archived: true, archivedAt: getDateStamp() });
	}

	async restoreCard(cardId: string): Promise<void> {
		await this.updateCard(cardId, { archived: false, archivedAt: '' });
	}

	async reorderCard(
		columnName: string,
		sourceCardId: string,
		targetCardId: string,
		position: 'before' | 'after',
	): Promise<void> {
		if (!this.data || sourceCardId === targetCardId) return;
		const column = this.data.columns.find(col => col.name === columnName);
		if (!column || (column.sectionType !== 'memo' && column.name.toLowerCase() !== 'memo')) return;

		const isVisible = (card: DashboardCard): boolean => card.type !== 'weather' && !card.archived;
		const visibleCards = column.cards.filter(isVisible);
		const sourceIndex = visibleCards.findIndex(card => card.id === sourceCardId);
		if (sourceIndex < 0 || !visibleCards.some(card => card.id === targetCardId)) return;

		const reordered = [...visibleCards];
		const [sourceCard] = reordered.splice(sourceIndex, 1);
		const targetIndex = reordered.findIndex(card => card.id === targetCardId);
		if (!sourceCard || targetIndex < 0) return;
		reordered.splice(targetIndex + (position === 'after' ? 1 : 0), 0, sourceCard);
		if (reordered.every((card, index) => card.id === visibleCards[index]?.id)) return;

		let visibleIndex = 0;
		const cards = column.cards.map(card => isVisible(card) ? reordered[visibleIndex++]! : card);
		this.data = {
			...this.data,
			columns: this.data.columns.map(col => col === column ? { ...col, cards } : col),
		};
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addCard(columnName: string, overrides?: Partial<DashboardCard>): Promise<void> {
		if (!this.data) return;
		const column = this.data.columns.find(col => col.name === columnName);
		const sectionType = column?.sectionType;
		const cardTitle = overrides?.title ?? this.getDefaultCardTitle(columnName, sectionType);
		const cardType = overrides?.type ?? this.getDefaultCardType(columnName, sectionType);

		const newCard: DashboardCard = {
			id: `card-${Date.now().toString(36)}`,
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
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addColumn(name: string, sectionType?: string): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: [...this.data.columns, { name, color: '#6366f1', sectionType, cards: [] }],
		};
		await this.writeToDisk({ scope: 'full', reason: 'structure' });
	}

	async updateLibraryConfig(columnName: string, config: import('../../core/types').LibraryConfig, notify = true): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName ? { ...col, libraryConfig: config } : col
			),
		};
		await this.writeToDisk(notify ? { scope: 'columns', columnNames: [columnName] } : null);
	}


	async renameColumn(oldName: string, newName: string): Promise<void> {
		if (!this.data || !newName || oldName === newName) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === oldName ? { ...col, name: newName } : col
			),
		};
		await this.writeToDisk({ scope: 'full', reason: 'structure' });
	}

	async updateBanner(updates: Partial<BannerData>): Promise<void> {
		if (!this.data) return;
		this.data = {
			...this.data,
			banner: { ...this.data.banner, ...updates },
		};
		await this.writeToDisk({ scope: 'banner' });
	}

	async addQuickAction(action: QuickAction): Promise<void> {
		if (!this.data) return;
		this.data = {
			...this.data,
			quickActions: [...this.data.quickActions, action],
		};
		await this.writeToDisk({ scope: 'quick-actions' });
	}

	async removeQuickAction(index: number): Promise<void> {
		if (!this.data) return;
		this.data = {
			...this.data,
			quickActions: this.data.quickActions.filter((_, i) => i !== index),
		};
		await this.writeToDisk({ scope: 'quick-actions' });
	}

	async reorderQuickActions(order: string[]): Promise<void> {
		if (!this.data) return;
		this.data = {
			...this.data,
			quickActionOrder: order,
		};
		await this.writeToDisk({ scope: 'quick-actions' });
	}

	async removeQuickActionByKey(key: string): Promise<void> {
		if (!this.data) return;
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
			// Custom: remove from quickActions[] and order
			const target = key.slice(2);
			this.data = {
				...this.data,
				quickActions: this.data.quickActions.filter(a => a.target !== target),
				quickActionOrder: (this.data.quickActionOrder ?? []).filter(k => k !== key),
			};
		}
		await this.writeToDisk({ scope: 'quick-actions' });
	}

	async updateMemoCard(cardId: string, updates: { body: string; blockquote: string }): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, ...updates } : card
				),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async reorderDocPaths(cardId: string, fromIndex: number, toIndex: number): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					const paths = card.body.split('\n')
						.map(l => l.trim())
						.filter(l => l.startsWith('[[') && l.endsWith(']]'))
						.map(l => l.slice(2, -2));
					if (fromIndex < 0 || fromIndex >= paths.length) return card;
					if (toIndex < 0 || toIndex >= paths.length) return card;
					const moved = paths[fromIndex]!;
					paths.splice(fromIndex, 1);
					paths.splice(toIndex, 0, moved);
					const body = paths.map(p => `[[${p}]]`).join('\n');
					return { ...card, body };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async moveDocToCard(srcCardId: string, docIndex: number, destCardId: string, destIndex: number): Promise<void> {
		if (!this.data) return;

		let movedDocPath: string | undefined;

		const columnsWithout = this.data.columns.map(col => ({
			...col,
			cards: col.cards.map(card => {
				if (card.id !== srcCardId) return card;
				const paths = card.body.split('\n')
					.map(l => l.trim())
					.filter(l => l.startsWith('[[') && l.endsWith(']]'))
					.map(l => l.slice(2, -2));
				if (docIndex < 0 || docIndex >= paths.length) return card;
				movedDocPath = paths[docIndex];
				const newPaths = paths.filter((_, i) => i !== docIndex);
				const body = newPaths.map(p => `[[${p}]]`).join('\n');
				return { ...card, body };
			}),
		}));

		if (!movedDocPath) return;

		this.data = {
			...this.data,
			columns: columnsWithout.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== destCardId) return card;
					const paths = card.body.split('\n')
						.map(l => l.trim())
						.filter(l => l.startsWith('[[') && l.endsWith(']]'))
						.map(l => l.slice(2, -2));
					const clamped = Math.min(destIndex, paths.length);
					paths.splice(clamped, 0, movedDocPath!);
					const body = paths.map(p => `[[${p}]]`).join('\n');
					return { ...card, body };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(srcCardId, destCardId));
	}

	async updateProjectDocs(cardId: string, docPaths: string[]): Promise<void> {
		if (!this.data) return;

		const body = docPaths.map(p => `[[${p}]]`).join('\n');

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card =>
					card.id === cardId ? { ...card, body } : card
				),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async addDocToCard(cardId: string, filePath: string): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					const paths = card.body.split('\n')
						.map(l => l.trim())
						.filter(l => l.startsWith('[[') && l.endsWith(']]'))
						.map(l => l.slice(2, -2));
					if (paths.includes(filePath)) return card;
					paths.push(filePath);
					const body = paths.map(p => `[[${p}]]`).join('\n');
					return { ...card, body };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async addFileLinkToMemo(cardId: string, filePath: string): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col => ({
				...col,
				cards: col.cards.map(card => {
					if (card.id !== cardId) return card;
					const link = `[[${filePath}]]`;
					if (card.body.includes(link)) return card;
					const body = card.body ? `${card.body}\n${link}` : link;
					return { ...card, body };
				}),
			})),
		};
		await this.writeToDisk(this.columnsUpdateForCards(cardId));
	}

	async updateMemoColor(cardId: string, color: string): Promise<void> {
		await this.updateCard(cardId, { color });
	}

	async updateCardWidth(cardId: string, width: number): Promise<void> {
		await this.updateCard(cardId, { width });
	}

	async updateCardSize(cardId: string, size: import('../../core/types').CardSize): Promise<void> {
		await this.updateCard(cardId, { size });
	}

	async updateCardGrid(cardId: string, gridCols: number, gridRows: number): Promise<void> {
		await this.updateCard(cardId, { gridCols, gridRows });
	}

	async updateCardGridMove(cardId: string, gridCol: number, gridRow: number): Promise<void> {
		await this.updateCard(cardId, { gridCol, gridRow });
	}

	async updateProjectCover(cardId: string, coverImage: string): Promise<void> {
		await this.updateCard(cardId, { coverImage });
	}

	async replaceData(newData: DashboardData): Promise<void> {
		this.data = newData;
		await this.writeToDisk({ scope: 'full', reason: 'structure' });
	}

	async updateTodoSources(columnName: string, config: import('../../core/types').TodoSourceConfig): Promise<void> {
		if (!this.data) return;
		this.data = { ...this.data, columns: this.data.columns.map(column => column.name === columnName ? { ...column, todoSources: config } : column) };
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async addHeatmapItem(columnName: string, item: import('../../core/types').HeatmapItem): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapItems: [...(col.heatmapItems ?? []), item] }
					: col
			),
		};
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async updateHeatmapItem(columnName: string, itemId: string, updates: Partial<import('../../core/types').HeatmapItem>): Promise<void> {
		if (!this.data) return;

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
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async deleteHeatmapItem(columnName: string, itemId: string): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapItems: (col.heatmapItems ?? []).filter(item => item.id !== itemId) }
					: col
			),
		};
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}

	async toggleHeatmapLayout(columnName: string): Promise<void> {
		if (!this.data) return;

		this.data = {
			...this.data,
			columns: this.data.columns.map(col =>
				col.name === columnName
					? { ...col, heatmapLayout: col.heatmapLayout === 'row' ? 'column' : 'row' }
					: col
			),
		};
		await this.writeToDisk({ scope: 'columns', columnNames: [columnName] });
	}


	private getDefaultCardTitle(columnName: string, sectionType?: string): string {
		const effective = sectionType?.toLowerCase();
		if (effective === 'memo' || (!effective && columnName.toLowerCase() === 'memo')) {
			const now = new Date();
			const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
		const rawPath = this.settings.dashboardFile.trim();
		const path = rawPath.endsWith('.md') ? rawPath : `${rawPath}.md`;
		const existing = this.app.vault.getFileByPath(path);
		if (existing) {
			this.file = existing;
			return;
		}

		const content = generateDefaultMarkdown();
		this.file = await this.app.vault.create(path, content);
	}

	private deferredWriteTimer: ReturnType<typeof setTimeout> | null = null;
	private renameEventRef: ReturnType<typeof this.app.vault.on> | null = null;

	private registerFileWatcher(): void {
		const filePath = this.file?.path;
		this.eventRef = this.app.vault.on('modify', (file) => {
			if (file instanceof TFile && file.path === filePath) {
				this.onFileModify();
			}
		});

		this.renameEventRef = this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
			if (!this.data) return;
			if (!(file instanceof TFile)) return;
			this.handleFileRename(file, oldPath);
		});
	}

	private handleFileRename(file: TFile, oldPath: string): void {
		if (!this.data) return;
		const newPath = file.path;
		let changed = false;

		const replace = (str: string): string => {
			if (!str || !str.includes(oldPath)) return str;
			changed = true;
			return str.split(oldPath).join(newPath);
		};

		const oldPathNoExt = oldPath.endsWith('.md') ? oldPath.slice(0, -3) : oldPath;
		const newName = file.basename;

		const quickActions = this.data.quickActions.map(action => {
			if (action.type !== 'file') return action;
			if (action.target !== oldPath && action.target !== oldPathNoExt) return action;
			changed = true;
			return { ...action, target: newPath, name: newName };
		});

		const banner = { ...this.data.banner, image: replace(this.data.banner.image) };

		const columns = this.data.columns.map(col => ({
			...col,
			cards: col.cards.map(card => ({
				...card,
				coverImage: replace(card.coverImage),
			})),
		}));

		if (!changed) return;

		// Cancel pending re-parse to prevent race condition
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = null;
		}

		this.data = { ...this.data, banner, quickActions, columns };
		void this.writeToDisk({ scope: 'full', reason: 'mixed' });
	}

	private scheduleDeferredWrite(): void {
		if (this.deferredWriteTimer) clearTimeout(this.deferredWriteTimer);
		this.deferredWriteTimer = setTimeout(() => {
			this.deferredWriteTimer = null;
			if (this.data) {
				void this.writeToDisk({ scope: 'full', reason: 'mixed' });
			}
		}, 1000);
	}

	private onFileModify(): void {
		if (this.debounceTimer) clearTimeout(this.debounceTimer);
		this.debounceTimer = setTimeout(() => {
			void this.load('external');
		}, this.debounceMs);
	}

	private async load(reason: 'initial' | 'external'): Promise<void> {
		if (!this.file) return;

		const content = await this.app.vault.read(this.file);
		const hash = simpleHash(content);
		if (hash === this.lastWrittenHash) return;

		this.data = parse(content);
		this.notifyCallbacks({ scope: 'full', reason });
	}

	private async writeToDisk(update: DashboardUpdate | null = { scope: 'full', reason: 'mixed' }): Promise<void> {
		if (!this.data || !this.file) return;

		const content = serialize(this.data);
		const hash = simpleHash(content);

		const fileRef = this.file;
		this.writeQueue = this.writeQueue.then(async () => {
			try {
				const current = await this.app.vault.read(fileRef);

				// Safety: skip write if new content is drastically smaller
				if (current.length > 0 && content.length < current.length * 0.3) {
					console.warn('Dashboard write skipped: new content significantly smaller than current file');
					return;
				}

				// Backup current file before overwriting
				await createDashboardBackup(this.app, this.backupDir, current);

				await this.app.vault.modify(fileRef, content);
				this.lastWrittenHash = hash;
			} catch (err) {
				console.error('Dashboard sync write failed:', err);
			}
		});

		if (update) this.notifyCallbacks(update);
		await this.writeQueue;
	}

	private notifyCallbacks(update: DashboardUpdate): void {
		if (!this.data) return;
		for (const cb of this.callbacks) {
			cb(this.data, update);
		}
	}
}
