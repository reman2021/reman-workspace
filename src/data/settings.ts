import { DEFAULT_SETTINGS, type DashboardSettings, type TaskTemplate } from '../core/types';
import { isUsageItem } from '../features/usage';
import { markdownPath } from '../utils/markdown-path';
import { isObject, isStringArray } from '../utils/validation';

function isTemplate(value: unknown): value is TaskTemplate {
	return isObject(value) && typeof value.id === 'string' && !!value.id.trim()
		&& typeof value.name === 'string' && !!value.name.trim() && isStringArray(value.tasks);
}

export type DamagedCollections = Partial<Record<'taskTemplates' | 'usageItems', unknown>>;

export function parseSettings(raw: unknown) {
	const damaged: DamagedCollections = {};
	const settings: DashboardSettings = { ...DEFAULT_SETTINGS, taskTemplates: [], usageItems: [] };
	let invalid = false;
	if (!isObject(raw)) {
		return { settings: { ...settings, dashboardFile: '', calendarFile: '' }, invalid: true, damaged };
	}
	for (const key of ['dashboardFile', 'calendarFile'] as const) {
		const value = raw[key];
		if (value === undefined) continue;
		if (typeof value === 'string' && markdownPath(value)) settings[key] = value;
		else {
			// An empty location blocks implicit creation until the user chooses a valid path.
			settings[key] = '';
			invalid = true;
		}
	}
	const home = markdownPath(settings.dashboardFile);
	if (home && home.toLowerCase() === markdownPath(settings.calendarFile)?.toLowerCase()) {
		settings.calendarFile = '';
		invalid = true;
	}
	const { language, dashboardTitle, recentDocCount, openDashboardOnStartup } = raw;
	if (language === 'en' || language === 'zh') settings.language = language;
	else if (language !== undefined) invalid = true;
	if (typeof dashboardTitle === 'string') settings.dashboardTitle = dashboardTitle;
	else if (dashboardTitle !== undefined) invalid = true;
	if (typeof recentDocCount === 'number' && Number.isInteger(recentDocCount) && recentDocCount >= 3 && recentDocCount <= 15) {
		settings.recentDocCount = recentDocCount;
	} else if (recentDocCount !== undefined) invalid = true;
	if (typeof openDashboardOnStartup === 'boolean') settings.openDashboardOnStartup = openDashboardOnStartup;
	else if (openDashboardOnStartup !== undefined) invalid = true;

	function items<T>(key: keyof DamagedCollections, values: unknown, accepts: (value: unknown) => value is T,
		identity: (item: T) => string): T[] {
		if (values === undefined) return [];
		const valid = Array.isArray(values) ? values.filter(accepts) : [];
		const seen = new Set<string>();
		const ambiguous = new Set<string>();
		for (const item of valid) {
			const id = identity(item);
			// 手填用量没有来源键，允许多条共存。
			if (id && seen.has(id)) ambiguous.add(id);
			seen.add(id);
		}
		if (!Array.isArray(values) || valid.length !== values.length || ambiguous.size) {
			invalid = true;
			damaged[key] = values;
		}
		return valid.filter(item => !ambiguous.has(identity(item)));
	}
	settings.taskTemplates = items('taskTemplates', raw.taskTemplates, isTemplate, template => template.id);
	settings.usageItems = items('usageItems', raw.usageItems, isUsageItem, item => item.key)
		.map(({ key, name, lisaDisplay, remaining, limit, unit }) =>
			({ key, name, lisaDisplay, remaining, limit, unit }));
	return { settings, invalid, damaged };
}
