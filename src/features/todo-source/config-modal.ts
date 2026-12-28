import { isProtectedHome } from '../../data/home-protection';
import { resultKeys } from '../../ui/keyboard';
import { searchFiles } from '../../ui/file-search';
import { searchCommands } from '../../utils/internal-api';
import { createSaveActions } from '../../ui/modal-form';
import { App, Setting } from 'obsidian';
import type { TodoSourceConfig } from '../../core/types';
import { defaultTodoSources, resolveSourcePath } from './model';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { t } from '../../core/i18n';

function suggest(input: HTMLInputElement, find: (query: string) => { id: string; name: string }[]) {
	const list = input.parentElement!.createDiv('dashboard-docsearch-results');
	const results = resultKeys(input, list, '.dashboard-docsearch-item', { inline: true, onQuery: () => {
		if (!input.value.trim() || input.ownerDocument.activeElement !== input) return;
		for (const { id, name } of find(input.value)) {
			if (id === input.value) continue;
			const row = list.createDiv('dashboard-docsearch-item');
			const info = row.createDiv('dashboard-docsearch-info');
			info.createDiv({ cls: 'dashboard-docsearch-name', text: name });
			info.createDiv({ cls: 'dashboard-docsearch-path', text: id });
			row.onclick = () => {
				input.value = id;
				input.dispatchEvent(new Event('input', { bubbles: true }));
				input.dispatchEvent(new Event('change', { bubbles: true }));
				results.close();
				input.focus();
			};
		}
	} });
}

export class TodoSourceConfigModal extends DashboardModal {
	constructor(app: App, private config: TodoSourceConfig | undefined, private onSave: (config: TodoSourceConfig) => void | Promise<boolean>) { super(app); }
	onOpen(): void {
		initializeDashboardModal(this, t('source.configure'));
		const config = structuredClone(this.config ?? defaultTodoSources());
		const previews: Array<() => boolean> = [];
		for (const kind of ['monthly', 'daily'] as const) {
			const options = config[kind], root = this.contentEl.createDiv({ cls: 'dashboard-source-config-group' });
			const label = t(`source.${kind}`);
			const heading = new Setting(root).setName(label);
			const body = root.createDiv('dashboard-source-options');
			body.id = 'db-source-' + crypto.randomUUID();
			body.hidden = !options.enabled;
			const preview = body.createDiv({ cls: 'dashboard-source-preview' });
			preview.id = 'db-preview-' + crypto.randomUUID();
			let pathInput: HTMLInputElement;
			const updatePreview = (): boolean => {
				try {
					const path = resolveSourcePath(options.pathTemplate);
					if (options.enabled && isProtectedHome(this.app, path)) {
						preview.setText(t('source.home'));
						preview.addClass('dashboard-field-error');
						pathInput.setAttribute('aria-invalid', 'true');
						return false;
					}
					pathInput.removeAttribute('aria-invalid');
					preview.removeClass('dashboard-field-error');
					preview.setText(`${path} · ${t(this.app.vault.getFileByPath(path) ? 'source.exists' : 'source.notCreated')}`); return true;
				} catch {
					preview.setText(t('source.invalidPath'));
					preview.toggleClass('dashboard-field-error', options.enabled);
					pathInput.setAttribute('aria-invalid', String(options.enabled));
					return !options.enabled;
				}
			};
			previews.push(() => {
				if (updatePreview()) return true;
				pathInput.focus();
				return false;
			});
			heading.addToggle(control => {
				control.toggleEl.setAttribute('aria-label', label + ' · ' + t('source.enabled'));
				control.toggleEl.setAttribute('aria-controls', body.id);
				control.setValue(options.enabled).onChange(value => {
					options.enabled = value;
					body.hidden = !value;
					updatePreview();
				});
			});
			const field = (key: string, value: string, placeholder: string, change: (value: string) => void) => {
				const setting = new Setting(body).setName(t(key));
				let input!: HTMLInputElement;
				setting.addText(control => {
					input = control.inputEl;
					input.setAttribute('aria-label', label + ' · ' + t(key));
					control.setPlaceholder(t(placeholder)).setValue(value).onChange(change);
					input.addEventListener('input', () => change(input.value));
				});
				return input;
			};
			pathInput = field('source.pathTemplate', options.pathTemplate, 'source.findNote', value => {
				options.pathTemplate = value;
				updatePreview();
			});
			pathInput.setAttribute('aria-describedby', preview.id);
			suggest(pathInput, q => searchFiles(this.app.vault.getMarkdownFiles().filter(file => !isProtectedHome(this.app, file.path)), q).map(file => ({ name: file.basename, id: file.path })));
			field('source.heading', options.heading, 'source.headingHelp', value => { options.heading = value.trim(); });
			const command = field('source.createCommand', options.createCommandId, 'source.findCommand', value => { options.createCommandId = value.trim(); });
			suggest(command, q => searchCommands(this.app, q));
			updatePreview();
		}
		createSaveActions(this.contentEl, async () => {
			if (!previews.every(validate => validate())) return;
			if (await this.onSave(structuredClone(config)) !== false) this.close();
		}, () => this.close());
	}
	onClose(): void { this.contentEl.empty(); }
}
