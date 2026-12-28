import { Menu } from 'obsidian';
import { t } from '../core/i18n';
import { createIconButton } from './icon-button';

interface Options {
	list: string;
	row: string;
	move: (index: number, cardId: string | undefined, target: HTMLElement) => void;
	remove: () => void;
	removeLabel: string;
	edit?: () => void;
}

const active = new Map<HTMLElement, () => void>();

export function cancelReorder(scope: HTMLElement): void {
	for (const [handle, cancel] of active) if (scope.contains(handle)) cancel();
}

/** 手柄独占拖动，列表的其余区域仍可滚动、点按或选字。 */
export function addReorderHandle(row: HTMLElement, options: Options): void {
	const handle = createIconButton(row, 'grip-vertical', t('access.actions'), 'dashboard-reorder');
	handle.setAttribute('aria-haspopup', 'menu');
	handle.setAttribute('aria-description', t('access.reorder'));
	bindReorder(row, options, handle, '.dashboard-reorder');
}

/** 复用行内主按钮时，点按仍执行原操作，触屏拖动只从图标开始。 */
export function bindReorder(row: HTMLElement, options: Options, handle: HTMLElement, focusSelector: string, touchTarget?: HTMLElement): void {
	handle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
	const list = row.parentElement!;
	const doc = row.ownerDocument;
	const rows = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>(options.row));
	const move = (index: number, target = list) => {
		if (!handle.isConnected || !target.isConnected) return;
		const source = rows(list).indexOf(row);
		if (source < 0 || index < 0 || index >= rows(target).length + Number(target !== list)) return;
		if (target === list && index === source) return;
		const root = row.closest('.reman-workspace-root');
		const id = target.dataset.cardId;
		const drawer = Boolean(list.closest('.dashboard-mobile-drawer'));
		options.move(index, id, target);
		// 局部更新会替换列表，按移动后的索引找回焦点。
		const replacement = Array.from(root?.querySelectorAll<HTMLElement>(options.list) ?? [])
			.find(el => el.dataset.cardId === id && Boolean(el.closest('.dashboard-mobile-drawer')) === drawer);
		if (replacement) rows(replacement)[index]?.querySelector<HTMLElement>(focusSelector)?.focus();
	};
	let pointer: number | undefined;
	let startX = 0;
	let startY = 0;
	let dragged = false;
	let marked: HTMLElement | undefined;
	const clear = () => {
		const id = pointer;
		pointer = undefined;
		active.delete(handle);
		marked?.removeClass('db-drop-here');
		marked = undefined;
		row.removeClass('db-moving');
		if (id !== undefined && handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
	};
	const cancel = () => { dragged = true; clear(); };
	handle.addEventListener('pointerdown', event => {
		if (!event.isPrimary || event.button !== 0 || pointer !== undefined) return;
		dragged = false;
		if (touchTarget && (event.pointerType === 'mouse' || !touchTarget.contains(event.target as Node))) return;
		event.stopPropagation();
		startX = event.clientX;
		startY = event.clientY;
		handle.focus({ preventScroll: true });
		if (!handle.isConnected) return;
		try {
			handle.setPointerCapture(event.pointerId);
		} catch {
			// 宿主转发的指针可能已失效，仍保留按钮的点击路径。
			return;
		}
		pointer = event.pointerId;
		active.set(handle, cancel);
	});
	// 阻止长按触屏触发旧的 HTML 拖放路径，鼠标仍可拖放整行。
	let touch = false;
	row.addEventListener('pointerdown', event => { touch = event.pointerType === 'touch'; }, true);
	row.addEventListener('dragstart', event => {
		if (!touch && pointer === undefined && (touchTarget || !handle.contains(event.target as Node))) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}, true);
	const hit = (event: PointerEvent) => {
		const el = doc.elementFromPoint(event.clientX, event.clientY);
		// 空任务列表本身可能没有高度，允许放到同类卡片正文。
		const body = el?.closest<HTMLElement>('.dashboard-card-body');
		const target = el?.closest<HTMLElement>(options.list) ?? body?.querySelector<HTMLElement>(options.list);
		if (!target || target.closest('.reman-workspace-root') !== row.closest('.reman-workspace-root')) return;
		if (target !== list && (!list.dataset.cardId || !target.dataset.cardId)) return;
		const entry = el?.closest<HTMLElement>(options.row);
		if (entry === row || (!entry && target === list)) return;
		return { target, entry, highlight: entry ?? body ?? target };
	};
	handle.addEventListener('pointermove', event => {
		if (event.pointerId !== pointer) return;
		if (!dragged && Math.hypot(event.clientX - startX, event.clientY - startY) < 6) return;
		dragged = true;
		row.addClass('db-moving');
		const result = hit(event);
		marked?.removeClass('db-drop-here');
		marked = result?.highlight;
		marked?.addClass('db-drop-here');
	});
	handle.addEventListener('pointerup', event => {
		if (event.pointerId !== pointer) return;
		const result = dragged && hit(event);
		clear();
		if (!touchTarget && !dragged && event.pointerType === 'touch') {
			// 触屏捕获指针后，部分宿主不会再派发 click。
			dragged = true;
			handle.click();
		}
		if (!result) return;
		const items = rows(result.target);
		move(result.entry ? items.indexOf(result.entry) : items.length, result.target);
	});
	for (const type of ['pointercancel', 'lostpointercapture'] as const) {
		handle.addEventListener(type, event => { if (event.pointerId === pointer) cancel(); });
	}
	handle.addEventListener('keydown', event => {
		if (event.key === 'Escape' && pointer !== undefined) {
			event.preventDefault();
			event.stopPropagation();
			cancel();
			return;
		}
		if (pointer !== undefined || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
		event.preventDefault();
		event.stopPropagation();
		move(rows(list).indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1));
	});
	const showMenu = () => {
		if (active.has(handle)) return;
		const menu = new Menu();
		const items = rows(list);
		const index = items.indexOf(row);
		const add = (label: string, action: () => void) => menu.addItem(item =>
			item.setTitle(label).onClick(() => { if (handle.isConnected) action(); }));
		if (options.edit) add(t('access.editItem'), options.edit);
		if (index > 0) add(t('renderer.moveUp'), () => move(index - 1));
		if (index < items.length - 1) add(t('renderer.moveDown'), () => move(index + 1));
		if (list.dataset.cardId) {
			const targets = row.closest('.reman-workspace-root')?.querySelectorAll<HTMLElement>(options.list);
			targets?.forEach(target => {
				if (!target.dataset.cardId || target === list || target.dataset.cardId === list.dataset.cardId) return;
				if (row.dataset.docPath && rows(target).some(item => item.dataset.docPath === row.dataset.docPath)) return;
				const card = target.closest('.dashboard-card');
				const title = card?.querySelector('.dashboard-card-title')?.textContent || target.dataset.cardId;
				const column = target.closest<HTMLElement>('[data-column]')?.dataset.column;
				const name = column && column !== list.closest<HTMLElement>('[data-column]')?.dataset.column ? column + ' / ' + title : title;
				add(t('actions.moveTo', { name }), () => move(rows(target).length, target));
			});
		}
		add(options.removeLabel, options.remove);
		active.set(handle, () => menu.hide());
		handle.setAttribute('aria-expanded', 'true');
		menu.onHide(() => {
			active.delete(handle);
			handle.setAttribute('aria-expanded', 'false');
		});
		const rect = handle.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, doc);
	};
	handle.addEventListener('click', event => {
		if (dragged && event.detail) {
			event.stopPropagation();
			return;
		}
		if (touchTarget) return;
		event.stopPropagation();
		showMenu();
	});
	if (touchTarget) handle.addEventListener('contextmenu', event => {
		event.preventDefault();
		event.stopPropagation();
		showMenu();
	});
}
