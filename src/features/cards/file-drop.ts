import { type App, Notice, type TFile } from 'obsidian';
import { t } from '../../core/i18n';
import { isSearchableFile } from '../../utils/file-search';
import { draggedFiles } from '../../utils/internal-api';

function linkable(app: App, file: TFile): boolean {
	return app.vault.getFileByPath(file.path) === file && isSearchableFile(file)
		&& !/[\r\n#|[\]^]/.test(file.path) && !file.path.includes('%%');
}

export function bindFileDrop(el: HTMLElement, app: App, add: (paths: string[]) => void): void {
	const clear = () => el.removeClass('db-file-over');
	const ready = (files: TFile[]) => el.isConnected && !el.closest('[inert], [data-blocked]')
		&& !el.querySelector('[data-db-editing]') && files.every(file => linkable(app, file));
	el.addEventListener('dragover', event => {
		const files = draggedFiles(app);
		if (!files || event.defaultPrevented) return clear();
		event.preventDefault();
		event.stopPropagation();
		const allowed = ready(files);
		el.toggleClass('db-file-over', allowed);
		if (event.dataTransfer) event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
	}, true);
	el.addEventListener('dragleave', event => {
		const target = event.relatedTarget;
		if (!(target instanceof el.ownerDocument.defaultView!.Node) || !el.contains(target)) clear();
	});
	el.addEventListener('drop', event => {
		clear();
		const files = draggedFiles(app);
		if (!files || event.defaultPrevented) return;
		event.preventDefault();
		event.stopPropagation();
		if (!ready(files)) {
			new Notice(t('renderer.dropUnavailable'));
			return;
		}
		add([...new Set(files.map(file => file.path))]);
	}, true);
}
