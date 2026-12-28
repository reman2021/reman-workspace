import { closePopupsIn } from './anchored-popup';

/** 只在键盘操作导致同步重绘时找回控件，鼠标移焦或切到其他窗口不抢焦点。 */
export function rememberControl(el: HTMLElement, selector: string): () => void {
	const parent = el.closest('.reman-workspace-root')?.parentElement;
	const card = el.closest<HTMLElement>('.dashboard-card');
	const index = Array.from((card ?? parent)?.querySelectorAll(selector) ?? []).indexOf(el);
	return () => {
		if (!parent || index < 0 || parent.ownerDocument.activeElement !== parent.ownerDocument.body) return;
		const scope = card ? Array.from(parent.querySelectorAll<HTMLElement>('.dashboard-card'))
			.find(item => item.dataset.cardId === card.dataset.cardId) : parent;
		scope?.querySelectorAll<HTMLElement>(selector)[index]?.focus({ preventScroll: true });
	};
}

// 同一范围只保留一次重绘请求。成功保存或取消后再从最新数据渲染。
const pending = new WeakMap<HTMLElement, Map<HTMLElement, () => void>>();

export function trackInlineEdit(input: HTMLElement): () => void {
	const renders = new Map<HTMLElement, () => void>();
	pending.set(input, renders);
	input.dataset.dbEditing = '';
	return () => {
		pending.delete(input);
		delete input.dataset.dbEditing;
		for (const [scope, render] of renders) if (scope.isConnected) render();
		renders.clear();
	};
}

// 旧卡片的任务序号可能已变化。等待替换时只保留编辑框可操作，防止点到过期控件。
function protectStaleControls(scope: HTMLElement): void {
	// 编辑组内只有当前草稿、错误说明和重试/取消按钮。
	if (scope.hasAttribute('data-db-edit-group')) return;
	for (const child of Array.from(scope.children)) {
		if (!(child instanceof scope.ownerDocument.defaultView!.HTMLElement) || child.hasAttribute('data-db-editing')) continue;
		if (child.querySelector('[data-db-editing]')) protectStaleControls(child);
		else child.inert = true;
	}
}

export function deferEditRefresh(scope: HTMLElement, render: () => void, stale = false): boolean {
	const input = scope.querySelector<HTMLElement>('[data-db-editing]');
	const renders = input && pending.get(input);
	if (!renders) return false;
	if (stale) {
		closePopupsIn(scope);
		protectStaleControls(scope);
	}
	for (const existing of renders.keys()) {
		if (existing.contains(scope)) return true;
		if (scope.contains(existing)) renders.delete(existing);
	}
	renders.set(scope, render);
	return true;
}

export function cancelInlineEdits(root: HTMLElement): void {
	root.querySelectorAll<HTMLElement>('[data-db-editing]').forEach(input => {
		pending.get(input)?.clear();
		pending.delete(input);
		delete input.dataset.dbEditing;
	});
}

export function isEditing(input: HTMLElement): boolean {
	return input.isConnected && pending.has(input);
}

/** 卸下输入框也会触发 blur，提交或取消只能生效一次。 */
export function bindInlineEdit(input: HTMLElement, finish: (save: boolean) => void | false | Promise<boolean>, selector?: string) {
	const win = input.ownerDocument.defaultView ?? window;
	const release = trackInlineEdit(input);
	let ended = false;
	const end = async (save: boolean) => {
		if (ended || !isEditing(input)) return;
		ended = true;
		const host = input.parentElement;
		const focused = input.ownerDocument.activeElement === input;
		const restore = focused && host && selector ? rememberControl(host, selector) : undefined;
		const result = finish(save);
		const locked = result instanceof Promise && (input instanceof win.HTMLInputElement || input instanceof win.HTMLTextAreaElement)
			&& !input.disabled && !input.readOnly;
		if (locked) input.readOnly = true;
		if (result === false || (result instanceof Promise && !await result)) {
			if (locked) input.readOnly = false;
			ended = false;
			return;
		}
		release();
		if (!host?.isConnected) restore?.();
		if (focused && host?.isConnected && !input.isConnected) host.focus({ preventScroll: true });
	};
	input.addEventListener('keydown', event => {
		if (event.isComposing || event.defaultPrevented) return;
		if (event.key === 'Escape' || (event.key === 'Enter' && !(event.shiftKey && input.tagName === 'TEXTAREA'))) {
			event.preventDefault();
			event.stopPropagation();
			void end(event.key === 'Enter');
		}
	});
	// 双击输入框选词时不要再次触发父级的编辑入口。
	input.addEventListener('dblclick', event => event.stopPropagation());
	input.addEventListener('blur', () => {
		// Chromium 在移除节点前就会触发 blur，等卸载结束后再判断。
		if (!ended) queueMicrotask(() => {
			if (input.ownerDocument.activeElement !== input && !input.closest('[data-db-edit-group]')) void end(true);
		});
	});
	return end;
}
