import { closePopupsIn } from '../../ui/anchored-popup';
import { createIconButton } from '../../ui/icon-button';
import type { RenderCallbacks, TaskItem } from '../../core/types';
import { t } from '../../core/i18n';
import { openDatePicker } from '../../ui/date-picker';
import { rememberControl } from '../../ui/inline-edit';

function isReminderOverdue(reminder: string): boolean {
	const now = new Date();
	const parts = reminder.trim().split(/\s+/);
	if (parts.length < 2) return false;
	const dateStr = parts[0]!;
	const timeStr = parts[1]!;
	const [year, month, day] = dateStr.split('-').map(Number);
	const [hour, min] = timeStr.split(':').map(Number);
	if (!year || !month || !day) return false;
	const due = new Date(year, month - 1, day, hour ?? 0, min ?? 0);
	return now >= due;
}

export function createReminderButton(
	taskItem: HTMLElement,
	cardId: string,
	taskIndex: number,
	task: TaskItem,
	callbacks: RenderCallbacks,
): HTMLElement {
	const btn = createIconButton(taskItem, task.reminder ? 'bell-ring' : 'bell',
		t(task.reminder ? 'reminder.editReminder' : 'reminder.setReminder'), 'dashboard-task-reminder-btn');
	btn.draggable = false;
	btn.setAttribute('aria-haspopup', 'dialog');
	btn.setAttribute('aria-expanded', 'false');
	btn.setAttribute('aria-description', task.reminder ? task.text + ' · ' + task.reminder : task.text);
	if (task.reminder) {
		btn.addClass('dashboard-task-reminder-btn--active');
		if (!task.checked && isReminderOverdue(task.reminder)) btn.addClass('dashboard-task-reminder-btn--overdue');
	}

	btn.addEventListener('click', (e) => {
		e.stopPropagation();
		e.preventDefault();
		showReminderPopup(btn, cardId, taskIndex, task, callbacks);
	});

	return btn;
}

function showReminderPopup(
	anchorBtn: HTMLElement,
	cardId: string,
	taskIndex: number,
	task: TaskItem,
	callbacks: RenderCallbacks,
): void {
	const expanded = anchorBtn.getAttribute('aria-expanded') === 'true';
	closePopupsIn(anchorBtn.closest('.reman-workspace-root') ?? anchorBtn);
	if (expanded) return;

	const [initial = '', time = '09:00'] = task.reminder?.trim().split(/\s+/) ?? [];
	const restore = rememberControl(anchorBtn, '.dashboard-task-reminder-btn');
	const update = async (value?: string) => {
		const saved = await callbacks.onTaskReminderEdit(cardId, taskIndex, value);
		if (saved) restore();
		return saved;
	};
	openDatePicker(anchorBtn, {
		initial, time,
		label: t(task.reminder ? 'reminder.editReminder' : 'reminder.setReminder'),
		onSave: (date, clock) => update(date + ' ' + clock),
		onClear: task.reminder ? () => update() : undefined,
	});
}
