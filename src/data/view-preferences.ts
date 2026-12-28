import { Notice, type App } from 'obsidian';
import { t } from '../core/i18n';

export function readViewPreference(app: App, key: string, legacy: string, original?: string): unknown {
	try {
		return app.loadLocalStorage(key) ?? window.localStorage.getItem(key)
			?? app.loadLocalStorage(legacy) ?? (original ? app.loadLocalStorage(original) : undefined)
			?? window.localStorage.getItem(legacy);
	} catch {
		// 隐私模式下本地存储可能不可用，界面偏好不应阻止主页打开。
		return undefined;
	}
}

export function saveViewPreference(app: App, key: string, value: string): void {
	try { app.saveLocalStorage(key, value); }
	catch { new Notice(t('settings.preferenceFailed')); }
}
