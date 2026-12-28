import { type App, Notice, type TFile } from 'obsidian';
import { showActionMenu } from './action-menu';
import { t } from '../core/i18n';
import { isSearchableFile } from '../utils/file-search';

export function linkedLabel(path: string, paths: string[]): string {
	const name = (p: string) => p.split('/').pop()!.replace(/\.md$/i, '');
	const label = name(path);
	return paths.some(p => p !== path && name(p) === label) ? path : label;
}

export async function openLinkedFile(app: App, path: string, anchor: HTMLElement, fragment?: string): Promise<void> {
	const missing = () => { new Notice(t('quickActions.missing')); };
	const open = async (file: TFile) => {
		if (app.vault.getFileByPath(file.path) !== file) return missing();
		await app.workspace.getLeaf(false).openFile(file, fragment ? { eState: { line: 0 } } : undefined);
	};
	const exact = app.vault.getFileByPath(path) ?? (!/\.md$/i.test(path) && app.vault.getFileByPath(path + '.md'));
	if (exact) return open(exact);
	const name = path.split('/').pop();
	if (!name) return missing();
	const matches = app.vault.getFiles().filter(f => (f.name === name || f.name === name + '.md') && isSearchableFile(f));
	if (!matches.length) return missing();
	if (matches.length === 1) return open(matches[0]!);
	showActionMenu(anchor, [matches.map(file => ({ label: file.path, run: () => { void open(file); } }))]);
}
