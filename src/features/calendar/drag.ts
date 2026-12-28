import type { CalendarEntry } from './model';

/** 只在按下日程后跟踪指针。日期格和日程列表都可能是落点。 */
export class CalendarDrag {
	private release?: () => void;

	constructor(
		private root: HTMLElement,
		private move: (entry: CalendarEntry, date: string) => void,
	) {}

	cancel(): void {
		this.release?.();
	}

	bind(button: HTMLButtonElement, entry: CalendarEntry, edit: () => void): void {
		let dragged = false;
		let tapped = false;
		button.onclick = event => {
			if (!dragged || event.detail === 0) edit();
		};
		// 触屏拖放后宿主不一定合成 click。只处理已正常抬起、未滚动的单指轻点。
		button.addEventListener('touchend', event => {
			if (!tapped || event.touches.length) return;
			tapped = false;
			event.preventDefault();
			button.click();
		}, { passive: false });
		button.onpointerdown = start => {
			tapped = false;
			if (start.button !== 0 || this.release || !start.isPrimary) return;
			dragged = false;
			const doc = button.ownerDocument;
			const pointer = start.pointerId;
			let preview: HTMLElement | undefined;
			let target: HTMLElement | undefined;
			const locate = (event: PointerEvent) => {
				const hit = doc.elementFromPoint(event.clientX, event.clientY);
				const cell = hit?.closest<HTMLElement>('.db-cal-cell');
				return cell && this.root.contains(cell) && cell.dataset.date !== entry.date ? cell : undefined;
			};
			const track = (event: PointerEvent) => {
				if (event.pointerId !== pointer) return;
				if (!dragged) {
					if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) return;
					dragged = true;
					button.addClass('is-dragging');
					this.root.addClass('db-cal-dragging');
					preview = this.root.createDiv({ cls: 'db-cal-drag-preview', text: entry.title,
						attr: { 'aria-hidden': 'true' } });
				}
				const next = locate(event);
				if (target !== next) {
					target?.removeClass('is-drop-target');
					target = next;
					target?.addClass('is-drop-target');
				}
				if (preview) {
					const box = this.root.getBoundingClientRect();
					const left = Math.max(0, Math.min(event.clientX - box.left + 10, this.root.clientWidth - preview.offsetWidth));
					const top = Math.max(0, Math.min(event.clientY - box.top + 10, this.root.clientHeight - preview.offsetHeight));
					preview.setCssProps({ left: left + 'px', top: top + this.root.scrollTop + 'px' });
				}
			};
			const cancel = () => {
				this.release = undefined;
				doc.removeEventListener('pointermove', track, true);
				doc.removeEventListener('pointerup', drop, true);
				doc.removeEventListener('pointercancel', abort, true);
				doc.removeEventListener('keydown', escape, true);
				doc.defaultView?.removeEventListener('blur', cancel);
				button.removeEventListener('lostpointercapture', abort);
				if (button.hasPointerCapture?.(pointer)) button.releasePointerCapture(pointer);
				preview?.remove();
				target?.removeClass('is-drop-target');
				button.removeClass('is-dragging');
				this.root.removeClass('db-cal-dragging');
			};
			const abort = (event: PointerEvent) => {
				if (event.pointerId === pointer) cancel();
			};
			const escape = (event: KeyboardEvent) => {
				if (event.key !== 'Escape') return;
				event.preventDefault();
				event.stopPropagation();
				cancel();
			};
			const drop = (event: PointerEvent) => {
				if (event.pointerId !== pointer) return;
				tapped = !dragged && event.pointerType === 'touch';
				const day = dragged && locate(event)?.dataset.date;
				cancel();
				if (day) this.move(entry, day);
			};
			try { button.setPointerCapture(pointer); } catch {
				// 部分宿主转发的事件不允许捕获，仍使用文档监听完成拖放。
			}
			this.release = cancel;
			doc.addEventListener('pointermove', track, true);
			doc.addEventListener('pointerup', drop, true);
			doc.addEventListener('pointercancel', abort, true);
			doc.addEventListener('keydown', escape, true);
			doc.defaultView?.addEventListener('blur', cancel);
			button.addEventListener('lostpointercapture', abort);
		};
	}
}
