import { bindActionMenu } from '../../ui/action-menu';
import { CardDrag } from '../../ui/card-drag';
import { handleAsync } from '../../utils/async';
import { editable } from '../../ui/keyboard';
import { addReorderHandle } from '../../ui/reorder';
import { createIconButton } from '../../ui/icon-button';
import { type App } from 'obsidian';
import type { DashboardCard, RenderCallbacks } from '../../core/types';
import { t } from '../../core/i18n';
import { bindInlineEdit, rememberControl } from '../../ui/inline-edit';
import { attachFileSuggest } from '../../ui/file-suggest';
import { renderTextWithLinks } from '../../ui/rich-text';
import { createReminderButton } from './reminder-popup';

const taskDrag = new CardDrag<{ cardId: string; taskIndex: number }>();

export function renderTaskBody(container: HTMLElement, card: DashboardCard, callbacks: RenderCallbacks, app: App): void {
	const list = container.createDiv({ cls: 'dashboard-task-list' });
	list.dataset.cardId = card.id;

	// When the list is empty, make it a drop target so tasks can be dragged in
	list.addEventListener('dragover', (e) => {
		const taskDragSource = taskDrag.get(e);
		if (!taskDragSource) return;
		if (taskDragSource.cardId === card.id) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		list.addClass('dashboard-task-list--drop-target');
	});

	list.addEventListener('dragleave', (e) => {
		if (!list.contains(e.relatedTarget as Node)) {
			list.removeClass('dashboard-task-list--drop-target');
		}
	});

	list.addEventListener('drop', (e) => {
		e.preventDefault();
		list.removeClass('dashboard-task-list--drop-target');
		const taskDragSource = taskDrag.get(e);
		if (!taskDragSource) return;
		if (taskDragSource.cardId === card.id) return;
		callbacks.onTaskMoveToCard(taskDragSource.cardId, taskDragSource.taskIndex, card.id, card.tasks.length);
	});

	card.tasks.forEach((task, index) => {
		const item = list.createDiv({ cls: 'dashboard-task-item' });
		const depth = task.markdown?.depth ?? 0;
		if (depth) {
			item.dataset.subtask = 'true';
			item.style.setProperty('--task-depth', String(Math.min(depth, 4)));
		}
		item.draggable = !depth;
		item.dataset.taskIndex = String(index);
		item.dataset.cardId = card.id;

		const checkbox = item.createEl('input', {
			cls: 'dashboard-task-checkbox',
			attr: { type: 'checkbox' },
		});
		checkbox.checked = task.checked;
		checkbox.addEventListener('change', () => {
			const restore = checkbox.matches(':focus-visible') ? rememberControl(checkbox, '.dashboard-task-checkbox') : undefined;
			callbacks.onCheckboxToggle(card.id, index, checkbox.checked);
			restore?.();
		});

		const label = item.createSpan({
			cls: task.checked ? 'dashboard-task-text dashboard-task-text--done' : 'dashboard-task-text',
		});
		label.id = 'db-task-' + crypto.randomUUID();
		checkbox.setAttribute('aria-labelledby', label.id);
		renderTextWithLinks(label, task.text, app);
		const edit = () => {
			if (label.querySelector('textarea')) return;
			label.empty();

			// Disable dragging on the parent item while editing
			item.setAttribute('draggable', 'false');

			const textarea = label.createEl('textarea', {
				cls: 'dashboard-task-edit-textarea',
				text: task.text,
				attr: { 'aria-label': t('ui.task') },
			});

			// Auto-size: fit content and expand as user types
			const autoResize = () => {
				textarea.setCssProps({ 'height': 'auto' });
				textarea.setCssProps({ 'height': textarea.scrollHeight + 'px' });
			};
			autoResize();

			textarea.focus();
			textarea.setSelectionRange(textarea.value.length, textarea.value.length);

			bindInlineEdit(textarea, save => {
				// 主页中的一条任务占一行，续行不能落入卡片正文。
				const newText = textarea.value.trim().replace(/\s*\n\s*/g, ' ');
				if (save && newText && newText !== task.text) {
					return callbacks.onTaskEdit(card, index, newText);
				} else {
					label.empty();
					renderTextWithLinks(label, task.text, app);
				}
				item.draggable = !depth;
				return;
			}, '.dashboard-task-text');
			textarea.addEventListener('input', autoResize);
		};
		editable(label, edit);

		const delBtn = createIconButton(item, 'x', t('renderer.deleteTask'), 'dashboard-task-delete');
		delBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			callbacks.onTaskDelete(card.id, index);
		});

		createReminderButton(item, card.id, index, task, callbacks);
		if (depth) {
			const menu = createIconButton(item, 'ellipsis', t('actions.more'), 'dashboard-reorder');
			bindActionMenu(menu, () => [[
				{ label: t('access.editItem'), run: edit },
				{ label: t('renderer.deleteTask'), run: () => delBtn.click() },
			]]);
			return;
		}
		const roots = '.dashboard-task-item:not([data-subtask])';
		addReorderHandle(item, {
			list: '.dashboard-task-list[data-card-id]', row: roots,
			edit, removeLabel: t('renderer.deleteTask'), remove: () => delBtn.click(),
			move: (position, id, target) => {
				const dest = target.querySelectorAll<HTMLElement>(roots)[position];
				const to = dest ? Number(dest.dataset.taskIndex) : target.querySelectorAll('.dashboard-task-item').length;
				if (id && id !== card.id) callbacks.onTaskMoveToCard(card.id, index, id, to);
				else callbacks.onTaskReorder(card.id, index, to);
			},
		});

		item.addEventListener('dragstart', (e) => {
			e.stopPropagation();
			taskDrag.start(item, { cardId: card.id, taskIndex: index });
			item.addClass('dashboard-task-item--dragging');
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', String(index));
			}
		});

		item.addEventListener('dragend', () => {
			item.removeClass('dashboard-task-item--dragging');
			item.closest('.reman-workspace-root')?.querySelectorAll('.dashboard-task-item--drag-over').forEach(el => {
				(el as HTMLElement).removeClass('dashboard-task-item--drag-over');
			});
			taskDrag.end(item);
		});

		item.addEventListener('dragover', (e) => {
			e.preventDefault();
			e.stopPropagation();
			const taskDragSource = taskDrag.get(e);
			if (!taskDragSource) return;
			if (taskDragSource.cardId === card.id && taskDragSource.taskIndex === index) return;
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = 'move';
			}
			item.closest('.reman-workspace-root')?.querySelectorAll('.dashboard-task-item--drag-over').forEach(el => {
				(el as HTMLElement).removeClass('dashboard-task-item--drag-over');
			});
			item.addClass('dashboard-task-item--drag-over');
		});

		item.addEventListener('dragleave', () => {
			item.removeClass('dashboard-task-item--drag-over');
		});

		item.addEventListener('drop', (e) => {
			e.preventDefault();
			e.stopPropagation();
			item.removeClass('dashboard-task-item--drag-over');
			const taskDragSource = taskDrag.get(e);
			if (!taskDragSource) return;
			if (taskDragSource.cardId === card.id && taskDragSource.taskIndex === index) return;

			if (taskDragSource.cardId === card.id) {
				callbacks.onTaskReorder(card.id, taskDragSource.taskIndex, index);
			} else {
				callbacks.onTaskMoveToCard(taskDragSource.cardId, taskDragSource.taskIndex, card.id, index);
			}
		});
	});

	const addRow = container.createDiv({ cls: 'dashboard-task-add' });
	const input = addRow.createEl('input', {
		cls: 'dashboard-task-input',
		attr: { type: 'text', 'aria-label': t('ui.addTask'), placeholder: t('renderer.addTask') },
	});
	const taskSuggest = attachFileSuggest(input, app);
	input.addEventListener('keydown', handleAsync(async (e: KeyboardEvent) => {
		if (input.readOnly || e.isComposing || e.defaultPrevented || taskSuggest.isActive()) return;
		if (e.key === 'Enter' && input.value.trim()) {
			const restore = rememberControl(input, '.dashboard-task-add input');
			input.readOnly = true;
			if (await callbacks.onTaskAdd(card.id, input.value.trim())) input.value = '';
			input.readOnly = false;
			restore();
		}
	}));

	if (card.tasks.length > 0) {
		const checkedCount = card.tasks.filter(t => t.checked).length;
		const total = card.tasks.length;
		const percent = Math.round((checkedCount / total) * 100);

		const progressWrap = container.createDiv({ cls: 'dashboard-progress' });
		const bar = progressWrap.createDiv({ cls: 'dashboard-progress-bar' });
		bar.createDiv({
			cls: 'dashboard-progress-fill',
			attr: { style: `width: ${percent}%` },
		});
		progressWrap.createSpan({
			cls: 'dashboard-progress-text',
			text: `${percent}%`,
		});
	}
}
