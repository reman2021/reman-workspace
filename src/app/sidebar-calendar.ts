import { createButton } from '@reman/obsidian-ui';
import { getLanguage, t } from '../core/i18n';
import { dayKey } from '../features/calendar/model';

export function renderSidebarWeekCalendar(container: HTMLElement, open?: (date: Date) => void) {
	const lang = getLanguage() === 'zh' ? 'zh-CN' : 'en';
	const shortDate = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric' });
	const row = container.createDiv({ cls: 'dashboard-sidebar-week-calendar' });
	const cells = Array.from({ length: 7 }, () => {
		const cell = createButton(row, '', 'dashboard-sidebar-week-cell');
		const weekday = cell.createSpan({ cls: 'dashboard-sidebar-week-day' });
		const number = cell.createSpan({ cls: 'dashboard-sidebar-week-date' });
		return { cell, weekday, number };
	});

	let marked: ReadonlySet<string> = new Set();
	const update = (dates = marked) => {
		marked = dates;
		const today = new Date();
		const monday = today.getDate() - (today.getDay() + 6) % 7;
		cells.forEach(({ cell, weekday, number }, index) => {
			const date = new Date(today);
			date.setDate(monday + index);
			const key = dayKey(date);
			const hasEvents = marked.has(key);
			if (cell.dataset.date !== key) {
				cell.dataset.date = key;
				weekday.setText(date.toLocaleDateString(lang, { weekday: 'narrow' }));
				number.setText(String(date.getDate()));
				cell.setAttribute('aria-description', t('calendar.open') + ' · ' + date.getFullYear());
				cell.onclick = () => open?.(date);
			}
			cell.toggleClass('dashboard-sidebar-week-cell--today', key === dayKey(today));
			cell.toggleClass('has-events', hasEvents);
			const label = shortDate.format(date) + (hasEvents ? ' · ' + t('calendar.hasEvents') : '');
			if (cell.getAttribute('aria-label') !== label) cell.setAttribute('aria-label', label);
		});
	};
	update();
	return update;
}
