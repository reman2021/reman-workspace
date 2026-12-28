/** 拖动源随所在视图释放，跨工作台或已被刷新替换的行不能作为放置来源。 */
export class CardDrag<T> {
	private sources = new WeakMap<Element, { row: HTMLElement; data: T }>();

	start(row: HTMLElement, data: T): void {
		const root = row.closest('.reman-workspace-root');
		if (root) this.sources.set(root, { row, data });
	}

	get(event: DragEvent): T | undefined {
		const root = (event.currentTarget as HTMLElement).closest('.reman-workspace-root');
		if (!root) return;
		const source = this.sources.get(root);
		return source && root.contains(source.row) ? source.data : undefined;
	}

	end(row: HTMLElement): void {
		const root = row.closest('.reman-workspace-root');
		if (root) this.sources.delete(root);
	}
}
