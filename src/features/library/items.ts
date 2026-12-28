import type { App, TFile } from 'obsidian';
import { t } from '../../core/i18n';
import { keyboardAction } from '../../ui/keyboard';
import { formatValue } from '../../utils/value';
import { formatDate, loadPreview, type LibraryFileResult } from './query';

export interface PageFile extends LibraryFileResult {
	folder: string;
	source: LibraryFileResult;
}

export function bindFileLink(app: App, link: HTMLElement, title: HTMLElement, result: PageFile): void {
	keyboardAction(link, 'link');
	link.setAttribute('aria-label', result.path);
	link.addEventListener('click', event => {
		event.stopPropagation();
		void app.workspace.getLeaf(false).openFile(result.file);
	});
	setFileName(title, result);
}

const folders = new WeakMap<HTMLElement, string>();

export function setFileName(title: HTMLElement, result: PageFile): void {
	if (folders.get(title) === result.folder) return;
	folders.set(title, result.folder);
	if (!result.folder) return title.setText(result.basename);
	title.empty();
	const names = title.createSpan('db-library-names');
	names.createSpan({ text: result.basename });
	names.createEl('small', { cls: 'db-library-folder', text: result.folder });
}

const snapshots = new WeakMap<HTMLElement, { file: TFile; date: string; source?: LibraryFileResult }>();

function preview(card: HTMLElement, app: App, result: PageFile): void {
	const el = card.createDiv('dashboard-library-card-preview dashboard-library-card-preview--loading');
	void loadPreview(app, result).then(text => {
		if (!el.isConnected) return;
		if (!text) return el.remove();
		el.removeClass('dashboard-library-card-preview--loading');
		el.setText(text);
	}).catch(() => el.remove());
}

// 同一看板的不同列可包含同一路径，复用范围限定在当前容器。
function renderItems(parent: HTMLElement, results: PageFile[], app: App, mode: 'grid' | 'list' | 'kanban'): void {
	const prefix = 'dashboard-library-' + (mode === 'grid' ? 'card' : mode === 'list' ? 'list' : 'kanban-card');
	const old = new Map(Array.from(parent.querySelectorAll<HTMLElement>('[data-library-file]'), el => [el.dataset.libraryFile, el]));
	for (const [i, result] of results.entries()) {
		const date = formatDate(mode === 'kanban' ? result.mtime : result.ctime);
		const source = mode === 'grid' ? result.source : undefined;
		let item = old.get(result.path);
		old.delete(result.path);
		const last = item && snapshots.get(item);
		if (!item || !last || last.file !== result.file || last.date !== date || last.source !== source) {
			item?.remove();
			item = parent.createDiv(mode === 'list' ? prefix + '-item' : prefix);
			item.dataset.libraryFile = result.path;
			snapshots.set(item, { file: result.file, date, source });
			const title = item.createDiv(prefix + (mode === 'list' ? '-name' : '-title'));
			bindFileLink(app, item, title, result);
			if (mode === 'list') item.createDiv('dashboard-library-list-spacer');
			const meta = mode === 'grid' ? item.createDiv('dashboard-library-card-meta') : item;
			meta.createDiv({ cls: prefix + '-date', text: date });
			if (mode === 'grid') preview(item, app, result);
		} else {
			setFileName(item.firstElementChild as HTMLElement, result);
		}
		const at = parent.children[i + (mode === 'kanban' ? 1 : 0)];
		if (at !== item) parent.insertBefore(item, at ?? null);
	}
	old.forEach(el => el.remove());
}

export function renderFileItems(container: HTMLElement, results: PageFile[], app: App, mode: 'grid' | 'list' | 'kanban', groupBy: string): void {
	const cls = 'dashboard-library-' + mode;
	const root = container.querySelector<HTMLElement>('.' + cls) ?? container.createDiv(cls);
	if (mode !== 'kanban') return renderItems(root, results, app, mode);

	const groups = new Map<string | null, PageFile[]>();
	for (const result of results) {
		const value = result.frontmatter[groupBy];
		const keys = value == null ? [null] : Array.isArray(value) ? new Set(value.map(formatValue)) : [formatValue(value)];
		for (const key of keys) {
			const group = groups.get(key);
			if (group) group.push(result);
			else groups.set(key, [result]);
		}
	}
	const unset = groups.get(null);
	if (unset) { groups.delete(null); groups.set(null, unset); }
	const previous = new Map(Array.from(root.querySelectorAll<HTMLElement>('.dashboard-library-kanban-col'), col => [col.dataset.group, col]));
	let i = 0;
	for (const [name, files] of groups) {
		const key = JSON.stringify(name);
		let col = previous.get(key);
		previous.delete(key);
		if (!col) {
			col = root.createDiv('dashboard-library-kanban-col');
			col.dataset.group = key;
			col.createDiv('dashboard-library-kanban-col-title');
		}
		const label = (name ?? t('library.notSet')) + ' (' + files.length + ')';
		if (col.firstElementChild!.textContent !== label) col.firstElementChild!.textContent = label;
		const at = root.children[i++];
		if (at !== col) root.insertBefore(col, at ?? null);
		renderItems(col, files, app, mode);
	}
	previous.forEach(col => col.remove());
}
