import { MarkdownIndex, updateSorted, type MarkdownEntry } from '../../data/markdown-index';
import { isSearchableFile } from '../../utils/file-search';
import { dayKey } from '../../utils/calendar-day';
import { formatValue } from '../../utils/value';
import type { App, TFile } from 'obsidian';
import type { LibraryConfig, PropertyFilter } from '../../core/types';
import { t, getLanguage } from '../../core/i18n';

export interface LibraryFileResult extends MarkdownEntry {
	frontmatter: Record<string, unknown>;
}

export const DEFAULT_PAGE_SIZE = 20;
export const PAGE_SIZE_OPTIONS = [10, 20, 50];

export function extractFrontmatterProperties(index: MarkdownIndex): Map<string, Set<string>> {
	const props = new Map<string, Set<string>>();
	const inline = new Set<string>();
	for (const entry of index.all()) {
		if (!isSearchableFile(entry.file)) continue;
		const cache = index.metadata(entry);
		if (!cache?.frontmatter) continue;

		const fm = cache.frontmatter;
		for (const [key, value] of Object.entries(fm)) {
			if (key === 'position') continue;
			if (!props.has(key)) props.set(key, new Set());
			const set = props.get(key)!;
			if (Array.isArray(value)) {
				for (const item of value) {
					if (item != null) set.add(formatValue(item));
				}
			} else if (value != null) {
				set.add(formatValue(value));
			}
		}

		for (const tag of cache.tags ?? []) inline.add(tag.tag);
	}
	const tags = props.get('tags');
	if (tags) for (const value of inline) tags.add(value);
	return props;
}

/** 每个分区只缓存当前筛选及排序。翻页和切换布局不重新遍历笔记。 */
export class LibraryQuery {
	revision = 0;
	private key?: string;
	private rows: LibraryFileResult[] = [];
	private members = new Map<string, LibraryFileResult>();
	private names = new Map<string, Set<string>>();
	private folders = new Map<string, Map<string, string>>();

	constructor(private index: MarkdownIndex) {}

	private match(entry: MarkdownEntry, config: LibraryConfig, search: string): LibraryFileResult | undefined {
		const { file, path } = entry;
		if (!isSearchableFile(file) || (search && !path.toLowerCase().includes(search))) return;
		// 用户可能在事件合并窗口内切换时间筛选。重算时读取文件当前时间。
		const { mtime, ctime } = file.stat;
		const range = config.quickDateFilter;
		if (range && !inDateRange(range.property === 'modified' ? mtime : ctime, range)) return;
		const cache = this.index.metadata(entry);
		const fm = cache?.frontmatter ?? {};
		if (!config.filters.every(filter => evaluateFilter(file, fm, filter, cache))) return;
		return { ...entry, mtime, ctime, frontmatter: fm };
	}

	private add(result: LibraryFileResult): void {
		this.members.set(result.path, result);
		let paths = this.names.get(result.basename);
		if (!paths) this.names.set(result.basename, paths = new Set());
		paths.add(result.path);
		this.folders.delete(result.basename);
	}

	// 在全部匹配项中区分同名笔记，避免翻页后歧义。根目录用 / 表示。
	folder(result: LibraryFileResult): string {
		const paths = this.names.get(result.basename);
		if (!paths || paths.size < 2) return '';
		let labels = this.folders.get(result.basename);
		if (!labels) {
			labels = new Map();
			const counts = new Map<string, number>();
			const choices = new Map<string, string[]>();
			for (const path of paths) {
				const dirs = path.split('/').slice(0, -1);
				const parts: string[] = [];
				for (let i = dirs.length - 1; i >= 0; i--) {
					const suffix = dirs.slice(i).join('/');
					counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
					parts.push(suffix);
				}
				choices.set(path, parts);
			}
			for (const [path, parts] of choices) {
				labels.set(path, parts.find(part => counts.get(part) === 1) ?? '/' + (parts[parts.length - 1] ?? ''));
			}
			this.folders.set(result.basename, labels);
		}
		return labels.get(result.path) ?? '';
	}

	run(config: LibraryConfig, search = '', paths?: ReadonlySet<string>): LibraryFileResult[] {
		const key = JSON.stringify([config.filters, config.sortBy, config.sortDesc, config.quickDateFilter, search]);
		const compare = compareResults(config.sortBy, config.sortDesc);
		if (key !== this.key) {
			this.key = key;
			this.revision++;
			this.members.clear();
			this.names.clear();
			this.folders.clear();
			for (const entry of this.index.all()) {
				const result = this.match(entry, config, search);
				if (result) this.add(result);
			}
			this.rows = Array.from(this.members.values()).sort(compare);
		} else if (paths?.size) {
			const changed = new Set<string>();
			const additions: LibraryFileResult[] = [];
			for (const path of paths) {
				const old = this.members.get(path);
				const entry = this.index.get(path);
				const result = entry && this.match(entry, config, search);
				if (!old && !result) continue;
				changed.add(path);
				if (old) {
					this.members.delete(path);
					const group = this.names.get(old.basename)!;
					group.delete(path);
					if (!group.size) this.names.delete(old.basename);
					this.folders.delete(old.basename);
				}
				if (result) {
					this.add(result);
					additions.push(result);
				}
			}
			if (changed.size) {
				this.rows = updateSorted(this.rows, changed, additions, compare);
				this.revision++;
			}
		}
		return this.rows;
	}
}

export function inDateRange(timestamp: number, range: { start: string; end: string }): boolean {
	const date = dayKey(new Date(timestamp));
	return (!range.start || date >= range.start) && (!range.end || date <= range.end);
}

function evaluateFilter(
	file: TFile,
	fm: Record<string, unknown>,
	filter: PropertyFilter,
	cache: ReturnType<typeof import('obsidian').App.prototype.metadataCache.getFileCache>,
): boolean {
	const prop = filter.property;
	if (!prop) return true;

	if (filter.values.length === 0 && !filter.dateRange) {
		if (prop === 'tags') return Boolean(fm.tags) || Boolean(cache?.tags?.length);
		if (prop === 'modified' || prop === 'created' || prop === 'path') return true;
		return fm[prop] != null;
	}

	if (prop === 'tags') {
		const fileTags: string[] = [];
		if (fm.tags) {
			if (Array.isArray(fm.tags)) {
				fileTags.push(...fm.tags.map(String));
			} else {
				fileTags.push(formatValue(fm.tags));
			}
		}
		if (cache?.tags) {
			for (const tag of cache.tags) fileTags.push(tag.tag);
		}
		return fileTags.some(tag => filter.values.includes(tag));
	}

	if (prop === 'modified' || prop === 'created') {
		const ts = prop === 'modified' ? file.stat.mtime : file.stat.ctime;
		return filter.dateRange ? inDateRange(ts, filter.dateRange) : filter.values.includes(dayKey(new Date(ts)));
	}

	if (prop === 'path') {
		return filter.values.some(v => file.path.toLowerCase().includes(v.toLowerCase()));
	}

	// Frontmatter property
	const value = fm[prop];
	if (value == null) return false;

	if (Array.isArray(value)) {
		return value.some(item => filter.values.includes(formatValue(item)));
	}

	return filter.values.includes(formatValue(value));
}

export async function loadPreview(app: App, { file, cache }: LibraryFileResult): Promise<string> {
	if (!cache?.frontmatter?.position) return '';
	const startLine = (cache.frontmatter.position as { end: { line: number } }).end.line + 1;
	const raw = await app.vault.cachedRead(file);
	const lines = raw.split('\n');
	const previewLines: string[] = [];
	for (let i = startLine; i < lines.length && previewLines.length < 3; i++) {
		const line = lines[i]!.replace(/^#+\s*/, '').trim();
		if (line && !line.startsWith('---') && !line.startsWith('```')) previewLines.push(line);
	}
	return previewLines.join(' ').slice(0, 120);
}

function compareResults(sortBy: string, desc: boolean) {
	return (a: LibraryFileResult, b: LibraryFileResult) => {
		let cmp = 0;
		if (sortBy === 'name') {
			cmp = a.basename.localeCompare(b.basename);
		} else if (sortBy === 'modified') {
			cmp = a.mtime - b.mtime;
		} else if (sortBy === 'created') {
			cmp = a.ctime - b.ctime;
		} else {
			const aVal = a.frontmatter[sortBy];
			const bVal = b.frontmatter[sortBy];
			cmp = comparePropertyValues(aVal, bVal);
		}
		return (desc ? -cmp : cmp) || a.order - b.order;
	};
}

function comparePropertyValues(a: unknown, b: unknown): number {
	if (a == null && b == null) return 0;
	if (a == null) return 1;
	if (b == null) return -1;
	const sa = formatValue(a);
	const sb = formatValue(b);
	const na = Number(sa);
	const nb = Number(sb);
	if (!isNaN(na) && !isNaN(nb)) return na - nb;
	return sa.localeCompare(sb);
}

export function formatDate(ts: number): string {
	const d = new Date(ts);
	const now = new Date();
	const diffMs = now.getTime() - d.getTime();
	const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

	if (diffDays === 0) {
		const diffH = Math.floor(diffMs / (1000 * 60 * 60));
		if (diffH === 0) {
			const diffM = Math.floor(diffMs / (1000 * 60));
			return diffM <= 1 ? t('recent.justNow') : t('recent.minutesAgo', { count: diffM });
		}
		return t('recent.hoursAgo', { count: diffH });
	}
	if (diffDays < 30) return t('recent.daysAgo', { count: diffDays });
	const lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
	return d.toLocaleDateString(lang, { month: 'short', day: 'numeric' });
}
