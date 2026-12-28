import { dayKey, localDay, validDay } from '../../utils/calendar-day';
import { validTrackingDays } from './days';
import { App, TFile } from 'obsidian';
import type { TrackerDataPoint } from '../../core/types';

/** 从最近一次读数向前计数，保留缺失日作为连续记录的分界。 */
export function latestStreak(data: TrackerDataPoint[]): number {
	let end = data.length - 1;
	while (end >= 0 && data[end]!.value === null) end--;
	let count = 0;
	for (let i = end; i >= 0 && data[i]!.value !== null; i--) count++;
	return count;
}

function measurement(raw: unknown): number {
	if (typeof raw === 'number') return raw;
	if (typeof raw !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return NaN;
	return Number(raw);
}

export function readTrackerData(
	app: App,
	journalPath: string,
	key: string,
	days: number,
): TrackerDataPoint[] {
	if (!validTrackingDays(days)) return [];
	const points: TrackerDataPoint[] = [];
	const now = new Date();

	for (let i = days - 1; i >= 0; i--) {
		const d = new Date(now);
		d.setDate(d.getDate() - i);
		const dateStr = dayKey(d);
		const filePath = journalPath ? `${journalPath}/${dateStr}.md` : `${dateStr}.md`;

		const file = app.vault.getFileByPath(filePath);
		if (!file) {
			points.push({ date: dateStr, value: null });
			continue;
		}

		const cache = app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter;
		if (!fm || !(key in fm)) {
			points.push({ date: dateStr, value: null });
			continue;
		}

		const raw: unknown = fm[key];
		const num = measurement(raw);
		points.push({ date: dateStr, value: Number.isFinite(num) ? num : null });
	}

	return points;
}

// 普通追踪器只读取根目录日期笔记。全库热力图保留每个来源的日期和值，
// 修改、移除属性或改名时只重新读取变更的路径，不重复扫描整个 Vault。
export class HeatmapSeries {
	private readonly records = new Map<string, { day: string; value: number }>();

	constructor(private app: App, private key: string) {
		for (const file of app.vault.getMarkdownFiles()) this.read(file.path, file);
	}

	private read(path: string, file: TFile | null): boolean {
		const old = this.records.get(path);
		const fm = file?.extension === 'md' && this.app.metadataCache.getFileCache(file)?.frontmatter;
		const raw: unknown = fm && fm[this.key];
		const value = measurement(raw);
		if (!file || !fm || !Number.isFinite(value)) return this.records.delete(path);
		const day = dayKey(getFrontmatterRecordDate(file, fm));
		if (old?.day === day && old.value === value) return false;
		this.records.set(path, { day, value });
		return true;
	}

	update(paths: ReadonlySet<string>): boolean {
		let changed = false;
		for (const path of paths) {
			if (this.read(path, this.app.vault.getFileByPath(path))) changed = true;
		}
		return changed;
	}

	points(days: number): TrackerDataPoint[] {
		if (!validTrackingDays(days)) return [];
		const buckets = new Map<string, { sum: number; count: number }>();
		for (const { day, value } of this.records.values()) {
			const bucket = buckets.get(day) ?? { sum: 0, count: 0 };
			bucket.sum += value;
			bucket.count++;
			buckets.set(day, bucket);
		}
		const points: TrackerDataPoint[] = [];
		const end = startOfDay(new Date());
		for (let i = days - 1; i >= 0; i--) {
			const d = new Date(end);
			d.setDate(end.getDate() - i);
			const date = dayKey(d);
			const bucket = buckets.get(date);
			points.push({ date, value: bucket ? Number((bucket.sum / bucket.count).toFixed(2)) : null });
		}
		return points;
	}
}

export function readAllFrontmatterTrackerData(app: App, key: string, days: number): TrackerDataPoint[] {
	return new HeatmapSeries(app, key).points(days);
}

export function suggestTrackerKeys(app: App, journalPath?: string): string[] {
	const keys = new Set<string>();

	let files = app.vault.getMarkdownFiles();

	if (journalPath) {
		files = files.filter(f => f.path.startsWith(journalPath + '/'));
	}

	files = files.sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, 20);

	for (const file of files) {
		const cache = app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter;
		if (fm) {
			for (const k of Object.keys(fm)) {
				if (Number.isFinite(measurement(fm[k]))) {
					keys.add(k);
				}
			}
		}
	}

	return [...keys].sort();
}

function getFrontmatterRecordDate(file: TFile, fm: Record<string, unknown>): Date {
	const candidates = [fm.date, fm.created, fm.createdAt, fm.day];
	for (const candidate of candidates) {
		const date = parseDateCandidate(candidate);
		if (date) return date;
	}

	const pathDate = file.path.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
	const pathDay = parseDateCandidate(pathDate?.[0]);
	if (pathDay) return pathDay;

	return startOfDay(new Date(file.stat.mtime));
}

function parseDateCandidate(value: unknown): Date | null {
	if (value instanceof Date && !isNaN(value.getTime())) return startOfDay(value);
	if (typeof value !== 'string') return null;
	const match = value.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?))?$/);
	if (!match) return null;
	const day = [match[1], match[2]!.padStart(2, '0'), match[3]!.padStart(2, '0')].join('-');
	if (!validDay(day)) return null;
	if (!match[4]) return localDay(day);
	const time = new Date(day + 'T' + match[4]);
	return Number.isFinite(time.getTime()) ? time : null;
}

function startOfDay(date: Date): Date {
	const d = new Date(date);
	d.setHours(0, 0, 0, 0);
	return d;
}
