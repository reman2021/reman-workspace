import type { App, Vault } from 'obsidian';
import { markdownPath } from '../utils/markdown-path';

// 按库隔离设置中的主页和所有打开的主页，动态读取路径以跟随 TFile 移动。
interface Home {
	path: () => string | undefined;
	missing?: () => boolean;
}

const homes = new WeakMap<Vault, Set<Home>>();

export function protectHome(app: App, path: Home['path'], missing?: Home['missing']): () => void {
	const paths = homes.get(app.vault) ?? new Set();
	homes.set(app.vault, paths);
	const home = { path, missing };
	paths.add(home);
	return () => { paths.delete(home); };
}

export function isProtectedHome(app: App, path: string, missingOnly = false): boolean {
	const paths = homes.get(app.vault);
	if (!paths) return false;
	const target = path.toLowerCase();
	for (const entry of paths) {
		if (missingOnly && !entry.missing?.()) continue;
		const home = entry.path();
		if (home && (home.toLowerCase() === target || markdownPath(home)?.toLowerCase() === target)) return true;
	}
	return false;
}
