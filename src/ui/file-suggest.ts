import type { App, TFile } from 'obsidian';
import { searchFiles } from './file-search';
import { resultKeys } from './keyboard';

export function attachFileSuggest(input: HTMLInputElement | HTMLTextAreaElement, app: App): { isActive(): boolean } {
	const list = input.parentElement!.createDiv('dashboard-file-suggest');
	const select = (file: TFile) => {
		const pos = input.selectionStart ?? input.value.length;
		const start = input.value.lastIndexOf('[[', pos);
		if (start < 0 || !app.vault.getFileByPath(file.path)) return;
		const suffix = input.value.slice(pos).replace(/^\]\]/, '');
		input.value = input.value.slice(0, start) + '[[' + file.path + ']]' + suffix;
		const cursor = start + file.path.length + 4;
		input.setSelectionRange(cursor, cursor);
		input.dispatchEvent(new Event('input', { bubbles: true }));
	};
	return resultKeys(input, list, '.dashboard-file-suggest-item', { inline: true, popup: true, onQuery: () => {
		const query = input.value.slice(0, input.selectionStart ?? 0).match(/\[\[([^\]\n]*)$/)?.[1];
		if (!query?.trim()) return;
		for (const file of searchFiles(app.vault.getFiles(), query)) {
			const row = list.createDiv({ cls: 'dashboard-file-suggest-item', text: file.path });
			row.addEventListener('click', () => select(file));
		}
	} });
}
