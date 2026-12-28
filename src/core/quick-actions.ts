import type { QuickAction } from './types';

// 兼容已有 c:目标 顺序。同目标的后续项按配置中的出现次序区分，拖放只改变显示顺序。
export function shortcutKeys(actions: QuickAction[]): string[] {
	const counts = new Map<string, number>();
	return actions.map(({ target }) => {
		const index = (counts.get(target) ?? 0) + 1;
		counts.set(target, index);
		return index === 1 ? 'c:' + target : 'd:' + index + ':' + target;
	});
}

export function uniqueOrder(order: string[]): string[] {
	const counts = new Map<string, number>();
	return order.map(key => {
		if (!key.startsWith('c:')) return key;
		const n = (counts.get(key) ?? 0) + 1;
		counts.set(key, n);
		return n === 1 ? key : 'd:' + n + ':' + key.slice(2);
	});
}

export function remapOrder(order: string[] | undefined, before: QuickAction[], after: QuickAction[], removed?: number): string[] | undefined {
	if (!order) return undefined;
	const keys = shortcutKeys(before);
	const next = shortcutKeys(after);
	if (removed !== undefined) next.splice(removed, 0, '');
	return uniqueOrder(order).map(key => {
		const index = keys.indexOf(key);
		return index < 0 ? key : next[index]!;
	}).filter(Boolean);
}
