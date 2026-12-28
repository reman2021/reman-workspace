import { createButton } from '@reman/obsidian-ui';
import { chartChoice, dayChoices } from './choices';
import { clearFieldError, showFieldError } from '../../ui/field-error';
import { App } from 'obsidian';
import type { TrackerConfig, TrackerStyle } from '../../core/types';
import { suggestTrackerKeys } from './service';
import { t } from '../../core/i18n';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { createSaveActions, createModalInputField } from '../../ui/modal-form';

export class TrackerConfigModal extends DashboardModal {
	private onSave: (title: string, config: TrackerConfig) => void | Promise<boolean>;

	private daysValue = 30;
	private styleValue: TrackerStyle = 'line';

	constructor(
		app: App,
		onSave: (title: string, config: TrackerConfig) => void | Promise<boolean>,
	) {
		super(app);
		this.onSave = onSave;
	}

	onOpen(): void {
		const { contentEl } = this;
		initializeDashboardModal(this, t('tracker.configTitle'));

		const form = contentEl.createDiv({ cls: 'dashboard-modal-form' });

		// Frontmatter key input
		const keyInput = createModalInputField(form, {
			label: t('tracker.keyLabel'),
			placeholder: t('tracker.keyPlaceholder'),
			fieldClass: 'chart-config-field',
		});
		const keyField = keyInput.parentElement!;
		keyInput.required = true;

		// Suggested keys
		const suggestions = suggestTrackerKeys(this.app);
		if (suggestions.length > 0) {
			const sugWrap = keyField.createDiv({ cls: 'tracker-key-suggestions' });
			sugWrap.createDiv({ cls: 'tracker-key-suggestions-label', text: t('tracker.keySuggestions') });
			const tagRow = sugWrap.createDiv({ cls: 'tracker-key-tags' });
			for (const k of suggestions.slice(0, 8)) {
				const tag = createButton(tagRow, k, 'tracker-key-tag');
				tag.addEventListener('click', () => {
					keyInput.value = k;
					clearFieldError(keyInput);
				});
			}
		}

		const styles: Record<TrackerStyle, string> = {
			line: t('tracker.styleLine'), heatmap: t('tracker.styleHeatmap'), bar: t('tracker.styleBar'),
		};
		chartChoice<TrackerStyle>(form, t('tracker.styleLabel'), ['line', 'heatmap', 'bar'], this.styleValue,
			style => styles[style], style => { this.styleValue = style; });
		dayChoices(form, [7, 14, 30, 90, 180, 365], this.daysValue, days => { this.daysValue = days; });

		// Actions
		const { confirm: saveBtn } = createSaveActions(form, async () => {
			const key = keyInput.value.trim();
			if (!key) return showFieldError(keyInput, t('field.keyRequired'));
			if (await this.onSave(key, { key, days: this.daysValue, style: this.styleValue }) !== false) this.close();
		}, () => this.close());

		keyInput.addEventListener('keydown', (e) => {
			if (!e.isComposing && !e.defaultPrevented && !e.repeat && e.key === 'Enter') {
				e.preventDefault();
				saveBtn.click();
			}
		});

		keyInput.focus();
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}
}
