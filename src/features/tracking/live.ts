import type { App } from 'obsidian';
import { t } from '../../core/i18n';
import { maxTrackingDays, validTrackingDays } from './days';
import type { TrackerDataPoint } from '../../core/types';
import { HeatmapSeries, readTrackerData } from './service';

type Update = (paths: ReadonlySet<string>, rollover: boolean) => void;
const updates = new WeakMap<HTMLElement, Update>();

export function refreshTracking(root: HTMLElement, paths: ReadonlySet<string>, rollover = false): void {
	root.querySelectorAll<HTMLElement>('.dashboard-tracker, .dashboard-heatmap-item').forEach(node => {
		updates.get(node)?.(paths, rollover);
	});
}

export function bindTracking(root: HTMLElement, app: App, key: string, days: number, allFiles: boolean,
	draw: (points: TrackerDataPoint[]) => void): void {
	if (!validTrackingDays(days)) {
		root.createDiv({ cls: 'dashboard-field-error', text: t('tracker.invalidDays', { max: maxTrackingDays }), attr: { role: 'alert' } });
		return;
	}
	const series = allFiles ? new HeatmapSeries(app, key) : null;
	const read = () => series ? series.points(days) : readTrackerData(app, '', key, days);
	let points = read();
	draw(points);
	updates.set(root, (paths, rollover) => {
		const changed = series ? series.update(paths) : points.some(p => paths.has(p.date + '.md'));
		if (!changed && !rollover) return;
		const next = read();
		if (next.length === points.length && next.every((p, i) => p.date === points[i]?.date && p.value === points[i]?.value)) return;
		points = next;
		const active = root.ownerDocument.activeElement;
		const focused = active && root.contains(active) && active.matches('[data-reading-day]');
		const day = focused ? active.getAttribute('data-reading-day') : null;
		const selector = '.dashboard-heatmap-item-grid, .dashboard-tracker-heatmap-grid';
		const scroll = root.querySelector<HTMLElement>(selector)?.scrollLeft;
		draw(points);
		const grid = root.querySelector<HTMLElement>(selector);
		if (grid && scroll !== undefined) {
			grid.dataset.scrollRestored = 'true';
			grid.scrollLeft = scroll;
		}
		if (day) {
			const target = grid?.querySelector<HTMLElement>('[data-reading-day="' + day + '"]')
				?? grid?.querySelector<HTMLElement>('[tabindex="0"]') ?? root.querySelector<HTMLElement>('button');
			target?.focus({ preventScroll: true });
		}
	});
}
