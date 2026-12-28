const scrollAreas = [
	'.dashboard-mobile-drawer-content', '.dashboard-section-cards', '.dashboard-card-body', '.dashboard-task-list', '.dashboard-project-docs', '.dashboard-memo-view',
	'.dashboard-library-table-scroll', '.dashboard-library-kanban', '.dashboard-heatmap-item-grid',
	'.dashboard-tracker-heatmap-grid', '.dashboard-archive-list',
];

function key(node: HTMLElement): string {
	const card = node.closest<HTMLElement>('.dashboard-card');
	return JSON.stringify([Boolean(node.closest('.dashboard-mobile-drawer')), node.closest<HTMLElement>('[data-column]')?.dataset.column,
		card?.dataset.cardId, card?.dataset.sourceKind, node.closest<HTMLElement>('[data-heatmap-id]')?.dataset.heatmapId]);
}

// 保存真正发生滚动的容器，按分区、卡片和来源定位，避免顺序改变时串到另一张卡片。
export function rememberViewState(root: HTMLElement): (next: HTMLElement) => void {
	const doc = root.ownerDocument;
	const positions = new Map<string, [number, number]>();
	for (const selector of scrollAreas) {
		root.querySelectorAll<HTMLElement>(selector).forEach(node => {
			if (node.scrollTop || node.scrollLeft || node.scrollWidth > node.clientWidth) {
				positions.set(selector + key(node), [node.scrollLeft, node.scrollTop]);
			}
		});
	}
	const drafts = new Map<string, string>();
	root.querySelectorAll<HTMLInputElement>('input.dashboard-task-input').forEach(input => {
		if (!input.readOnly && input.value) drafts.set(key(input), input.value);
	});
	const active = doc.activeElement;
	const focus = active && root.contains(active) ? active as HTMLElement : null;
	const selection = focus?.matches('input.dashboard-task-input, input.dashboard-library-search') ? focus as HTMLInputElement : null;
	const start = selection?.selectionStart;
	const end = selection?.selectionEnd;
	const focusKey = focus && key(focus);
	const control = focus && Array.from(focus.classList).find(cls => cls.startsWith('dashboard-'));
	const selector = control ? '.' + control : '';
	const peers = (scope: HTMLElement) => Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(el => key(el) === focusKey);
	const index = selector && focus ? peers(root).indexOf(focus) : -1;
	const task = focus?.closest('.dashboard-task-item')?.querySelector('.dashboard-task-text')?.textContent;
	const path = focus?.dataset.path;
	const line = focus?.closest<HTMLElement>('[data-line]')?.dataset.line;
	return next => {
		if (positions.size) for (const area of scrollAreas) {
			next.querySelectorAll<HTMLElement>(area).forEach(node => {
				const pos = positions.get(area + key(node));
				if (!pos) return;
				node.scrollLeft = pos[0];
				node.scrollTop = pos[1];
				if (area.includes('heatmap')) node.dataset.scrollRestored = 'true';
			});
		}
		if (drafts.size) next.querySelectorAll<HTMLInputElement>('input.dashboard-task-input').forEach(input => {
			const draft = drafts.get(key(input));
			if (!input.value && draft) input.value = draft;
		});
		if (index < 0 || doc.activeElement !== doc.body) return;
		const candidates = peers(next);
		const matches = candidates.filter(el => path ? el.dataset.path === path :
			task && el.closest('.dashboard-task-item')?.querySelector('.dashboard-task-text')?.textContent === task);
		const match = line ? matches.find(el => el.closest<HTMLElement>('[data-line]')?.dataset.line === line) : null;
		const target = match ?? matches[0] ?? candidates[index];
		target?.focus({ preventScroll: true });
		if (target?.tagName === 'INPUT' && start != null && end != null) (target as HTMLInputElement).setSelectionRange(start, end);
	};
}
