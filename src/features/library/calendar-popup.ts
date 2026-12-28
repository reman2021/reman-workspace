import { closePopupsIn } from '../../ui/anchored-popup';
import { t } from '../../core/i18n';
import { openDatePicker } from '../../ui/date-picker';

export function showCalendarPopup(anchor: HTMLElement, initial: string, onSelect: (date: string) => void,
	bounds: { min?: string; max?: string }): void {
	closePopupsIn(anchor.closest('.dashboard-library-filter-popup') ?? anchor);
	openDatePicker(anchor, {
		initial, ...bounds, label: t('calendar.date'), cls: 'dashboard-library-calendar-popup',
		onSave: onSelect,
	});
}
