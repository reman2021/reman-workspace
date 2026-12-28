/** 宿主负责关闭和编辑器选区。仅在焦点落回正文时补回触发控件。 */
export function returnFocus(trigger: Element | null): void {
	const owner = trigger?.ownerDocument.defaultView;
	if (!owner || !(trigger instanceof owner.HTMLElement)) return;
	queueMicrotask(() => {
		const doc = trigger.ownerDocument;
		if (!trigger.isConnected || doc.activeElement !== doc.body) return;
		const modals = doc.querySelectorAll('.modal-container');
		const top = modals[modals.length - 1];
		if (!top || top.contains(trigger)) trigger.focus({ preventScroll: true });
	});
}
