import { watchLocalDay } from '../utils/local-day';
import { createButton } from '@reman/obsidian-ui';
import { getLanguage, t } from '../core/i18n';
import { dayKey, localDay, monthDays, moveDay, validDay } from '../utils/calendar-day';
import { attachPopup } from './anchored-popup';
import { containTab, handleSaveKey } from './keyboard';
import { createIconButton } from './icon-button';
import { createSaveActions } from './modal-form';
import { runSubmission, releaseSubmission } from './submission';
import { inheritDashboardThemeVars } from './theme';

interface DatePickerOptions {
	initial: string;
	label: string;
	cls?: string;
	time?: string;
	min?: string;
	max?: string;
	onSave(date: string, time: string): void | Promise<boolean>;
	onClear?: () => void | Promise<boolean>;
}

export function openDatePicker(anchor: HTMLElement, options: DatePickerOptions): () => void {
	const popup = anchor.ownerDocument.body.createDiv({ cls: 'dashboard-task-reminder-popup',
		attr: { role: 'dialog', 'aria-label': options.label } });
	if (options.cls) popup.addClass(options.cls);
	inheritDashboardThemeVars(popup, anchor);
	anchor.setAttribute('aria-haspopup', 'dialog');
	anchor.setAttribute('aria-expanded', 'true');
	let today = dayKey(new Date());
	const min = options.min && validDay(options.min) ? options.min : '0001-01-01';
	const max = options.max && validDay(options.max) ? options.max : '9999-12-31';
	const clamp = (key: string) => key < min ? min : key > max ? max : key;
	let selected = clamp(validDay(options.initial) ? options.initial : today);
	containTab(popup);
	const locale = getLanguage() === 'zh' ? 'zh-CN' : 'en';
	const nav = popup.createDiv('dashboard-task-reminder-calendar-nav');
	const month = nav.createSpan({ attr: { 'aria-live': 'polite' } });
	const prev = createIconButton(nav, 'chevron-left', t('calendar.prev'));
	const now = createButton(nav, t('calendar.today'));
	const next = createIconButton(nav, 'chevron-right', t('calendar.next'));
	now.disabled = clamp(today) !== today;
	const grid = popup.createDiv('dashboard-task-reminder-calendar');
	const time = options.time === undefined ? null : popup.createEl('label', {
		cls: 'dashboard-task-reminder-time', text: t('reminder.time'),
	}).createEl('input', { type: 'time' });
	if (time) {
		time.required = true;
		time.value = options.time ?? '';
	}
	let saving = false;
	const finish = async (action?: () => void | Promise<boolean>) => {
		if (saving) return;
		saving = true;
		try {
			if (action && await action() === false) return;
		} finally {
			saving = false;
		}
		if (popup.isConnected) close();
		if (anchor.isConnected && anchor.ownerDocument.activeElement === anchor.ownerDocument.body) anchor.focus({ preventScroll: true });
	};
	const { actions } = createSaveActions(popup,
		async () => {
			if (time && !time.reportValidity()) { time.focus(); return; }
			await finish(() => options.onSave(selected, time?.value ?? ''));
		},
		() => void finish());
	actions.addClass('dashboard-task-reminder-popup-btns');
	popup.onkeydown = event => handleSaveKey(event, popup);
	if (options.onClear) {
		const clear = createButton(actions, t('reminder.clearReminder'), 'dashboard-task-reminder-clear');
		actions.prepend(clear);
		clear.onclick = () => void runSubmission(popup, () => finish(options.onClear));
	}

	function navigate(key: string): void {
		selected = clamp(key);
		render();
		grid.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
	}

	function render(): void {
		const cursor = localDay(selected);
		const days = monthDays(cursor);
		month.setText(cursor.toLocaleDateString(locale, { year: 'numeric', month: 'long' }));
		prev.disabled = selected.slice(0, 7) === min.slice(0, 7);
		next.disabled = selected.slice(0, 7) === max.slice(0, 7);
		grid.empty();
		for (const date of days.slice(0, 7)) {
			grid.createSpan({ cls: 'dashboard-task-reminder-calendar-header',
				text: date.toLocaleDateString(locale, { weekday: locale === 'zh-CN' ? 'narrow' : 'short' }) });
		}
		for (const date of days) {
			const key = dayKey(date);
			const adjacent = date.getMonth() !== cursor.getMonth();
			const button = createButton(grid, String(date.getDate()), 'dashboard-task-reminder-calendar-day');
			button.disabled = adjacent || key !== clamp(key);
			button.tabIndex = key === selected ? 0 : -1;
			button.setAttribute('aria-label', key);
			button.setAttribute('aria-pressed', String(key === selected));
			if (key === today) button.setAttribute('aria-current', 'date');
			button.onclick = () => navigate(key);
			button.onkeydown = event => {
				if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
				const target = moveDay(date, event.key);
				if (!target) return;
				event.preventDefault();
				event.stopPropagation();
				navigate(dayKey(target));
			};
		}
	}
	const flip = (key: string) => {
		const target = moveDay(localDay(selected), key);
		if (target) navigate(dayKey(target));
	};
	prev.onclick = () => flip('PageUp');
	next.onclick = () => flip('PageDown');
	now.onclick = () => navigate(dayKey(new Date()));
	const stopDay = watchLocalDay(anchor.ownerDocument, day => {
		today = day;
		now.disabled = clamp(day) !== day;
		grid.querySelector('[aria-current]')?.removeAttribute('aria-current');
		grid.querySelector('[aria-label="' + day + '"]')?.setAttribute('aria-current', 'date');
	});
	render();
	const detach = attachPopup(anchor, popup, close);
	function close(): void {
		releaseSubmission(popup);
		stopDay();
		detach();
		popup.remove();
		anchor.setAttribute('aria-expanded', 'false');
	}
	grid.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
	return close;
}
