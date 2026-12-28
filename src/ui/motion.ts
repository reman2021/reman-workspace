export function motionPreference(element: HTMLElement): MediaQueryList | undefined {
	return element.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
}

export function scrollBehavior(element: HTMLElement): ScrollBehavior {
	return motionPreference(element)?.matches ? 'instant' : 'smooth';
}

/** 仅在淡出期间监听偏好变化。切换到减少动态效果时立即显示下一项。 */
export function rotateContent(element: HTMLElement, interval: number, delay: number,
	fading: () => void, replace: () => void): () => void {
	const preference = motionPreference(element);
	const win = element.ownerDocument.defaultView ?? window;
	let pending: number | undefined;
	const cancel = () => {
		win.clearTimeout(pending);
		pending = undefined;
		preference?.removeEventListener('change', finish);
	};
	const finish = () => {
		if (pending === undefined) return;
		cancel();
		replace();
	};
	const timer = win.setInterval(() => {
		if (preference?.matches) return replace();
		fading();
		pending = win.setTimeout(finish, delay);
		preference?.addEventListener('change', finish);
	}, interval);
	return () => {
		win.clearInterval(timer);
		cancel();
	};
}
