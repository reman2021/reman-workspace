import { Notice } from 'obsidian';
import { clearFieldError, showFieldError } from '../../ui/field-error';
import { createIconButton } from '../../ui/icon-button';
import { createModalInputField, createSaveActions } from '../../ui/modal-form';
import { handleAsync } from '../../utils/async';
import type DashboardPlugin from '../../main';
import type { TaskTemplate } from '../../core/types';
import { t } from '../../core/i18n';
import { showConfirmDialog } from '../../ui/confirm-dialog';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';

type TemplateSelectCallback = (template: TaskTemplate) => void | Promise<boolean>;

export class TemplatePickerModal extends DashboardModal {
	private plugin: DashboardPlugin;
	private onSelect: TemplateSelectCallback;
	private mode: 'pick' | 'edit' = 'pick';
	private editingTemplate: TaskTemplate | null = null;
	private original?: string;

	constructor(
		app: import('obsidian').App,
		plugin: DashboardPlugin,
		onSelect: TemplateSelectCallback,
	) {
		super(app);
		this.plugin = plugin;
		this.onSelect = onSelect;
	}

	onOpen(): void {
		this.render();
	}

	onClose(): void {
		const { contentEl } = this;
		contentEl.empty();
	}

	private getTemplates(): TaskTemplate[] {
		return this.plugin.settings.taskTemplates ?? [];
	}

	private saveTemplates(templates: TaskTemplate[]): Promise<void> {
		return this.plugin.saveSettings({ taskTemplates: templates });
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();

		if (this.mode === 'edit') {
			this.renderEditMode(contentEl);
			return;
		}

		const templates = this.getTemplates();

		initializeDashboardModal(this, t('template.selectTemplate'));

		const manageBtn = contentEl.createEl('button', {
			cls: 'template-modal-manage-btn',
			text: t('template.manageTemplates'),
		});
		manageBtn.addEventListener('click', () => {
			this.mode = 'edit';
			this.editingTemplate = null;
			this.render();
		});

		if (templates.length === 0) {
			const empty = contentEl.createDiv({ cls: 'template-modal-empty' });
			empty.createDiv({ text: t('template.empty') });
			const createBtn = empty.createEl('button', {
				cls: 'mod-cta',
				text: t('template.createFirst'),
			});
			createBtn.addEventListener('click', () => {
				this.editingTemplate = null;
				this.mode = 'edit';
				this.render();
			});
			return;
		}

		const list = contentEl.createDiv({ cls: 'template-modal-list' });

		let selected: TaskTemplate | undefined;

		for (const tmpl of templates) {
			const item = list.createEl('button', { cls: 'template-modal-item', attr: { type: 'button', 'aria-pressed': 'false' } });
			item.dataset.templateId = tmpl.id;

			const info = item.createDiv({ cls: 'template-modal-item-info' });
			info.createDiv({ cls: 'template-modal-item-name', text: tmpl.name });
			info.createDiv({
				cls: 'template-modal-item-count',
				text: t('template.taskCount', { count: tmpl.tasks.length }),
			});

			// Task preview
			if (tmpl.tasks.length > 0) {
				const preview = item.createDiv({ cls: 'template-modal-item-preview' });
				const maxPreview = 3;
				for (let i = 0; i < Math.min(tmpl.tasks.length, maxPreview); i++) {
					preview.createDiv({ cls: 'template-modal-item-preview-task', text: tmpl.tasks[i]! });
				}
				if (tmpl.tasks.length > maxPreview) {
					preview.createDiv({
						cls: 'template-modal-item-preview-more',
						text: `+${tmpl.tasks.length - maxPreview}`,
					});
				}
			}

			item.addEventListener('click', () => {
				list.querySelectorAll('.template-modal-item').forEach(el => {
					el.toggleClass('template-modal-item--selected', el === item);
					el.setAttribute('aria-pressed', String(el === item));
				});
				confirmBtn.disabled = false;
				selected = tmpl;
			});
		}

		const actions = contentEl.createDiv({ cls: 'template-modal-actions' });

		const confirmBtn = actions.createEl('button', {
			cls: 'mod-cta',
			text: t('template.confirm'),
		});
		confirmBtn.disabled = true;
		confirmBtn.addEventListener('click', () => {
			const choice = selected;
			if (choice) void this.saveSelection(() => this.onSelect(choice));
		});
	}

	private renderEditMode(contentEl: HTMLElement): void {
		const templates = this.getTemplates();
		const editing = this.editingTemplate;
		const editingExisting = this.original !== undefined;
		initializeDashboardModal(this, t(!editing ? 'template.manageTemplates' : editingExisting ? 'template.edit' : 'template.create'));

		const backBtn = contentEl.createEl('button', {
			cls: 'template-modal-back-btn',
			text: t('template.back'),
		});
		backBtn.addEventListener('click', () => {
			this.mode = 'pick';
			this.editingTemplate = null;
			this.render();
		});

		// Template list (when not editing a specific template)
		if (!editing) {
			if (templates.length > 0) {
				const existingList = contentEl.createDiv({ cls: 'template-modal-manage-list' });
				for (const tmpl of templates) {
					const row = existingList.createDiv({ cls: 'template-modal-manage-row' });
					row.createDiv({ cls: 'template-modal-manage-name', text: tmpl.name });
					row.createDiv({
						cls: 'template-modal-manage-count',
						text: t('template.taskCount', { count: tmpl.tasks.length }),
					});

					const editBtn = createIconButton(row, 'pencil', t('template.edit'), 'template-modal-manage-edit');
					editBtn.setAttribute('aria-description', tmpl.name);
					editBtn.addEventListener('click', () => {
						this.original = JSON.stringify(tmpl);
						this.editingTemplate = { ...tmpl, tasks: [...tmpl.tasks] };
						this.render();
					});

					const deleteBtn = createIconButton(row, 'trash-2', t('template.delete'), 'template-modal-manage-delete');
					deleteBtn.setAttribute('aria-description', tmpl.name);
					const tmplId = tmpl.id;
					deleteBtn.addEventListener('click', handleAsync(async () => {
						const confirmed = await showConfirmDialog(this.app, {
							source: contentEl,
							title: t('common.confirmDelete'),
							message: t('actions.deleteTemplate', { name: tmpl.name }),
							commit: async () => {
								const latest = this.getTemplates();
								const matches = latest.filter(item => item.id === tmplId);
								if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(tmpl)) {
									new Notice(t('actions.templateChanged'));
									return false;
								}
								await this.saveTemplates(latest.filter(item => item.id !== tmplId));
								return true;
							},
						});
						if (!confirmed) return;
						this.render();
						contentEl.querySelector<HTMLElement>('.template-modal-manage-edit, .template-modal-create-btn')?.focus();
					}));
				}
			}

			const createBtn = contentEl.createEl('button', {
				cls: 'template-modal-create-btn mod-cta',
				text: t('template.create'),
			});
			createBtn.addEventListener('click', () => {
				this.original = undefined;
				this.editingTemplate = {
					id: `tmpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
					name: '',
					tasks: [''],
				};
				this.render();
			});
			return;
		}

		// Edit form
		const form = contentEl.createDiv({ cls: 'template-modal-form' });

		const nameInput = createModalInputField(form, {
			fieldClass: 'template-modal-field', inputClass: 'template-modal-input',
			label: t('template.nameLabel'), placeholder: t('template.namePlaceholder'), value: editing.name,
		});

		const tasksField = form.createDiv({ cls: 'template-modal-field' });
		tasksField.createEl('label', { text: t('template.tasksLabel') });

		const taskList = tasksField.createDiv({ cls: 'template-modal-task-list' });

		const taskInputs: HTMLInputElement[] = [];

		const renderTaskInputs = () => {
			taskList.empty();
			taskInputs.length = 0;

			const tasks = editing.tasks.length ? editing.tasks : [''];
			for (let i = 0; i < tasks.length; i++) {
				const taskRow = taskList.createDiv({ cls: 'template-modal-task-row' });
				const input = taskRow.createEl('input', {
					cls: 'rm-input dashboard-modal-input template-modal-input',
					attr: {
						type: 'text',
						'aria-label': t('template.tasksLabel') + ' ' + (i + 1),
						placeholder: t('template.taskPlaceholder'),
						value: tasks[i] ?? '',
					},
				});
				taskInputs.push(input);

				const taskIndex = i;
				input.addEventListener('input', () => {
					const newTasks = [...editing.tasks];
					newTasks[taskIndex] = input.value;
					editing.tasks = newTasks;
					if (taskInputs[0] && input.value.trim()) clearFieldError(taskInputs[0]);
				});

				const removeBtn = createIconButton(taskRow, 'x', t('template.delete'), 'template-modal-task-remove');
				removeBtn.setAttribute('aria-description', t('template.tasksLabel') + ' ' + (i + 1));
				removeBtn.addEventListener('click', () => {
					const newTasks = editing.tasks.filter((_, idx) => idx !== taskIndex);
					editing.tasks = newTasks.length === 0 ? [''] : newTasks;
					renderTaskInputs();
					taskInputs[Math.min(taskIndex, taskInputs.length - 1)]?.focus();
				});
			}

			const addTaskBtn = taskList.createEl('button', {
				cls: 'template-modal-add-task',
				text: t('template.addTask'),
			});
			addTaskBtn.addEventListener('click', () => {
				editing.tasks = [...editing.tasks, ''];
				renderTaskInputs();
				const lastInput = taskInputs[taskInputs.length - 1];
				if (lastInput) {
					lastInput.focus();
				}
			});
		};

		renderTaskInputs();

		const back = () => {
			this.editingTemplate = null;
			this.mode = 'edit';
			this.render();
		};
		const { actions, confirm } = createSaveActions(form, async () => {
			const name = nameInput.value.trim();
			if (!name) {
				return showFieldError(nameInput, t('field.templateName'));
			}

			const tasks = editing.tasks.filter(task => task.trim() !== '');
			if (tasks.length === 0) {
				const first = taskInputs[0]!;
				return showFieldError(first, t('field.tasks'), first.parentElement!);
			}

			const saved: TaskTemplate = { ...editing, name, tasks: [...tasks] };

			const existing = [...this.getTemplates()];
			const matches = existing.filter(tmpl => tmpl.id === saved.id);
			if (matches.length > 1 || JSON.stringify(matches[0]) !== this.original) {
				new Notice(t('actions.templateChanged'));
				return;
			}
			const idx = existing.findIndex(tmpl => tmpl.id === saved.id);
			if (idx >= 0) {
				existing[idx] = saved;
			} else {
				existing.push(saved);
			}

			try {
				await this.saveTemplates(existing);
				back();
			} catch {
				new Notice(t('actions.failed'));
			}
		}, back);
		actions.addClass('template-modal-form-actions');
		form.onkeydown = event => {
			if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
			event.preventDefault();
			event.stopPropagation();
			if (!confirm.disabled) back();
		};

		nameInput.focus();
	}
}
