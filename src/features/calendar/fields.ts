import { createButton } from '@reman/obsidian-ui';
import { createIconButton } from '../../ui/icon-button';
import { getIconIds, setIcon } from 'obsidian';
import { t } from '../../core/i18n';
import { createModalField, createModalInputField, createModalSelectField } from '../../ui/modal-form';
import { calendarStatuses, type CalendarItem } from './model';

const shortName = (id: string) => id.replace(/^lucide-/, '');

export function createCalendarFields(form: HTMLElement, item: CalendarItem | null) {
	const row = form.createDiv('db-cal-fields');
	const { field, controlId } = createModalField(row, t('calendar.icon'));
	const toggle = createButton(field, '', 'db-cal-icon-toggle');
	toggle.id = controlId;
	const choices: Record<string, string> = { '': t('calendar.none') };
	for (const key of calendarStatuses) choices[key] = t('calendar.' + key);
	const select = createModalSelectField(row, { label: t('calendar.status'), choices, value: item?.status ?? '' });
	const panel = form.createDiv('db-cal-icon-panel');
	panel.id = controlId + '-options';
	toggle.setAttribute('aria-controls', panel.id);
	let icon = item?.icon;

	const collapse = () => {
		panel.hidden = true;
		panel.onkeydown = null;
		panel.empty();
		toggle.empty();
		toggle.setAttribute('aria-expanded', 'false');
		if (icon) setIcon(toggle.createSpan(), icon);
		toggle.createSpan({ cls: 'db-cal-icon-name', text: icon ? shortName(icon) : t('calendar.none') });
		setIcon(toggle.createSpan({ cls: 'db-cal-chevron' }), 'chevron-down');
	};
	const choose = (id?: string) => {
		icon = id;
		collapse();
		toggle.focus();
	};
	collapse();
	toggle.onclick = () => {
		if (!panel.hidden) { collapse(); return; }
		toggle.setAttribute('aria-expanded', 'true');
		panel.hidden = false;
		const icons = getIconIds().filter(id => /^[\w-]+$/.test(id));
		const input = createModalInputField(panel, { label: t('calendar.iconSearch'), type: 'search' });
		const list = panel.createDiv('db-cal-icon-list');
		const render = () => {
			list.empty();
			const query = input.value.trim().toLowerCase().replace(/\s+/g, '-');
			const common = ['flag', 'star', 'clock', 'calendar-days', 'book-open', 'graduation-cap', 'briefcase', 'bell', 'heart', 'check'];
			const preferred = query ? [] : common.flatMap(name => icons.filter(id => shortName(id) === name));
			const matches = icons.filter(id => !preferred.includes(id) && id.toLowerCase().includes(query));
			const addIcon = (id: string) => {
				const button = createIconButton(list, id, shortName(id));
				button.setAttribute('aria-pressed', String(id === icon));
				button.onclick = () => choose(id);
			};
			createButton(list, t('calendar.none')).onclick = () => choose();
			if (preferred.length) {
				list.createSpan({ cls: 'db-cal-info', text: t('calendar.frequent') });
				preferred.forEach(addIcon);
				list.createDiv('db-cal-separator');
			}
			if (!matches.length && !preferred.length) list.createSpan({ text: t('calendar.iconEmpty'), cls: 'db-cal-info' });
			let offset = 0;
			const next = () => {
				matches.slice(offset, offset + 48).forEach(addIcon);
				offset += 48;
				if (offset < matches.length) {
					const more = createButton(list, t('calendar.iconMore'), 'db-cal-more');
					more.onclick = () => { more.remove(); next(); };
				}
			};
			next();
			list.scrollTop = 0;
		};
		render();
		input.oninput = render;
		panel.onkeydown = event => {
			if (event.isComposing || event.defaultPrevented) return;
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				collapse();
				toggle.focus();
			} else if (event.target === input && event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
				event.preventDefault();
				event.stopPropagation();
				if (!event.repeat) list.querySelector<HTMLButtonElement>('button.rm-icon')?.click();
			}
		};
		input.focus();
	};
	return () => ({ icon, status: calendarStatuses.find(key => key === select.value) });
}
