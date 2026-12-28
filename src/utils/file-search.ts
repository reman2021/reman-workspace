import type { TFile } from 'obsidian';

const extensions = new Set(['md', 'base', 'canvas', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'mp3', 'mp4', 'm4a', 'm4b', 'mov', 'mkv', 'avi']);

export function isSearchableFile(file: TFile): boolean {
	return extensions.has(file.extension.toLowerCase()) && !file.path.split('/').some(part => part.startsWith('.'));
}

export function searchFiles(files: TFile[], query: string, limit = 20, exclude?: ReadonlySet<string>): TFile[] {
	const needle = query.trim().toLowerCase();
	if (!needle || limit <= 0) return [];
	const matches: TFile[] = [];
	for (const file of files) {
		if (exclude?.has(file.path) || !file.path.toLowerCase().includes(needle) || !isSearchableFile(file)) continue;
		matches.push(file);
		if (matches.length >= limit) break;
	}
	return matches;
}
