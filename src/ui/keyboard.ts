import { attachPopup } from './anchored-popup';
import { t } from '../core/i18n';

/** 只处理控件自身的按键，保留内部链接、输入框的默认行为。 */
export function keyboardAction(el: HTMLElement, role = 'button'): void {
	el.tabIndex = 0;
	el.setAttribute('role', role);
	el.addEventListener('keydown', event => {
		if (event.target !== el || event.defaultPrevented || event.isComposing || event.repeat) return;
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		event.stopPropagation();
		el.click();
	});
}

/** 鼠标保留双击，触屏轻点即可编辑。 */
export function editable(el: HTMLElement, start: () => void): void {
	el.tabIndex = 0;
	el.setAttribute('aria-description', t('access.edit'));
	el.setAttribute('aria-keyshortcuts', 'Enter F2');
	const begin = () => {
		if (!el.querySelector('input, textarea')) start();
	};
	el.addEventListener('dblclick', event => {
		if ((event.target as HTMLElement).closest('input, textarea, button')) return;
		event.stopPropagation();
		begin();
	});
	el.addEventListener('click', event => {
		if (event.target === el && (event as PointerEvent).pointerType === 'touch') begin();
	});
	el.addEventListener('keydown', event => {
		if (event.target !== el || event.isComposing || event.defaultPrevented || event.repeat) return;
		if (event.key !== 'Enter' && event.key !== 'F2') return;
		event.preventDefault();
		event.stopPropagation();
		begin();
	});
}

/** 仅在当前浮层内循环 Tab，避免焦点落到被遮挡的内容上。 */
export function containTab(content: HTMLElement): void {
	content.addEventListener('keydown', event => {
		if (event.isComposing || event.defaultPrevented) return;
		if (event.key !== 'Tab') return;
		const controls = Array.from(content.querySelectorAll<HTMLElement>(
			'button, input, a[href], select, textarea, [tabindex]',
		)).filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length &&
			node.ownerDocument.defaultView?.getComputedStyle(node).visibility !== 'hidden');
		const first = controls[0];
		const last = controls[controls.length - 1];
		if (!first || !last) return;
		if (event.target === (event.shiftKey ? first : last)) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	});
}

export function drawerKeys(content: HTMLElement, close: () => void): void {
	containTab(content);
	content.addEventListener('keydown', event => {
		if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		event.preventDefault();
		event.stopPropagation();
		close();
	});
}

export function handleSaveKey(event: KeyboardEvent, root: HTMLElement): void {
	if (event.isComposing) {
		if (event.key === 'Escape' || event.key === 'Enter') event.stopPropagation();
		return;
	}
	if (event.defaultPrevented || event.altKey || event.shiftKey || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
	const save = root.querySelector<HTMLButtonElement>('.dashboard-modal-actions button.mod-cta');
	if (!save) return;
	event.preventDefault();
	event.stopPropagation();
	if (!event.repeat && !save.disabled) save.click();
}

/** 原地过滤不会弹出候选框，Esc 先清空查询；可用方向键进入筛选项。 */
export function bindFilterSearch(input: HTMLInputElement, onQuery: () => void, choices?: HTMLElement): void {
	input.addEventListener('input', onQuery);
	input.addEventListener('keydown', event => {
		if (event.isComposing || event.defaultPrevented) return;
		if (event.key === 'Escape' && input.value) {
			event.preventDefault();
			event.stopPropagation();
			input.value = '';
			onQuery();
		} else if (event.key === 'ArrowDown' && choices) {
			const first = choices.querySelector<HTMLInputElement>('input:enabled');
			if (!first) return;
			event.preventDefault();
			event.stopPropagation();
			first.focus();
		}
	});
}

/** 刷新后保留输入焦点。多选时活动项与已勾选项分别维护。 */
export function resultKeys(input: HTMLInputElement | HTMLTextAreaElement, list: HTMLElement, selector: string,
	options: { multi?: boolean; onQuery: () => void; inline?: boolean; popup?: boolean }) {
	list.id = 'db-results-' + crypto.randomUUID();
	list.setAttribute('role', 'listbox');
	if (options.multi) list.setAttribute('aria-multiselectable', 'true');
	if (!input.matches('textarea')) input.setAttribute('role', 'combobox');
	input.setAttribute('aria-controls', list.id);
	input.setAttribute('aria-autocomplete', 'list');
	const popup = options.popup && typeof list.showPopover === 'function';
	if (popup) list.popover = 'manual';
	let detach: (() => void) | undefined;
	let index = 0;
	const refresh = (next = index) => {
		const items = Array.from(list.querySelectorAll<HTMLElement>(selector));
		index = Math.max(0, Math.min(next, items.length - 1));
		list.hidden = !list.childElementCount;
		if (popup && list.hidden && detach) {
			detach();
			detach = undefined;
			if (list.matches(':popover-open')) list.hidePopover();
		} else if (popup && !list.hidden && !detach && list.isConnected) {
			list.showPopover();
			detach = attachPopup(input, list, close);
		}
		input.setAttribute('aria-expanded', String(items.length > 0));
		input.removeAttribute('aria-activedescendant');
		items.forEach((item, i) => {
			item.id = list.id + '-' + i;
			item.setAttribute('role', 'option');
			item.setAttribute('aria-selected', String(options.multi ? item.hasClass('is-selected') : i === index));
			item.toggleClass('db-key-active', i === index);
			if (i === index) input.setAttribute('aria-activedescendant', item.id);
		});
	};
	const close = () => { list.empty(); refresh(); };
	const query = () => {
		list.empty();
		options.onQuery();
		list.scrollTop = 0;
		refresh(0);
	};
	const keepFocus = (event: Event) => {
		if ((event.target as HTMLElement).closest(selector)) event.preventDefault();
	};
	list.addEventListener('pointerdown', keepFocus);
	list.addEventListener('mousedown', keepFocus);
	input.addEventListener('input', query);
	if (options.inline) input.addEventListener('blur', close);
	input.addEventListener('keydown', (raw: Event) => {
		const event = raw as KeyboardEvent;
		if (event.isComposing || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
		if (event.key === 'Escape' && !list.hidden && input.value.trim()) {
			event.preventDefault();
			event.stopImmediatePropagation();
			close();
			return;
		}
		const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
		const reopen = list.hidden && arrow && !!input.value.trim();
		if (reopen) query();
		const items = list.querySelectorAll<HTMLElement>(selector);
		if (!items.length || (!arrow && event.key !== 'Enter')) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (arrow) {
			const step = event.key === 'ArrowUp' ? -1 : 1;
			refresh(reopen ? (step < 0 ? items.length - 1 : 0) : (index + step + items.length) % items.length);
			items[index]?.scrollIntoView({ block: 'nearest' });
		} else if (!event.repeat) {
			items[index]?.click();
		}
	});
	query();
	return { close, query, refresh, isActive: () => !list.hidden };
}
