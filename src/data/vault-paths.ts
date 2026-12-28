import { Notice, TFile, TFolder, type App, type Vault } from 'obsidian';
import { t } from '../core/i18n';
import type { DashboardSettings } from '../core/types';
import { markdownPath } from '../utils/markdown-path';

export function movedPath(path: string, old: string, next: string, folder: boolean): string {
	if (!old || !next || old === next) return path;
	return (folder ? path.startsWith(old + '/') : path === old) ? next + path.slice(old.length) : path;
}

// 先检查整条路径，再逐级创建。其他视图同时建目录时只接受确实存在的目录。
export function validNoteLocation(vault: Vault, path: string): boolean {
	if (markdownPath(path) !== path) return false;
	const parts = path.split('/');
	for (let i = 1; i < parts.length; i++) {
		if (vault.getFileByPath(parts.slice(0, i).join('/'))) return false;
	}
	const entry = vault.getAbstractFileByPath(path);
	return !entry || entry instanceof TFile;
}

export async function ensureNoteFolders(vault: Vault, path: string): Promise<void> {
	if (!validNoteLocation(vault, path)) throw new Error(t('settings.badPath'));
	const parts = path.split('/');
	for (let i = 1; i < parts.length; i++) {
		const parent = parts.slice(0, i).join('/');
		if (vault.getAbstractFileByPath(parent) instanceof TFolder) continue;
		try {
			await vault.createFolder(parent);
		} catch (error) {
			if (!(vault.getAbstractFileByPath(parent) instanceof TFolder)) throw error;
		}
	}
}

// 插件级监听，关闭工作台后仍跟随移动。一次目录移动同时更新主页和日程。
export function watchDataPaths(app: App, plugin: { settings: DashboardSettings; saveSettings(changes: Partial<DashboardSettings>, options: { moved: true }): Promise<void> }) {
	return app.vault.on('rename', (entry, old) => {
		const changes: Partial<DashboardSettings> = {};
		for (const key of ['dashboardFile', 'calendarFile'] as const) {
			const current = markdownPath(plugin.settings[key] ?? '');
			if (!current) continue;
			const next = movedPath(current, old, entry.path, entry instanceof TFolder);
			if (current === next) continue;
			if (markdownPath(next) !== next) {
				new Notice(t('settings.badPath'));
				continue;
			}
			changes[key] = next;
		}
		if (!Object.keys(changes).length) return;
		Object.assign(plugin.settings, changes);
		// 磁盘移动已完成，保存设置失败也不能回滚到可能已被其他文件占用的旧路径。
		void plugin.saveSettings(changes, { moved: true }).catch(() => new Notice(t('sync.pathSaveFailed')));
	});
}
