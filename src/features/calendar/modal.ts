import { watchLocalDay } from '../../utils/local-day';
import { closePopupsIn } from '../../ui/anchored-popup';
import { openDatePicker } from '../../ui/date-picker';
import { showFieldError } from '../../ui/field-error';
import { createButton } from '@reman/obsidian-ui';
import { createIconButton } from '../../ui/icon-button';
import { type App, type EventRef, Menu, Notice, setIcon, type TFile } from 'obsidian';
import { getLanguage, t } from '../../core/i18n';
import type { DashboardSettings } from '../../core/types';
import { showConfirmDialog } from '../../ui/confirm-dialog';
import { createModalInputField, createModalTextareaField, createSaveActions } from '../../ui/modal-form';
import { moveDay } from '../../utils/calendar-day';
import { DashboardModal } from '../../ui/dashboard-modal';
import { runSubmission } from '../../ui/submission';
import { initializeDashboardModal } from '../../ui/theme';
import { calendarStatuses, dayKey, localDay, monthDays, parseCalendar, type CalendarEntry, type CalendarItem, type CalendarStatus } from './model';
import { calendarPath, saveCalendar } from './store';
import { createCalendarFields } from './fields';
import { CalendarDrag } from './drag';

function saveError(err: unknown): string {
	const known = ['calendar.invalid', 'calendar.conflict', 'calendar.format', 'calendar.badPath', 'calendar.duplicate'];
	return err instanceof Error && known.some(k => t(k) === err.message) ? err.message : t('calendar.writeFailed');
}

export class CalendarModal extends DashboardModal {
	private readonly lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
	private readonly narrow = (this.contentEl.ownerDocument.defaultView ?? window).matchMedia('(max-width: 640px)');
	private refs: EventRef[] = [];
	private version = 0;
	private stopDay?: () => void;
	private editing = false;
	private updating = false;
	private statusMenu?: Menu;
	private overflow?: ResizeObserver;
	private expanded = false;
	private readonly drag = new CalendarDrag(this.contentEl, (entry, date) => void this.updateEvent(entry, { date }));
	private closed = false;
	private selected: Date;
	private file: TFile | null = null;
	private path = '';
	private lastText?: string;
	private entries: CalendarEntry[] = [];

	constructor(app: App, private settings: () => DashboardSettings, date: Date, private done: () => void) {
		super(app);
		this.selected = localDay(dayKey(date));
	}

	onOpen(): void {
		initializeDashboardModal(this, t('calendar.title'));
		const vault = this.app.vault;
		const changed = (file: { path: string }, previous?: string) => {
			if (file === this.file || file.path === this.path || previous === this.path ||
				(previous && this.path.startsWith(previous + '/'))) void this.refresh();
		};
		this.refs = [
			vault.on('create', changed), vault.on('modify', changed),
			vault.on('delete', changed), vault.on('rename', changed),
		];
		this.stopDay = watchLocalDay(this.contentEl.ownerDocument, day => {
			this.contentEl.querySelector('.db-cal-day[aria-current]')?.removeAttribute('aria-current');
			this.contentEl.querySelector('[data-date="' + day + '"] .db-cal-day')?.setAttribute('aria-current', 'date');
		});
		this.narrow.addEventListener('change', this.resize);
		void this.refresh(dayKey(this.selected));
	}

	onClose(): void {
		this.closed = true;
		this.stopDay?.();
		this.clearMonth();
		this.version++;
		this.refs.forEach(ref => this.app.vault.offref(ref));
		this.narrow.removeEventListener('change', this.resize);
		this.contentEl.empty();
		this.done();
	}

	private clearMonth(): void {
		this.overflow?.disconnect();
		this.overflow = undefined;
		closePopupsIn(this.contentEl);
		this.statusMenu?.hide();
		this.drag.cancel();
	}

	private resize = () => {
		this.expanded = false;
		if (!this.editing && this.contentEl.querySelector('.db-cal-bar')) this.renderMonth();
	};

	private async refresh(focus?: string, statusOnly = false): Promise<void> {
		if (this.editing || this.updating || this.closed) return;
		const version = ++this.version;
		try {
			const path = calendarPath(this.settings());
			const file = this.app.vault.getFileByPath(path);
			const data = file ? await this.app.vault.read(file) : '';
			if (version !== this.version) return;
			if (!focus && this.file === file && this.path === path && this.lastText === data &&
				this.contentEl.querySelector('.db-cal-bar')) return;
			this.lastText = data;
			this.path = path;
			this.file = file;
			const entries = parseCalendar(data).entries;
			if (statusOnly && this.patchStatus(entries, focus)) return;
			this.entries = entries;
			this.renderMonth(focus);
		} catch (error) {
			if (version !== this.version) return;
			this.clearMonth();
			this.contentEl.empty();
			this.contentEl.createDiv({ text: error instanceof Error && error.message === t('calendar.badPath')
				? error.message : t('calendar.failed'), attr: { role: 'alert' } });
			createButton(this.contentEl, t('calendar.retry')).onclick = () => void this.refresh();
		}
	}

	// 只有状态行发生变化时保留日程按钮及拖放绑定，同步更新下一次写回所需的原文。
	private patchStatus(entries: CalendarEntry[], focus?: string): boolean {
		if (entries.length !== this.entries.length || !this.contentEl.querySelector('.db-cal-bar')) return false;
		const changes = [];
		for (const [i, next] of entries.entries()) {
			const old = this.entries[i]!;
			if (old.raw === next.raw && old.line === next.line && old.date === next.date && old.ambiguous === next.ambiguous) continue;
			if (!old.status || !next.status || old.line !== next.line || old.date !== next.date || old.title !== next.title
				|| old.time !== next.time || old.notes !== next.notes || old.icon !== next.icon || old.ambiguous !== next.ambiguous) return false;
			changes.push({ old, next });
		}
		for (const { old, next } of changes) {
			Object.assign(old, next);
			const trigger = this.contentEl.querySelector<HTMLElement>('[data-focus="status' + old.line + '"]');
			if (!trigger) continue;
			trigger.setAttribute('aria-label', t('calendar.' + next.status));
			trigger.querySelector('.db-cal-status')?.setAttribute('data-status', next.status!);
		}
		if (focus) this.contentEl.querySelector<HTMLElement>('[data-focus="' + focus + '"]')?.focus({ preventScroll: true });
		return true;
	}

	private renderMonth(focus?: string): void {
		this.clearMonth();
		const root = this.contentEl;
		const active = root.ownerDocument.activeElement;
		const restore = focus ?? (active instanceof root.ownerDocument.defaultView!.HTMLElement && root.contains(active) ? active.dataset.focus : undefined);
		root.empty();
		root.scrollTop = 0;
		this.modalEl.addClass('modal--db-calendar');
		this.titleEl.setText(t('calendar.title'));
		const compact = this.narrow.matches;
		const key = dayKey(this.selected);
		const today = dayKey(new Date());
		const bar = root.createDiv('db-cal-bar');
		bar.createEl('strong', { text: this.selected.toLocaleDateString(this.lang, { month: 'long', year: 'numeric' }),
			attr: { 'aria-live': 'polite' } });
		const previous = createIconButton(bar, 'chevron-left', t('calendar.prev'));
		const now = createButton(bar, t('calendar.today'), 'db-cal-today');
		const next = createIconButton(bar, 'chevron-right', t('calendar.next'));
		for (const [idx, button] of [previous, now, next].entries()) button.dataset.focus = 'nav' + idx;
		previous.onclick = () => this.step(-1);
		next.onclick = () => this.step(1);
		now.onclick = () => { this.selected = localDay(dayKey(new Date())); this.renderMonth(); };
		if (this.expanded) {
			bar.empty();
			const back = createButton(bar, t('calendar.back'));
			back.dataset.focus = 'back';
			back.onclick = () => { this.expanded = false; this.renderMonth(key); };
		} else if (!compact) {
			const add = createIconButton(bar, 'plus', t('calendar.add'), 'mod-cta');
			add.dataset.focus = 'nav3';
			add.onclick = () => this.edit(key);
		}

		const byDate = new Map<string, CalendarEntry[]>();
		for (const item of this.entries) {
			const items = byDate.get(item.date) ?? [];
			items.push(item);
			byDate.set(item.date, items);
		}
		for (const items of byDate.values()) items.sort((a, b) => a.time.localeCompare(b.time));

		const days = monthDays(this.selected);
		const shortDate = new Intl.DateTimeFormat(this.lang, { month: 'short', day: 'numeric' });
		const grid = root.createDiv('db-cal-grid');
		for (const day of days.slice(0, 7)) {
			grid.createDiv({ cls: 'db-cal-weekday', text: day.toLocaleDateString(this.lang, {
				weekday: compact ? 'narrow' : 'short',
			}) });
		}
		const Observer = root.ownerDocument.defaultView?.ResizeObserver;
		if (!compact && !this.expanded && Observer) {
			this.overflow = new Observer(entries => {
				for (const { target } of entries) this.fitDay(target as HTMLElement);
			});
		}
		for (const date of this.expanded ? [] : days) {
			const day = dayKey(date);
			const items = byDate.get(day) ?? [];
			const cell = grid.createDiv('db-cal-cell');
			cell.dataset.date = day;
			cell.toggleClass('is-adjacent', date.getMonth() !== this.selected.getMonth());
			cell.toggleClass('is-weekend', [0, 6].includes(date.getDay()));
			cell.toggleClass('is-selected', key === day);
			cell.toggleClass('has-events', items.length > 0);
			const button = createButton(cell, '', 'db-cal-day');
			button.dataset.focus = day;
			button.tabIndex = day === key ? 0 : -1;
			button.onkeydown = event => {
				if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
				const target = moveDay(date, event.key);
				if (!target) return;
				event.preventDefault();
				event.stopPropagation();
				this.selected = target;
				this.renderMonth(dayKey(target));
			};
			const label = shortDate.format(date);
			button.setAttribute('aria-label', items.length ? label + ' · ' + t('calendar.count', { n: items.length }) : label);
			button.setAttribute('aria-description', compact ? String(date.getFullYear()) : date.getFullYear() + ' · ' + t('calendar.add'));
			if (!compact) {
				const hint = button.createSpan({ cls: 'db-cal-add-hint', attr: { 'aria-hidden': 'true' } });
				setIcon(hint, 'plus');
			}
			if (day === today) button.setAttribute('aria-current', 'date');
			if (compact) button.setAttribute('aria-pressed', String(key === day));
			button.createSpan({ cls: 'db-cal-number', text: String(date.getDate()) });
			button.onclick = () => {
				if (compact) { this.selected = date; this.renderMonth(day); }
				else this.edit(day);
			};
			if (!compact && items.length) {
				const list = cell.createDiv('db-cal-items');
				for (const item of items) this.eventButton(list, item);
				if (items.length > 1) {
					const more = createButton(list, '', 'db-cal-overflow');
					more.hidden = true;
					more.onclick = () => {
						this.selected = date;
						this.expanded = true;
						this.renderMonth('back');
					};
					this.overflow?.observe(list);
					this.fitDay(list);
				}
			}
		}
		if (this.expanded) grid.remove();
		if (compact || this.expanded) {
			const list = root.createDiv('db-cal-agenda');
			const line = list.createDiv('db-cal-bar');
			line.createEl('strong', { text: this.selected.toLocaleDateString(this.lang, {
				month: 'short', day: 'numeric', weekday: 'short',
			}) });
			createButton(line, t('calendar.add')).onclick = () => this.edit(key);
			const items = byDate.get(key) ?? [];
			if (!items.length) list.createDiv({ cls: 'db-cal-info', text: t('calendar.empty') });
			for (const item of items) this.eventButton(list, item);
		}
		if (restore) {
			const target = root.querySelector<HTMLElement>('[data-focus="' + restore + '"]')
				?? root.querySelector<HTMLElement>('.db-cal-day[tabindex="0"], [data-focus="back"]');
			target?.focus({ preventScroll: true });
			if (focus) target?.scrollIntoView({ block: 'nearest' });
		}
	}

	private fitDay(list: HTMLElement): void {
		const more = list.querySelector<HTMLButtonElement>('.db-cal-overflow');
		const rows = Array.from(list.querySelectorAll<HTMLElement>('.db-cal-event-row'));
		if (!more || !rows.length || !list.clientHeight) return;
		rows[0]!.hidden = false;
		const win = list.ownerDocument.defaultView ?? window;
		const style = win.getComputedStyle(list);
		const space = list.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
		const gap = parseFloat(win.getComputedStyle(rows[1]!).marginTop) || 0;
		const height = rows[0]!.getBoundingClientRect().height;
		if (!height) return;
		let count = Math.floor((space + gap) / (height + gap));
		more.hidden = count >= rows.length;
		if (!more.hidden) {
			more.setText(t('calendar.more', { n: rows.length }));
			count = Math.max(0, Math.floor((space - more.offsetHeight) / (height + gap)));
			more.setText(t('calendar.more', { n: rows.length - count }));
		}
		rows.forEach((row, i) => { row.hidden = i >= count; });
	}

	private step(delta: number): void {
		const date = moveDay(this.selected, delta < 0 ? 'PageUp' : 'PageDown');
		if (!date) return;
		this.selected = date;
		this.renderMonth();
	}

	private eventButton(parent: HTMLElement, entry: CalendarEntry): void {
		const row = parent.createDiv('db-cal-event-row');
		const button = createButton(row, '', 'db-cal-event');
		button.setAttribute('aria-keyshortcuts', 'Shift+F10');
		button.oncontextmenu = event => {
			event.preventDefault();
			this.eventMenu(button, entry);
		};
		button.onkeydown = event => {
			if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
			event.preventDefault();
			this.eventMenu(button, entry);
		};
		if (parent.hasClass('db-cal-agenda')) {
			const more = createIconButton(row, 'ellipsis', t('actions.more'), 'db-cal-event-menu');
			more.setAttribute('aria-description', entry.title);
			more.setAttribute('aria-haspopup', 'menu');
			more.onclick = () => this.eventMenu(more, entry);
		}
		button.dataset.focus = 'event' + entry.line;
		button.setAttribute('aria-description', t('calendar.drag'));
		if (this.narrow.matches) {
			const grip = button.createSpan({ cls: 'db-cal-grip', attr: { 'aria-hidden': 'true' } });
			setIcon(grip, 'grip-vertical');
		}
		if (entry.icon) {
			const icon = button.createSpan({ cls: 'db-cal-icon', attr: { 'aria-hidden': 'true' } });
			setIcon(icon, entry.icon);
		}
		if (entry.time) button.createSpan({ text: entry.time, cls: 'db-cal-time' });
		button.createSpan({ text: entry.title, cls: 'db-cal-name' });
		const status = entry.status && t('calendar.' + entry.status);
		if (entry.status && status) {
			const trigger = createButton(row, '', 'db-cal-status-button');
			trigger.dataset.focus = 'status' + entry.line;
			trigger.setAttribute('aria-label', status);
			trigger.setAttribute('aria-description', t('calendar.switchStatus', { title: entry.title }));
			trigger.setAttribute('aria-haspopup', 'menu');
			trigger.setAttribute('aria-expanded', 'false');
			trigger.createSpan({ cls: 'db-cal-status', attr: { 'data-status': entry.status, 'aria-hidden': 'true' } });
			trigger.onclick = () => this.openStatusMenu(trigger, entry);
		}
		button.setAttribute('aria-label', [entry.time, entry.title].filter(Boolean).join(' '));
		this.drag.bind(button, entry, () => this.edit(entry.date, entry));
	}

	private eventMenu(trigger: HTMLButtonElement, entry: CalendarEntry): void {
		if (this.updating || this.editing || this.closed) return;
		this.drag.cancel();
		this.statusMenu?.hide();
		const menu = this.statusMenu = new Menu();
		menu.addItem(item => item.setTitle(t('calendar.reschedule')).onClick(() => {
			if (!trigger.isConnected || this.closed) return;
			openDatePicker(trigger, {
				initial: entry.date, label: t('calendar.reschedule'),
				onSave: async date => date === entry.date || this.updateEvent(entry, { date }, true),
			});
		}));
		menu.addItem(item => item.setTitle(t('calendar.edit')).onClick(() => {
			if (trigger.isConnected) this.edit(entry.date, entry);
		}));
		menu.onHide(() => { if (this.statusMenu === menu) this.statusMenu = undefined; });
		const rect = trigger.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, trigger.ownerDocument);
	}

	private openStatusMenu(trigger: HTMLButtonElement, entry: CalendarEntry): void {
		if (this.updating || this.editing || this.closed) return;
		this.drag.cancel();
		this.statusMenu?.hide();
		const menu = new Menu();
		this.statusMenu = menu;
		trigger.setAttribute('aria-expanded', 'true');
		for (const status of calendarStatuses) {
			menu.addItem(item => item.setTitle(t('calendar.' + status))
				.setChecked(status === entry.status)
				.onClick(() => {
					if (status !== entry.status && this.contentEl.contains(trigger)) {
						void this.updateEvent(entry, { status });
					}
				}));
		}
		menu.onHide(() => {
			trigger.setAttribute('aria-expanded', 'false');
			if (this.statusMenu === menu) this.statusMenu = undefined;
		});
		const rect = trigger.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, trigger.ownerDocument);
	}

	private async save(entry: CalendarEntry | null, item: CalendarItem | null): Promise<void> {
		if (calendarPath(this.settings()) !== this.path) throw new Error(t('calendar.conflict'));
		await saveCalendar(this.app, this.path, this.file, entry, item);
		if (item && (this.editing || entry?.date !== item.date)) this.selected = localDay(item.date);
	}

	private async updateEvent(entry: CalendarEntry, patch: { date: string } | { status: CalendarStatus }, fromPicker = false): Promise<boolean> {
		if (this.updating || this.editing || this.closed) return false;
		let saved = false;
		this.updating = true;
		this.version++;
		try {
			await runSubmission(this.contentEl, () => this.save(entry, { ...entry, ...patch }));
			saved = true;
		} catch (err) {
			new Notice(saveError(err));
		} finally {
			this.updating = false;
			if (saved || !fromPicker) {
				await this.refresh('status' in patch ? 'status' + entry.line : dayKey(this.selected), 'status' in patch);
			}
		}
		return saved;
	}

	private edit(day: string, entry: CalendarEntry | null = null): void {
		if (this.updating || this.closed) return;
		this.clearMonth();
		this.version++;
		const origin = this.contentEl.ownerDocument.activeElement;
		const focus = origin instanceof this.contentEl.ownerDocument.defaultView!.HTMLElement && this.contentEl.contains(origin) ? origin.dataset.focus : undefined;
		this.editing = true;
		this.modalEl.removeClass('modal--db-calendar');
		this.titleEl.setText(t(entry ? 'calendar.edit' : 'calendar.add'));
		this.contentEl.empty();
		const form = this.contentEl.createDiv('dashboard-modal-form db-cal-form');
		const title = createModalInputField(form, { label: t('calendar.name'), value: entry?.title });
		const row = form.createDiv('db-cal-fields');
		const date = createModalInputField(row, { label: t('calendar.date'), type: 'date', value: day });
		const time = createModalInputField(row, { label: t('calendar.time'), type: 'time', value: entry?.time });
		const details = createCalendarFields(form, entry);
		const notes = createModalTextareaField(form, { label: t('calendar.notes'), rows: 4, value: entry?.notes });
		title.required = date.required = true;
		if (!this.file) form.createDiv({ cls: 'db-cal-info', text: t('calendar.missing', { path: this.path }) });
		const error = form.createDiv({ cls: 'db-cal-error', attr: { role: 'alert' } });
		let busy = false;
		const back = async (cancel = false) => {
			this.editing = false;
			await this.refresh(cancel && focus ? focus : dayKey(this.selected));
		};
		const submit = async (item: CalendarItem | null) => {
			if (busy || this.closed) return;
			busy = true;
			try {
				await this.save(entry, item);
				await back();
			} catch (err) {
				error.setText(saveError(err));
			} finally {
				busy = false;
			}
		};
		const actions = createSaveActions(form, async () => {
			error.empty();
			if (!title.value.trim()) return showFieldError(title, t('field.title'));
			if (!date.value || !date.validity.valid) return showFieldError(date, t('field.date'));
			if (!time.validity.valid) return showFieldError(time, t('field.time'));
			await submit({ title: title.value.trim(), date: date.value, time: time.value, notes: notes.value, ...details() });
		}, () => { if (!busy) void back(true); });
		form.onkeydown = event => {
			if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
			event.preventDefault();
			event.stopPropagation();
			if (!busy) void back(true);
		};
		if (!this.file) actions.confirm.setText(t('calendar.create'));
		if (entry) {
			const remove = createButton(actions.actions, t('common.delete'), 'mod-warning');
			actions.actions.prepend(remove);
			remove.onclick = async () => {
				if (await showConfirmDialog(this.app, { source: this.contentEl, title: t('common.confirmDelete'),
					message: t('calendar.delete', { title: entry.title }) })) await runSubmission(this.contentEl, () => submit(null));
			};
		}
		title.onkeydown = event => {
			if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented || event.repeat) return;
			event.preventDefault();
			actions.confirm.click();
		};
		title.focus();
	}
}
