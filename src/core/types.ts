import type { Language } from './i18n';

export interface UsageItem {
	name: string;
	/** Empty for manually maintained items. */
	key: string;
	lisaDisplay?: 'remaining' | 'used';
	remaining?: number;
	unit?: string;
	limit?: number;
}

export interface DashboardSettings {
	dashboardFile: string;
	calendarFile: string;
	dashboardTitle: string;
	openDashboardOnStartup: boolean;
	recentDocCount: number;
	usageItems: UsageItem[];
	language: Language;
	/** @deprecated Retained only so older settings files deserialize safely. */
	stylePreset: string;
	taskTemplates: TaskTemplate[];
}

export const DEFAULT_SETTINGS: DashboardSettings = {
	dashboardFile: 'dashboard',
	calendarFile: 'Calendar.md',
	dashboardTitle: '',
	openDashboardOnStartup: false,
	recentDocCount: 5,
	usageItems: [],
	language: 'en',
	stylePreset: 'default',
	taskTemplates: [],
};

export interface QuoteItem {
	quote: string;
	author: string;
}

export interface BannerData {
	quote: string;
	author: string;
	image: string;
	quoteColor?: string;
	quoteLibraryPath?: string;
	quotes?: QuoteItem[];
	images?: string[];
}

export interface QuickAction {
	name: string;
	icon: string;
	type: 'file' | 'command';
	target: string;
}

export const PRESET_ACTIONS: QuickAction[] = [
	{ name: 'New Journal', icon: 'calendar-plus', type: 'command', target: 'daily-notes' },
	{ name: 'New Note', icon: 'plus-circle', type: 'command', target: 'file-explorer:new-file' },
];

export interface ColumnDef {
	name: string;
	color: string;
}

export type CardType = 'task' | 'note' | 'link' | 'project' | 'habit' | 'generic' | 'weather' | 'tracker';

export interface WeatherConfig {
	latitude: number;
	longitude: number;
	cityName: string;
}

export type TrackerStyle = 'line' | 'heatmap' | 'bar';

export interface TrackerConfig {
	key: string;
	days: number;
	style: TrackerStyle;
}

export interface TrackerDataPoint {
	date: string;
	value: number | null;
}

export interface TaskItem {
	// 仅描述手写任务的排版和附属行，不写入 YAML。
	markdown?: {
		indent: string;
		depth: number;
		gap: string;
		trailing: string;
		upper: boolean;
		reminderGap?: string;
		leading?: string[];
		notes: string[];
		tail: string[];
	};
	text: string;
	checked: boolean;
	reminder?: string;
}

export interface TaskTemplate {
	id: string;
	name: string;
	tasks: string[];
}

export type CardSize = 'S' | 'M' | 'L';

export interface DashboardCard {
	/** Opaque legacy weather block; never rendered or edited. */
	legacyMarkdown?: string;
	id: string;
	title: string;
	type: CardType;
	column: string;
	body: string;
	tasks: TaskItem[];
	url: string;
	wikiLink: string;
	progress: number;
	streak: number;
	dueDate: string;
	blockquote: string;
	color: string;
	coverImage: string;
	archived: boolean;
	archivedAt: string;
	width: number;
	size: CardSize;
	gridCols: number;
	gridRows: number;
	gridCol: number;
	gridRow: number;
	chartConfig?: never;
	weatherConfig?: WeatherConfig;
	trackerConfig?: TrackerConfig;
}

export type LibraryViewMode = 'grid' | 'list' | 'table' | 'kanban';

export interface PropertyFilter {
	property: string;
	values: string[];
	dateRange?: { start: string; end: string };
}

export interface LibraryConfig {
	filters: PropertyFilter[];
	viewMode: LibraryViewMode;
	sortBy: string;
	sortDesc: boolean;
	kanbanGroupBy?: string;
	pageSize?: number;
	quickDateFilter?: { property: 'created' | 'modified'; start: string; end: string };
	tableColumns?: string[];
}

export interface HeatmapItem {
	id: string;
	label: string;
	key: string;
	days: number;
	color?: string;
}

export interface DashboardColumn {
	name: string;
	color: string;
	sectionType?: string;
	cards: DashboardCard[];
	libraryConfig?: LibraryConfig;
	heatmapItems?: HeatmapItem[];
	heatmapLayout?: 'column' | 'row';
	todoSources?: TodoSourceConfig;
}

export interface TodoSourceOptions {
	enabled: boolean;
	pathTemplate: string;
	heading: string;
	createCommandId: string;
}

export interface TodoSourceConfig {
	monthly: TodoSourceOptions;
	daily: TodoSourceOptions;
}

export interface DashboardData {
	banner: BannerData;
	quickActions: QuickAction[];
	quickActionOrder?: string[];
	hiddenPresets?: string[];
	columns: DashboardColumn[];
}

export type DashboardUpdate =
	| { scope: 'full'; reason: 'initial' | 'external' | 'settings' | 'structure' | 'mixed' }
	| { scope: 'columns'; columnNames: string[] }
	| { scope: 'quick-actions' }
	| { scope: 'banner' };

export interface RenderCallbacks {
	onTodoSourcesConfigure(columnName: string): void;
	onTodoSourcesMount(container: HTMLElement, column: DashboardColumn): void;
	onCardEdit(card: DashboardCard): void;
	onCardDelete(cardId: string): void;
	onCardArchive(cardId: string): void;
	onCardRestore(cardId: string): void;
	onCheckboxToggle(cardId: string, taskIndex: number, checked: boolean): void;
	onTaskAdd(cardId: string, text: string): Promise<boolean>;
	onTaskDelete(cardId: string, taskIndex: number): void;
	onTaskReorder(cardId: string, fromIndex: number, toIndex: number): void;
	onTaskMoveToCard(srcCardId: string, taskIndex: number, destCardId: string, destIndex: number): void;
	onTaskEdit(card: DashboardCard, taskIndex: number, newText: string): Promise<boolean>;
	onCardAdd(columnName: string): Promise<boolean>;
	onColumnAdd(name: string, sectionType?: string): Promise<boolean>;
	onBannerEdit(): void;
	onQuickActionAdd(): void;
	onMemoUpdate(card: DashboardCard, updates: { body: string; blockquote: string }): Promise<boolean>;
	onProjectDocsUpdate(card: DashboardCard, docPaths: string[]): Promise<boolean>;
	onProjectDocsReorder(cardId: string, fromIndex: number, toIndex: number): void;
	onDocMoveToCard(srcCardId: string, docIndex: number, destCardId: string, destIndex: number): void;
	onMemoColorChange(card: DashboardCard, color: string): void;
	onProjectCoverChange(card: DashboardCard, imagePath: string): void;
	onCardTitleEdit(card: DashboardCard, newTitle: string): Promise<boolean>;
	onCardWidthChange(cardId: string, width: number): void;
	onCardReorder(columnName: string, sourceCardId: string, targetCardId: string, position: 'before' | 'after'): void;
	onCardSizeChange(cardId: string, size: CardSize): void;
	onCardGridChange(cardId: string, gridCols: number, gridRows: number): void;
	onCardGridMove(cardId: string, gridCol: number, gridRow: number): void;
	onFileDrop(card: DashboardCard, kind: 'memo' | 'todo' | 'project', paths: string[]): void;
	onColumnRename(column: DashboardColumn, newName: string): Promise<boolean>;
	onTaskReminderEdit(cardId: string, taskIndex: number, reminder: string | undefined): Promise<boolean>;
	onAddFromTemplate(columnName: string): void;
	onLibraryConfigChange(columnName: string, config: LibraryConfig): void;
	onHeatmapAdd(columnName: string): void;
	onHeatmapEdit(columnName: string, itemId: string): void;
	onHeatmapDelete(columnName: string, itemId: string): void;
	onHeatmapLayoutToggle(columnName: string): void;
}
