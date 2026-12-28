export function dayKey(date: Date): string {
	return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
		String(date.getDate()).padStart(2, '0')].join('-');
}

export function localDay(key: string): Date {
	return new Date(key + 'T12:00:00');
}

export function validDay(key: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(key) && !key.startsWith('0000') && dayKey(localDay(key)) === key;
}

export function monthDays(selected: Date): Date[] {
	const first = new Date(selected);
	first.setDate(1);
	const cursor = new Date(first);
	cursor.setDate(1 - (first.getDay() + 6) % 7);
	const days: Date[] = [];
	do {
		days.push(new Date(cursor));
		cursor.setDate(cursor.getDate() + 1);
	} while (cursor.getMonth() === first.getMonth() || days.length % 7 !== 0);
	return days;
}

/** 按本地日历移动，翻月保留日期，短月停在月末。 */
export function moveDay(date: Date, key: string): Date | undefined {
	const next = new Date(date);
	const weekday = (date.getDay() + 6) % 7;
	switch (key) {
		case 'ArrowLeft': next.setDate(date.getDate() - 1); break;
		case 'ArrowRight': next.setDate(date.getDate() + 1); break;
		case 'ArrowUp': next.setDate(date.getDate() - 7); break;
		case 'ArrowDown': next.setDate(date.getDate() + 7); break;
		case 'Home': next.setDate(date.getDate() - weekday); break;
		case 'End': next.setDate(date.getDate() + 6 - weekday); break;
		case 'PageUp':
		case 'PageDown':
			next.setMonth(date.getMonth() + (key === 'PageUp' ? 0 : 2), 0);
			next.setDate(Math.min(date.getDate(), next.getDate()));
			break;
		default: return;
	}
	return validDay(dayKey(next)) ? next : undefined;
}
