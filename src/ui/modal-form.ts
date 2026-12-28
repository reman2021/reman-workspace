import { t } from '../core/i18n';
import { createFields, createModalActions } from '@reman/obsidian-ui';

export const {
	createField: createModalField,
	createInput: createModalInputField,
	createTextarea: createModalTextareaField,
	createSelect: createModalSelectField,
} = createFields('reman-modal', 'dashboard-modal-field', 'dashboard-modal-input');

export function createSaveActions(parent: HTMLElement, onConfirm: () => void | Promise<void>, onCancel: () => void) {
	const controls = createModalActions(parent, {
		cls: 'dashboard-modal-actions',
		cancelText: t('common.cancel'),
		confirmText: t('common.save'),
		onConfirm,
		onCancel,
	});
	controls.confirm.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
	return controls;
}
