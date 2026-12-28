import { dayKey } from './calendar-day';

type Listener = (today: string) => void;
const clocks = new WeakMap<Document, { listeners: Set<Listener>; stop(): void }>();

// 每个窗口只安排一次本地午夜检查。恢复前台或系统时钟发生跳变时补检。
export function watchLocalDay(doc: Document, listener: Listener): () => void {
	let clock = clocks.get(doc);
	if (!clock) {
		const win = doc.defaultView ?? window;
		const listeners = new Set<Listener>();
		let day = dayKey(new Date());
		let timer: number;
		const schedule = () => {
			win.clearTimeout(timer);
			const next = new Date();
			next.setHours(24, 0, 0, 0);
			timer = win.setTimeout(() => { schedule(); check(); }, Math.max(1, next.getTime() - Date.now()));
		};
		const check = () => {
			const next = dayKey(new Date());
			if (day === next) return;
			day = next;
			for (const callback of listeners) callback(day);
		};
		const resume = () => { if (!doc.hidden) { schedule(); check(); } };
		win.addEventListener('focus', resume);
		win.addEventListener('pageshow', resume);
		doc.addEventListener('visibilitychange', resume);
		const watchdog = win.setInterval(check, 60_000);
		schedule();
		clock = { listeners, stop() {
			win.clearTimeout(timer);
			win.clearInterval(watchdog);
			win.removeEventListener('focus', resume);
			win.removeEventListener('pageshow', resume);
			doc.removeEventListener('visibilitychange', resume);
			clocks.delete(doc);
		} };
		clocks.set(doc, clock);
	}
	clock.listeners.add(listener);
	return () => {
		if (clock.listeners.delete(listener) && !clock.listeners.size) clock.stop();
	};
}
