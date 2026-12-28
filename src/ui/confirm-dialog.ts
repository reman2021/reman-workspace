import { Notice, type App } from 'obsidian';
import { confirmDialog } from '@reman/obsidian-ui';
import { returnFocus } from './return-focus';
import { t } from '../core/i18n';
import { initializeDashboardModal } from './theme';

interface ConfirmOptions {
	source?: HTMLElement | null;
	title: string;
	message: string;
	confirmText?: string;
	danger?: boolean;
	/** 返回 false 时业务层已提示原因，保留确认框以便重试。 */
	commit?: () => Promise<boolean>;
}

export function showConfirmDialog(app: App, options: ConfirmOptions): Promise<boolean> {
	const trigger = (options.source?.ownerDocument ?? window.activeDocument ?? document).activeElement;
	const { source, commit, ...dialog } = options;
	return confirmDialog(app, {
		...dialog,
		onConfirm: commit,
		onError: () => { new Notice(t('actions.failed')); },
		initialize: (modal, title) => {
			initializeDashboardModal(modal, title, source ?? trigger?.closest<HTMLElement>('.dashboard-modal, .reman-workspace-root'));
		},
		cancelText: t('common.cancel'),
		confirmText: options.confirmText ?? t('common.delete'),
		danger: options.danger ?? true,
	}).finally(() => {
		returnFocus(trigger);
	});
}
