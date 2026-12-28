import { createButton } from '@reman/obsidian-ui';
import { dayChoices } from './choices';
import { clearFieldError, showFieldError } from '../../ui/field-error';
import { App, Notice } from 'obsidian';
import { maxTrackingDays, validTrackingDays } from './days';
import type { HeatmapItem } from '../../core/types';
import { suggestTrackerKeys } from './service';
import { t } from '../../core/i18n';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { createSaveActions, createModalInputField } from '../../ui/modal-form';

export class HeatmapConfigModal extends DashboardModal {
	private onSave: (item: HeatmapItem) => void | Promise<boolean>;
	private existing: HeatmapItem | null;

	private labelValue = '';
	private daysValue = 30;

	constructor(
		app: App,
		onSave: (item: HeatmapItem) => void | Promise<boolean>,
		existing?: HeatmapItem,
	) {
		super(app);
		this.onSave = onSave;
		this.existing = existing ?? null;
		if (existing) {
			this.labelValue = existing.label;
			this.daysValue = existing.days;
		}
	}

	onOpen(): void {
		const { contentEl } = this;
		initializeDashboardModal(this, t('heatmap.configTitle'));

		const form = contentEl.createDiv({ cls: 'dashboard-modal-form' });

		// Label input
		const labelInput = createModalInputField(form, {
			label: t('heatmap.labelLabel'),
			placeholder: t('heatmap.labelPlaceholder'),
			value: this.labelValue,
			fieldClass: 'chart-config-field',
		});
		labelInput.addEventListener('input', () => {
			this.labelValue = labelInput.value.trim();
		});

		// Frontmatter key input
		const keyInput = createModalInputField(form, {
			label: t('heatmap.keyLabel'),
			placeholder: t('heatmap.keyPlaceholder'),
			value: this.existing?.key,
			fieldClass: 'chart-config-field',
		});
		const keyField = keyInput.parentElement!;
		keyInput.required = true;

		// Suggested keys
		const suggestions = suggestTrackerKeys(this.app);
		if (suggestions.length > 0) {
			const sugWrap = keyField.createDiv({ cls: 'tracker-key-suggestions' });
			sugWrap.createDiv({ cls: 'tracker-key-suggestions-label', text: t('heatmap.keySuggestions') });
			const tagRow = sugWrap.createDiv({ cls: 'tracker-key-tags' });
			for (const k of suggestions.slice(0, 8)) {
				const tag = createButton(tagRow, k, 'tracker-key-tag');
				tag.addEventListener('click', () => {
					keyInput.value = k;
					clearFieldError(keyInput);
					if (!labelInput.value.trim()) {
						this.labelValue = k;
						labelInput.value = k;
					}
				});
			}
		}

		dayChoices(form, [30, 90, 180, 365], this.daysValue, days => { this.daysValue = days; });

		// Actions
		const { confirm: saveBtn } = createSaveActions(form, async () => {
			const key = keyInput.value.trim();
			if (!key) return showFieldError(keyInput, t('field.keyRequired'));
			if (!validTrackingDays(this.daysValue)) {
				new Notice(t('tracker.invalidDays', { max: maxTrackingDays }));
				form.querySelector<HTMLElement>('.chart-config-type-btn')?.focus();
				return;
			}
			const label = this.labelValue || key;
			if (await this.onSave({
				id: this.existing?.id ?? `hm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
				key,
				label,
				days: this.daysValue,
			}) !== false) this.close();
		}, () => this.close());

		keyInput.addEventListener('keydown', (e) => {
			if (!e.isComposing && !e.defaultPrevented && !e.repeat && e.key === 'Enter') {
				e.preventDefault();
				saveBtn.click();
			}
		});

		if (!this.existing) {
			labelInput.focus();
		} else {
			keyInput.focus();
		}
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}
