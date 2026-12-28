import { markdownRegions } from '../../core/markdown-regions';
import { t } from '../../core/i18n';
import { en } from '../../core/i18n/en';
import { zh } from '../../core/i18n/zh';
import { validDay } from '../../utils/calendar-day';
export { dayKey, localDay, monthDays, validDay } from '../../utils/calendar-day';

export const calendarStatuses = ['pending', 'active', 'done', 'cancelled'] as const;
export type CalendarStatus = typeof calendarStatuses[number];

export interface CalendarItem {
	date: string;
	title: string;
	time: string;
	notes: string;
	icon?: string;
	status?: CalendarStatus;
}

export interface CalendarEntry extends CalendarItem {
	line: number;
	lines: number;
	raw: string;
	ambiguous: boolean;
}

const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const timedTitle = /^([0-2]\d:[0-5]\d)\s+(.+)$/;
const noteLine = /^ {2}- (?:备注[：:]|Notes:)[ \t]?(.*)$/i;
const iconLine = /^ {2}- (?:图标[：:]|Icon:)\s*([\w-]+)\s*$/i;
const statusLine = /^ {2}- (?:状态[：:]|Status:)\s*(.+?)\s*$/i;

// 日期标题下的一级列表为日程。保留行位置和原文，写回时只替换目标行。
export function parseCalendar(text: string) {
	const rows = text.split(/\r?\n/);
	const entries: CalendarEntry[] = [];
	const seen = new Map<string, CalendarEntry>();
	const headings = new Map<string, number>();
	let date = '';
	const regions = markdownRegions(true);
	const hidden = rows.map(regions.skip);
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i]!;
		if (hidden[i]) continue;
		if (/^#{1,6}\s/.test(row)) {
			const key = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(row)?.[1];
			date = key && validDay(key) ? key : '';
			if (date) headings.set(date, i);
			continue;
		}
		if (!date || !row.startsWith('- ')) continue;
		const value = row.slice(2).trim();
		if (!value) continue;
		const match = timedTitle.exec(value);
		const time = match && clock.test(match[1]!) ? match[1]! : '';
		const title = time ? match![2]!.trim() : value.replace(/^\\(?=\\|\d\d:\d\d\s)/, '');
		const line = i;
		const notes: string[] = [];
		let icon: string | undefined;
		let status: CalendarStatus | undefined;
		while (i + 1 < rows.length && !hidden[i + 1]) {
			const detail = rows[i + 1]!;
			const note = noteLine.exec(detail);
			const iconId = iconLine.exec(detail)?.[1];
			const label = statusLine.exec(detail)?.[1];
			if (note) notes.push(note[1]!);
			else if (iconId && !icon) icon = iconId;
			else if (label && !status) {
				status = calendarStatuses.find(key => zh[`calendar.${key}`] === label ||
					en[`calendar.${key}`].toLowerCase() === label.toLowerCase());
				if (!status) break;
			} else break;
			i++;
		}
		const raw = rows.slice(line, i + 1).join('\n');
		const previous = seen.get(date + raw);
		if (previous) previous.ambiguous = true;
		const entry = { date, time, title, icon, status, notes: notes.join('\n'), line, lines: i + 1 - line,
			raw, ambiguous: !!previous };
		seen.set(date + raw, entry);
		entries.push(entry);
	}
	return { rows, entries, headings, incomplete: regions.incomplete() };
}

function formatEntry(item: CalendarItem, before: CalendarEntry | null): string[] {
	const title = item.title.trim();
	if (!validDay(item.date) || !title || /[\r\n]/.test(title) || (item.time && !clock.test(item.time))) {
		throw new Error(t('calendar.invalid'));
	}
	// 无时间的标题本身以时间或反斜杠开头时，用反斜杠转义。
	const prefix = item.time ? item.time + ' ' : timedTitle.test(title) || title.startsWith('\\') ? '\\' : '';
	const lines = ['- ' + prefix + title];
	if (item.icon) {
		if (!/^[\w-]+$/.test(item.icon)) throw new Error(t('calendar.invalid'));
		lines.push('  - ' + t('calendar.iconPrefix') + ' ' + item.icon);
	}
	if (item.status) {
		if (!calendarStatuses.includes(item.status)) throw new Error(t('calendar.invalid'));
		lines.push('  - ' + t('calendar.statusPrefix') + ' ' + t('calendar.' + item.status));
	}
	if (item.notes && item.notes === before?.notes) {
		lines.push(...before.raw.split('\n').filter(row => noteLine.test(row)));
	} else if (item.notes) {
		for (const row of item.notes.split(/\r?\n/)) lines.push('  - ' + t('calendar.notePrefix') + ' ' + row);
	}
	return lines;
}

export function changeCalendar(text: string, before: CalendarEntry | null, after: CalendarItem | null): string {
	const lines = after ? formatEntry(after, before) : [];
	// 仅改期时原样搬移列表项，保留手写的字段顺序、语言和空格。
	if (before && after && before.date !== after.date && sameEvent(before, after)) {
		return patchCalendar(text, before, after, before.raw.split('\n'));
	}
	return patchCalendar(text, before, after, lines);
}

function sameEvent(a: CalendarItem, b: CalendarItem): boolean {
	return a.time === b.time && a.title === b.title.trim() && a.notes === b.notes &&
		a.icon === b.icon && a.status === b.status;
}

function patchCalendar(text: string, before: CalendarEntry | null, after: CalendarItem | null, lines: string[]): string {
	const { rows, entries, headings, incomplete } = parseCalendar(text);
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	// 只拼接变动行，避免重写笔记其余部分的混合换行符。
	const original = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
	const splice = (at: number, count: number, replacement: string[]) => {
		const prefix = original.slice(0, at).join('');
		const suffix = original.slice(at + count).join('');
		if (!replacement.length) return prefix + suffix;
		const lead = prefix && !prefix.endsWith('\n') ? eol : '';
		const tail = suffix || text.endsWith('\n') ? eol : '';
		return prefix + lead + replacement.join(eol) + tail + suffix;
	};
	if (incomplete) throw new Error(t('calendar.format'));
	if (after && entries.some(e => e.date === after.date && sameEvent(e, after) &&
		(e.date !== before?.date || e.raw !== before.raw))) throw new Error(t('calendar.duplicate'));
	if (before) {
		const matches = entries.filter(e => e.date === before.date && e.raw === before.raw);
		const found = matches[0];
		if (!found || before.ambiguous || matches.length !== 1 || /^\s+\S/.test(rows[found.line + found.lines] ?? '')) {
			throw new Error(t('calendar.conflict'));
		}
		const sameDay = after?.date === before.date;
		// 快捷切换仅替换状态值，保留手写笔记的语言、缩进、字段顺序和换行。
		if (after && sameDay && before.status && after.status && sameEvent({ ...before, status: after.status }, after)) {
			if (before.status === after.status) return text;
			const offset = found.raw.split('\n').findIndex(row => statusLine.test(row));
			const index = found.line + offset;
			const label = statusLine.exec(original[index] ?? '')?.[1];
			if (offset < 1 || !label) throw new Error(t('calendar.conflict'));
			const language = label === zh[`calendar.${before.status}`] ? zh : en;
			original[index] = original[index]!.replace(label, language[`calendar.${after.status}`]);
			return original.join('');
		}
		const updated = splice(found.line, found.lines, sameDay ? lines : []);
		if (!after || sameDay) return updated;
		// 改期删除原条目后，目标日期的行号可能变化。
		return patchCalendar(updated, null, after, lines);
	}
	if (!after) throw new Error(t('calendar.invalid'));
	const heading = headings.get(after.date);
	if (heading !== undefined) {
		let at = heading + 1;
		while (at < rows.length - 1 && !rows[at]!.trim()) at++;
		return splice(at, 0, lines);
	}
	const gap = !text || text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol;
	return text + gap + ['## ' + after.date, '', ...lines, ''].join(eol);
}
