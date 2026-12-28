import { ensureNoteFolders, movedPath } from '../../data/vault-paths';
import { isProtectedHome } from '../../data/home-protection';
import { type App, type TFile } from 'obsidian';
import { markdownPath } from '../../utils/markdown-path';
import { t } from '../../core/i18n';
import type { DashboardSettings } from '../../core/types';
import { changeCalendar, type CalendarEntry, type CalendarItem } from './model';

export function calendarPath(settings: Pick<DashboardSettings, 'calendarFile' | 'dashboardFile'>): string {
	const path = markdownPath(settings.calendarFile ?? '');
	const home = markdownPath(settings.dashboardFile);
	if (!path || path.toLowerCase() === home?.toLowerCase()) throw new Error(t('calendar.badPath'));
	return path;
}

export function movedCalendar(path: string, oldPath: string, nextPath: string): string {
	return movedPath(path, oldPath, nextPath, path !== oldPath);
}

export async function saveCalendar(app: App, path: string, file: TFile | null,
	before: CalendarEntry | null, after: CalendarItem | null): Promise<TFile> {
	const vault = app.vault;
	if (isProtectedHome(app, path)) throw new Error(t('calendar.badPath'));
	if (vault.getFileByPath(path) !== file) throw new Error(t('calendar.conflict'));
	if (file) {
		await vault.process(file, text => {
			if (file.path !== path || vault.getFileByPath(path) !== file || isProtectedHome(app, path)) throw new Error(t('calendar.conflict'));
			return changeCalendar(text, before, after);
		});
		return file;
	}
	if (before || !after) throw new Error(t('calendar.conflict'));
	const content = changeCalendar('', null, after);
	await ensureNoteFolders(vault, path);
	if (isProtectedHome(app, path) || vault.getAbstractFileByPath(path)) throw new Error(t('calendar.conflict'));
	return vault.create(path, content);
}
