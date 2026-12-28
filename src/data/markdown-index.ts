import type { App, CachedMetadata, TFile } from 'obsidian';

export interface MarkdownEntry {
	path: string;
	file: TFile;
	order: number;
	mtime: number;
	ctime: number;
	basename: string;
	cache?: CachedMetadata | null;
}

// 先移除整批旧记录，再按新值插入。宿主可能原地修改文件路径、时间和属性。
export function updateSorted<T extends { path: string }>(rows: T[], changes: ReadonlySet<string>, additions: T[], compare: (a: T, b: T) => number): T[] {
	// 大批事件只排序变更项，再与保留的有序记录合并，避免反复搬移长数组。
	if (changes.size > 32) {
		additions.sort(compare);
		const merged: T[] = [];
		let next = 0;
		for (const row of rows) {
			if (changes.has(row.path)) continue;
			while (next < additions.length && compare(additions[next]!, row) < 0) merged.push(additions[next++]!);
			merged.push(row);
		}
		return merged.concat(additions.slice(next));
	}
	for (const path of changes) {
		const at = rows.findIndex(row => row.path === path);
		if (at >= 0) rows.splice(at, 1);
	}
	for (const entry of additions) {
		let left = 0;
		let right = rows.length;
		while (left < right) {
			const mid = (left + right) >>> 1;
			if (compare(rows[mid]!, entry) <= 0) left = mid + 1;
			else right = mid;
		}
		rows.splice(left, 0, entry);
	}
	return rows;
}

const newest = (a: MarkdownEntry, b: MarkdownEntry) => b.mtime - a.mtime || a.order - b.order;

/** 单个工作台视图共享文件列表。仅数据库需要属性，最近编辑不提前读取元数据。 */
export class MarkdownIndex {
	private entries?: Map<string, MarkdownEntry>;
	private ordered?: MarkdownEntry[];
	private next = 0;
	constructor(private app: App) {}

	clear(): void {
		this.entries = undefined;
		this.ordered = undefined;
		this.next = 0;
	}

	private snapshot(file: TFile, order = this.next++): MarkdownEntry {
		return { file, order, path: file.path, basename: file.basename, mtime: file.stat.mtime, ctime: file.stat.ctime };
	}

	all(): Iterable<MarkdownEntry> {
		if (!this.entries) {
			this.entries = new Map();
			for (const file of this.app.vault.getMarkdownFiles()) this.entries.set(file.path, this.snapshot(file));
		}
		return this.entries.values();
	}

	get(path: string): MarkdownEntry | undefined {
		return this.entries?.get(path);
	}

	metadata(entry: MarkdownEntry): CachedMetadata | null {
		if (entry.cache === undefined) entry.cache = this.app.metadataCache.getFileCache(entry.file);
		return entry.cache;
	}

	update(paths: ReadonlySet<string>): void {
		if (!this.entries) return;
		const additions: MarkdownEntry[] = [];
		const changed = new Set<string>();
		for (const path of paths) {
			const file = this.app.vault.getFileByPath(path);
			const old = this.entries.get(path);
			if (old && file === old.file && file.path === path && file.stat.mtime === old.mtime && file.stat.ctime === old.ctime) {
				old.cache = undefined;
				continue;
			}
			changed.add(path);
			if (!file || file.path !== path || file.extension.toLowerCase() !== 'md') {
				this.entries.delete(path);
				continue;
			}
			const entry = this.snapshot(file, old?.order);
			this.entries.set(path, entry);
			if (!path.startsWith('.')) additions.push(entry);
		}
		if (this.ordered && changed.size) this.ordered = updateSorted(this.ordered, changed, additions, newest);
	}

	recent(count: number, refresh = false): MarkdownEntry[] {
		if (!this.ordered || refresh) {
			this.ordered = Array.from(this.all()).filter(entry => !entry.path.startsWith('.'))
				.map(entry => {
					if (refresh) entry.mtime = entry.file.stat.mtime;
					return entry;
				}).sort(newest);
		}
		return this.ordered.slice(0, count);
	}
}
