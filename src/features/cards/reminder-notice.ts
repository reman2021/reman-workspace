import { createModalActions } from '@reman/obsidian-ui';
import { App } from 'obsidian';
import { t } from '../../core/i18n';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';

export class ReminderNoticeModal extends DashboardModal {
	constructor(
		app: App,
		private taskText: string,
		private onDismiss: () => void | Promise<boolean>,
		private onSnooze: () => void | Promise<boolean>,
		private onClosed?: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		initializeDashboardModal(this, t('reminder.dueTitle'));
		this.contentEl.createDiv({ cls: 'dashboard-reminder-message', text: this.taskText });
		createModalActions(this.contentEl, {
			cls: 'dashboard-modal-actions dashboard-reminder-actions',
			cancelText: t('reminder.snooze'),
			confirmText: t('reminder.dismiss'),
			onCancel: () => { void this.saveSelection(this.onSnooze); },
			onConfirm: async () => {
				const saved = this.onDismiss();
				if (!saved || await saved) this.close();
			},
		});
	}

	onClose(): void {
		this.contentEl.empty();
		this.onClosed?.();
	}
}
