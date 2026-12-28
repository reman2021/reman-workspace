import type { MarkdownIndex } from '../../data/markdown-index';
import { t } from '../../core/i18n';

export interface RecentDoc {
	name: string;
	path: string;
	relativeTime: string;
}

export function getRecentDocs(index: MarkdownIndex, count: number, refresh = false): RecentDoc[] {
	const sorted = index.recent(count, refresh);
	return sorted.map(f => ({
		name: f.basename,
		path: f.path,
		relativeTime: formatRelativeTime(f.mtime),
	}));
}

export function renderRecentDocs(
	container: HTMLElement,
	docs: RecentDoc[],
	onClick: (path: string) => void,
): void {
	const section = container.createDiv({ cls: 'dashboard-section dashboard-recent' });
	section.createEl('h3', { text: t('recent.title'), cls: 'dashboard-section-title' });

	if (docs.length === 0) {
		section.createSpan({ text: t('recent.empty'), cls: 'dashboard-empty' });
		return;
	}

	const list = section.createDiv({ cls: 'dashboard-recent-list' });
	for (const doc of docs) {
		const item = list.createEl('button', { cls: 'dashboard-recent-item', attr: { type: 'button' } });
		item.dataset.path = doc.path;
		const duplicate = docs.some(other => other !== doc && other.name === doc.name);
		const name = item.createEl('span', { text: doc.name, cls: 'dashboard-recent-name' });
		if (duplicate) {
			const folder = doc.path.slice(0, doc.path.lastIndexOf('/') + 1) || '/';
			name.createEl('small', { text: folder, cls: 'dashboard-recent-folder' });
		}
		item.createEl('span', { text: doc.relativeTime, cls: 'dashboard-recent-time' });
		item.addEventListener('click', () => onClick(doc.path));
		item.setAttribute('aria-label', t('common.open', { name: duplicate ? doc.path : doc.name }));
	}
}

function formatRelativeTime(timestamp: number): string {
	const diff = Date.now() - timestamp;
	const seconds = Math.floor(diff / 1000);
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);

	if (days > 0) return t('recent.daysAgo', { count: days });
	if (hours > 0) return t('recent.hoursAgo', { count: hours });
	if (minutes > 0) return t('recent.minutesAgo', { count: minutes });
	return t('recent.justNow');
}
