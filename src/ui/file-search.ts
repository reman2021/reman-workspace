import type { App } from 'obsidian';
import { searchFiles } from '../utils/file-search';
import { t } from '../core/i18n';
import { resultKeys } from './keyboard';

export { searchFiles } from '../utils/file-search';

export function renderFileSearch(container: HTMLElement, app: App, onOpen: (path: string) => void): void {
	const wrap = container.createDiv({ cls: 'dashboard-file-search' });
	const input = wrap.createEl('input', { cls: 'rm-input dashboard-modal-input', attr: {
		type: 'search', placeholder: t('search.placeholder'), 'aria-label': t('search.placeholder'),
	} });
	const list = wrap.createDiv('dashboard-file-search-results');
	const results = resultKeys(input, list, '.dashboard-file-search-result', { inline: true, onQuery: () => {
		if (!input.value.trim()) return;
		const matches = searchFiles(app.vault.getFiles(), input.value);
		if (!matches.length) list.createDiv({ text: t('search.empty'), attr: { role: 'status' } });
		for (const file of matches) {
			const item = list.createDiv('dashboard-file-search-result');
			item.createDiv({ text: file.basename });
			item.createEl('small', { text: file.path });
			item.addEventListener('click', () => {
				results.close();
				if (app.vault.getFileByPath(file.path)) onOpen(file.path);
			});
		}
	} });
	input.addEventListener('focus', results.query);
}
