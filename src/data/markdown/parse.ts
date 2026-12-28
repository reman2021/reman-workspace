import { taskBlocks } from './task-blocks';
import { trackingDays } from '../../features/tracking/days';
import { parseTodoSources } from '../../features/todo-source/model';
import { normalizeTableColumns } from '../../features/library/table-columns';
import { formatValue } from '../../utils/value';
import type {
	BannerData,
	CardType,
	CardSize,
	DashboardCard,
	DashboardColumn,
	DashboardData,
	QuickAction,
	TaskItem,
	WeatherConfig,
	TrackerConfig,
	LibraryConfig,
} from '../../core/types';
import { parse as parseYaml } from 'yaml';

import { afterHeading, cardLines, decodeBodyLine, frontmatterRange, heading, metadataLine, splitBlocks } from './blocks';

export const originalActions = new WeakMap<DashboardData, QuickAction[]>();
export const markdownSources = new WeakMap<DashboardData, string>();

const DEFAULT_BANNER: BannerData = {
	quote: 'The mind is everything. What you think you become.',
	author: 'Buddha',
	image: '',
};

const DEFAULT_COLUMNS = [
	{ name: 'Memo', color: '#f59e0b', sectionType: 'memo' },
	{ name: 'Todo', color: '#6366f1', sectionType: 'todo' },
	{ name: 'Projects', color: '#10b981', sectionType: 'projects' },
	{ name: 'Library', color: '#8b5cf6', sectionType: 'projects' },
];

export function parse(markdown: string): DashboardData {
	return parseParts(splitFrontmatter(markdown), markdown);
}

// 只有同步入口需要判定文件用途。通用解析器仍可用于预览旧格式片段。
export function parseDashboardFile(markdown: string): DashboardData | null {
	try {
		const parts = splitFrontmatter(markdown);
		const { frontmatter: fm, body } = parts;
		if (markdown.trim() && fm.dashboard !== true) {
			// 旧版无标记主页必须同时具备分区定义、对应标题和工作台专有结构。
			if ('dashboard' in fm || !Array.isArray(fm.columns) || !fm.columns.length) return null;
			const sections = splitByH2(body);
			const defs: unknown[] = fm.columns;
			if (sections.length !== defs.length || !defs.every((item, i) =>
				item && typeof item === 'object' && 'name' in item && item.name === sections[i]?.heading
				&& ('type' in item || 'color' in item))) return null;
			if (!fm.banner && !fm.quickActions && !fm.quickLinks &&
				!sections.some(section => /^###\s+.+$/m.test(section.content) && /^id:[ \t]*\S/m.test(section.content))) return null;
		}
		return parseParts(parts, markdown);
	} catch {
		return null;
	}
}

function parseParts({ frontmatter, body }: ReturnType<typeof splitFrontmatter>, source: string): DashboardData {
	const banner = parseBanner(frontmatter);
	const quickActions = parseQuickActions(frontmatter);
	const quickActionOrder = parseQuickActionOrder(frontmatter);
	const columnDefs = parseColumnDefs(frontmatter);
	const columns = parseColumns(body, columnDefs);
	// 先保留整份文件的显式 ID，再为旧卡片确定性地分配空闲 ID。
	const cards = columns.flatMap(column => column.cards);
	const used = new Set(cards.map(card => card.id).filter(Boolean));
	const next = new Map<string, number>();
	for (const card of cards) {
		if (card.id) continue;
		const base = generateId(card.title, card.column);
		let suffix = next.get(base) ?? 2;
		let id = base;
		while (used.has(id)) id = base + '-' + suffix++;
		card.id = id;
		next.set(base, suffix);
		used.add(id);
	}

	const data: DashboardData = { banner, quickActions, columns };
	if (quickActionOrder) data.quickActionOrder = quickActionOrder;
	const hiddenPresets = parseHiddenPresets(frontmatter);
	if (hiddenPresets) data.hiddenPresets = hiddenPresets;
	markdownSources.set(data, source);
	originalActions.set(data, [...quickActions]);
	return data;
}

function splitFrontmatter(markdown: string): { frontmatter: Record<string, unknown>; body: string } {
	const { yaml, body } = frontmatterRange(markdown);
	return { frontmatter: (parseYaml(yaml) ?? {}) as Record<string, unknown>, body };
}

function parseBanner(fm: Record<string, unknown>): BannerData {
	const raw = fm.banner as Record<string, unknown> | undefined;
	if (!raw) return { ...DEFAULT_BANNER };

	const quotesRaw = raw.quotes;
	let quotes: Array<{ quote: string; author: string }> | undefined;
	if (Array.isArray(quotesRaw)) {
		quotes = quotesRaw.map((item: Record<string, string>) => ({
			quote: item.quote ?? '',
			author: item.author ?? '',
		}));
	}

	const imagesRaw = raw.images;
	let images: string[] | undefined;
	if (Array.isArray(imagesRaw)) {
		images = (imagesRaw as unknown[]).map((item: unknown) => formatValue(item)).filter((s: string) => s.trim());
	}

	return {
		quote: (raw.quote as string) ?? DEFAULT_BANNER.quote,
		author: (raw.author as string) ?? DEFAULT_BANNER.author,
		image: (raw.image as string) ?? '',
		quoteColor: (raw.quoteColor as string) || undefined,
		quoteLibraryPath: (raw.quoteLibraryPath as string) || undefined,
		quotes,
		images,
	};
}

function parseQuickActions(fm: Record<string, unknown>): QuickAction[] {
	const rawActions = fm.quickActions;
	if (Array.isArray(rawActions)) {
		return rawActions.map<QuickAction>((item: Record<string, string>) => ({
			name: item.name ?? '',
			icon: item.icon ?? (item.type === 'command' ? 'terminal' : 'file-text'),
			type: (item.type === 'command' ? 'command' : 'file'),
			target: item.target ?? '',
		})).filter(a => a.name && a.target);
	}

	// Backward compat: migrate old quickLinks
	const rawLinks = fm.quickLinks;
	if (Array.isArray(rawLinks)) {
		return rawLinks.map((item: Record<string, string>) => ({
			name: item.name ?? '',
			icon: 'file-text',
			type: 'file' as const,
			target: item.path ?? '',
		})).filter(a => a.name && a.target);
	}

	return [];
}

function parseQuickActionOrder(fm: Record<string, unknown>): string[] | undefined {
	const raw = fm.quickActionOrder;
	if (Array.isArray(raw) && raw.length > 0) {
		return raw.map((v: unknown) => formatValue(v));
	}
	return undefined;
}

function parseHiddenPresets(fm: Record<string, unknown>): string[] | undefined {
	const raw = fm.hiddenPresets;
	if (Array.isArray(raw) && raw.length > 0) {
		return raw.map((v: unknown) => formatValue(v));
	}
	return undefined;
}

function parseColumnDefs(fm: Record<string, unknown>): Array<{ name: string; color: string; sectionType?: string; libraryConfig?: LibraryConfig; heatmapItems?: import('../../core/types').HeatmapItem[]; heatmapLayout?: 'column' | 'row'; todoSources?: import('../../core/types').TodoSourceConfig }> {
	const raw = fm.columns;
	if (!Array.isArray(raw)) return DEFAULT_COLUMNS;

	return (raw as Array<Record<string, unknown>>).map(item => ({
			name: formatValue(item.name ?? 'Unnamed'),
			color: formatValue(item.color ?? '#6366f1'),
			sectionType: item.type ? normalizeSectionType(formatValue(item.type)) : undefined,
		todoSources: parseTodoSources(item.todoSources),
		libraryConfig: item.library ? parseLibraryConfig(item.library as Record<string, unknown>) : undefined,
		heatmapItems: item.heatmapItems ? parseHeatmapItems(item.heatmapItems as Array<Record<string, unknown>>) : undefined,
		heatmapLayout: item.heatmapLayout === 'row' ? 'row' : 'column',
	}));
}

function parseHeatmapItems(raw: Array<Record<string, unknown>>): import('../../core/types').HeatmapItem[] {
	return raw.map(item => ({
		id: formatValue(item.id ?? ''),
		key: formatValue(item.key ?? ''),
		label: formatValue(item.label ?? item.key ?? ''),
		days: trackingDays(item.days, 30),
		color: item.color ? formatValue(item.color) : undefined,
	})).filter(item => item.id && item.key);
}

function parseColumns(body: string, defs: Array<{ name: string; color: string; sectionType?: string; libraryConfig?: LibraryConfig; heatmapItems?: import('../../core/types').HeatmapItem[]; heatmapLayout?: 'column' | 'row'; todoSources?: import('../../core/types').TodoSourceConfig }>): DashboardColumn[] {
	const sections = splitByH2(body);
	// 旧文件可能存在同名分区，按出现顺序各取一次配置。
	const usedDefIndices = new Set<number>();

	return sections.map((section, sectionIdx) => {
		let def = defs.find((item, index) => item.name === section.heading && !usedDefIndices.has(index));
		if (!def && sectionIdx < defs.length && !usedDefIndices.has(sectionIdx)) {
			def = defs[sectionIdx];
		}
		if (def) {
			const defIdx = defs.indexOf(def);
			usedDefIndices.add(defIdx);
		}
		const cards = parseCards(section.content, section.heading, (def?.sectionType ?? section.heading.toLowerCase()) === 'memo');
		return {
			name: section.heading,
			color: def?.color ?? '#6366f1',
			sectionType: resolveSectionType(section.heading, cards, def?.sectionType),
			cards,
			libraryConfig: def?.libraryConfig,
			todoSources: def?.todoSources,
			heatmapItems: def?.heatmapItems,
			heatmapLayout: def?.heatmapLayout,
		};
	});
}

function resolveSectionType(
	name: string,
	cards: DashboardCard[],
	fallback?: string,
): string {
	if (fallback) return normalizeSectionType(fallback);

	const lower = name.toLowerCase();
	if (lower === 'memo') return 'memo';
	if (lower === 'todo') return 'todo';
	if (lower === 'projects') return 'projects';
	if (lower === 'notes') return 'projects';
	if (lower === 'dashboard') return 'dashboard';
	if (lower === 'library') return 'library';

	if (cards.length > 0) {
		const types = new Set(cards.map(c => c.type));
		const dashboardTypes = new Set(['weather', 'tracker']);
		if ([...types].every(t => dashboardTypes.has(t)) && types.size > 0) return 'dashboard';
		if (types.has('task') && types.size === 1) return 'todo';
		if (types.has('task') && !types.has('project')) return 'todo';
		if (types.has('project') && types.size === 1) return 'projects';
		if (types.has('generic') && !types.has('project') && !types.has('task')) return 'memo';
	}

	return 'projects';
}

function normalizeSectionType(sectionType: string): string {
	return sectionType === 'notes' ? 'projects' : sectionType;
}

function parseLibraryConfig(raw: Record<string, unknown>): LibraryConfig {
	const filters: import('../../core/types').PropertyFilter[] = [];
	const rawFilters = raw.filters;
	if (Array.isArray(rawFilters)) {
		for (const item of rawFilters) {
			const rec = item as Record<string, unknown>;
			const property = formatValue(rec.property ?? '');
			const rawValues = rec.values;
			const values = Array.isArray(rawValues) ? rawValues.map((v: unknown) => formatValue(v)) : [];
			const dateStart = rec.dateStart ? formatValue(rec.dateStart) : '';
			const dateEnd = rec.dateEnd ? formatValue(rec.dateEnd) : '';
			const dateRange = (dateStart || dateEnd) ? { start: dateStart, end: dateEnd } : undefined;
			filters.push({ property, values, dateRange });
		}
	}

	return {
		filters,
		viewMode: (['grid', 'list', 'table', 'kanban'].includes(formatValue(raw.viewMode ?? '')) ? raw.viewMode : 'grid') as import('../../core/types').LibraryViewMode,
		sortBy: formatValue(raw.sortBy ?? 'modified'),
		sortDesc: raw.sortDesc !== false,
		kanbanGroupBy: raw.kanbanGroupBy ? formatValue(raw.kanbanGroupBy) : undefined,
		pageSize: typeof raw.pageSize === 'number' ? raw.pageSize : undefined,
		quickDateFilter: raw.quickDateFilter && typeof raw.quickDateFilter === 'object' ? {
			property: (raw.quickDateFilter as Record<string, unknown>).property === 'modified' ? 'modified' as const : 'created' as const,
			start: formatValue((raw.quickDateFilter as Record<string, unknown>).start ?? ''),
			end: formatValue((raw.quickDateFilter as Record<string, unknown>).end ?? ''),
		} : undefined,
		tableColumns: Object.prototype.hasOwnProperty.call(raw, 'tableColumns')
			? normalizeTableColumns(raw.tableColumns)
			: undefined,
	};
}
function splitByH2(body: string) {
	return splitBlocks(body, 2).slice(1).map(raw => ({ heading: heading(raw), content: afterHeading(raw) }));
}

function parseCards(content: string, columnName: string, memo: boolean): DashboardCard[] {
	return splitBlocks(content, 3).slice(1).map(raw => parseCard(raw, columnName, memo));
}

function parseCard(raw: string, columnName: string, memo: boolean): DashboardCard {
	const { metadata, tasks, blockquote, cleanBody } = extractCardParts(afterHeading(raw), memo);
	const cardType = detectCardType(tasks, blockquote, metadata);
	const weatherConfig = cardType === 'weather' ? parseWeatherConfig(metadata) : undefined;
	const trackerConfig = cardType === 'tracker' ? parseTrackerConfig(metadata) : undefined;

	return {
		id: metadata.id ?? '',
		title: heading(raw),
		type: cardType,
		column: columnName,
		body: cleanBody,
		tasks,
		url: extractUrl(metadata),
		wikiLink: extractWikiLink(metadata),
		progress: extractProgress(metadata),
		streak: extractStreak(metadata),
		dueDate: extractDue(metadata),
		blockquote,
		color: metadata.color ?? '',
		coverImage: metadata.cover ?? '',
		archived: isTruthy(metadata.archived),
		archivedAt: metadata.archivedAt ?? '',
		width: parseInt(metadata.width ?? '0', 10) || 0,
			size: parseCardSize(metadata.size),
		gridCols: parseInt(metadata.cols ?? '0', 10) || 0,
		gridRows: parseInt(metadata.rows ?? '0', 10) || 0,
		gridCol: parseInt(metadata.gcol ?? '0', 10) || 0,
		gridRow: parseInt(metadata.grow ?? '0', 10) || 0,
		legacyMarkdown: cardType === 'weather' ? raw.trimEnd() : undefined,
			weatherConfig,
			trackerConfig,
	};
}

function extractCardParts(body: string, memo: boolean) {
	const metadata: Record<string, string> = {};
	const tasks: TaskItem[] = [];
	const bodyLines: string[] = [];
	const quotes: string[] = [];
	const { lines } = cardLines(body);
	let start = 0;
	for (; start < lines.length; start++) {
		const pair = metadataLine(lines[start]!);
		if (!pair) break;
		if (pair[0] === 'id' && metadata.id) throw new Error('Multiple card IDs');
		metadata[pair[0]] = pair[1];
	}
	const content = lines.slice(start);
	const { blocks, hidden } = taskBlocks(content);
	for (let i = 0; i < content.length; i++) {
		const line = content[i]!;
		const block = (!memo || metadata.type === 'task') && blocks.get(i);
		if (block) {
			tasks.push(...block.tasks);
			i = block.end - 1;
			continue;
		}
		if (hidden[i]) {
			bodyLines.push(line);
			continue;
		}
		if (line.startsWith('> ') && !bodyLines.length) {
			quotes.push(line.slice(2));
			continue;
		}
		if (line || bodyLines.length) bodyLines.push(decodeBodyLine(line));
	}
	while (bodyLines[bodyLines.length - 1] === '') bodyLines.pop();
	return { metadata, tasks, blockquote: quotes.join('\n'), cleanBody: bodyLines.join('\n') };
}

function detectCardType(
	tasks: TaskItem[],
	blockquote: string,
	metadata: Record<string, string>,
): CardType {
	if (metadata.type === 'task') return 'task';
	if (metadata.type === 'project') return 'project';
	if (metadata.type === 'weather') return 'weather';
	if (metadata.type === 'tracker') return 'tracker';

	const link = metadata.link ?? '';

	if (tasks.length > 0) return 'task';
	if (blockquote) return 'note';
	if (metadata.streak) return 'habit';
	if (link.startsWith('[[')) return 'project';
	if (link.startsWith('http')) return 'link';
	if (metadata.progress) return 'project';
	return 'generic';
}

function parseCardSize(raw: string | undefined): CardSize {
	const v = (raw ?? '').toUpperCase().trim();
	if (v === 'S' || v === 'L') return v;
	return 'M';
}

function extractUrl(metadata: Record<string, string>): string {
	const link = metadata.link ?? '';
	return link.startsWith('http') ? link : '';
}

function extractWikiLink(metadata: Record<string, string>): string {
	const link = metadata.link ?? '';
	const match = link.match(/^\[\[(.+)]]$/);
	return match && match[1] ? match[1] : '';
}

function extractProgress(metadata: Record<string, string>): number {
	if (!metadata.progress) return -1;
	const num = parseInt(metadata.progress.replace('%', ''), 10);
	return isNaN(num) ? -1 : Math.min(100, Math.max(0, num));
}

function extractStreak(metadata: Record<string, string>): number {
	if (!metadata.streak) return 0;
	const num = parseInt(metadata.streak, 10);
	return isNaN(num) ? 0 : num;
}

function extractDue(metadata: Record<string, string>): string {
	return metadata.due ?? '';
}

function isTruthy(raw: string | undefined): boolean {
	if (!raw) return false;
	return ['true', 'yes', '1', 'y'].includes(raw.trim().toLowerCase());
}

function generateId(title: string, column: string): string {
	const raw = `${title}::${column}`;
	let hash = 0;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw.charCodeAt(i);
		hash = ((hash << 5) - hash) + ch;
		hash |= 0;
	}
	return `card-${Math.abs(hash).toString(36)}`;
}


function dequote(value: string): string {
	if (value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\"/g, '"');
	}
	if (value.startsWith("'") && value.endsWith("'")) {
		return value.slice(1, -1);
	}
	return value;
}

function parseWeatherConfig(metadata: Record<string, string>): WeatherConfig {
	return {
		latitude: parseFloat(metadata.lat ?? '0') || 0,
		longitude: parseFloat(metadata.lon ?? '0') || 0,
		cityName: dequote(metadata.city ?? ''),
	};
}

function parseTrackerConfig(metadata: Record<string, string>): TrackerConfig {
	const style = metadata.style ?? 'line';
	return {
		key: metadata.track ?? '',
		days: trackingDays(metadata.days, 14),
		style: style === 'heatmap' || style === 'bar' ? style : 'line',
	};
}
