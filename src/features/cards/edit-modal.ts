import { linkedLabel } from '../../ui/open-file';
import { parseDocPaths, withDocPaths } from '../../core/project-links';
import { searchFiles } from '../../ui/file-search';
import { resultKeys } from '../../ui/keyboard';
import { createIconButton } from '../../ui/icon-button';
import { App, setIcon } from 'obsidian';
import type { DashboardCard } from '../../core/types';
import { t } from '../../core/i18n';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { createSaveActions, createModalInputField } from '../../ui/modal-form';

export class CardEditModal extends DashboardModal {
	private card: DashboardCard;
	private onSave: (updates: { title: string; body: string; coverImage: string }) => void | Promise<boolean>;
	private linkedPaths: string[];
	private coverImageValue: string;

	constructor(
		app: App,
		card: DashboardCard,
		onSave: (updates: { title: string; body: string; coverImage: string }) => void | Promise<boolean>,
	) {
		super(app);
		this.card = card;
		this.onSave = onSave;

		this.linkedPaths = parseDocPaths(card.body);

		this.coverImageValue = card.coverImage || '';
	}

	onOpen(): void {
		const { contentEl } = this;
		initializeDashboardModal(this, t('cardEdit.title'));

		const form = contentEl.createDiv({ cls: 'dashboard-modal-form' });

		const titleInput = createModalInputField(form, {
			label: t('cardEdit.titleLabel'),
			value: this.card.title,
		});

		const coverInput = createModalInputField(form, {
			label: t('cardEdit.coverImage'),
			placeholder: t('cardEdit.coverImagePlaceholder'),
			value: this.coverImageValue,
		});

		const docsField = form.createDiv();
		docsField.createEl('label', { text: t('cardEdit.linkedDocs') });

		const docsList = docsField.createDiv({ cls: 'dashboard-modal-docs-list' });

		const renderDocs = () => {
			docsList.empty();
			if (this.linkedPaths.length === 0) {
				docsList.createDiv({ cls: 'dashboard-modal-docs-empty', text: t('cardEdit.noDocs') });
				return;
			}
			this.linkedPaths.forEach((docPath, idx) => {
				const label = linkedLabel(docPath, this.linkedPaths);
				const docItem = docsList.createDiv({ cls: 'dashboard-modal-doc-item' });
				docItem.createSpan({
					text: label,
					cls: 'dashboard-modal-doc-name',
				});

				const removeBtn = createIconButton(docItem, 'x', t('common.remove', { name: label }), 'dashboard-modal-doc-remove');
				removeBtn.addEventListener('click', () => {
					this.linkedPaths = this.linkedPaths.filter((_, i) => i !== idx);
					renderDocs();
					renderSearchResults();
					refreshKeys();
					const buttons = docsList.querySelectorAll<HTMLButtonElement>('.dashboard-modal-doc-remove');
					(buttons[idx] ?? buttons[idx - 1] ?? searchInput).focus();
				});
			});
		};

		renderDocs();

		// Search with multi-select
		const searchInput = createModalInputField(form, {
			label: t('cardEdit.searchDocs'),
			type: 'search',
			placeholder: t('quickLinks.typeToSearch'),
		});
		const searchResults = searchInput.parentElement!.createDiv({ cls: 'dashboard-modal-search-results' });

		const renderSearchResults = () => {
			searchResults.empty();
			const q = searchInput.value.toLowerCase().trim();
			if (!q) return;

			const files = searchFiles(this.app.vault.getMarkdownFiles(), q, 8);

			if (files.length === 0) {
				searchResults.createDiv({ cls: 'dashboard-modal-search-hint', attr: { role: 'status' }, text: t('quickLinks.noDocsFound') });
				return;
			}

			for (const file of files) {
				const selected = this.linkedPaths.includes(file.path);
				const item = searchResults.createDiv({ cls: 'dashboard-modal-search-item' + (selected ? ' is-selected' : '') });

				const check = item.createDiv({ cls: 'dashboard-modal-search-check' });
				if (selected) {
					setIcon(check, 'check');
				}

				const info = item.createDiv({ cls: 'dashboard-modal-search-info' });
				info.createSpan({ text: file.basename, cls: 'dashboard-modal-search-name' });
				info.createSpan({ text: file.path, cls: 'dashboard-modal-search-path' });

				item.addEventListener('click', () => {
					if (!this.app.vault.getFileByPath(file.path)) return;
					if (selected) this.linkedPaths = this.linkedPaths.filter(path => path !== file.path);
					else this.linkedPaths.push(file.path);
					renderDocs();
					renderSearchResults();
					refreshKeys();
				});
			}
		};

		const { refresh: refreshKeys, query } = resultKeys(searchInput, searchResults, '.dashboard-modal-search-item', {
			multi: true, onQuery: renderSearchResults,
		});
		searchInput.addEventListener('focus', query);

		const { confirm: saveBtn } = createSaveActions(form, async () => {
			const body = withDocPaths(this.card.body, this.linkedPaths);
			if (await this.onSave({
				title: titleInput.value.trim() || this.card.title,
				body,
				coverImage: coverInput.value.trim(),
			}) !== false) this.close();
		}, () => this.close());

		titleInput.addEventListener('keydown', (e) => {
			if (!e.isComposing && !e.defaultPrevented && e.key === 'Enter') {
				e.preventDefault();
				saveBtn.click();
			}
		});
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}
