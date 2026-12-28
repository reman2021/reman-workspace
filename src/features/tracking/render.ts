import { motionPreference } from '../../ui/motion';
import { type App, Notice } from 'obsidian';
import type { CardSize, DashboardCard, DashboardSettings, TrackerDataPoint, TrackerStyle } from '../../core/types';
import { t } from '../../core/i18n';
import { getDashboardCssColor } from '../../ui/css-color';
import { bindTracking } from './live';
import { latestStreak } from './service';
import { Chart, LineController, LineElement, PointElement, BarController, BarElement, LinearScale, CategoryScale, Filler, Tooltip } from 'chart.js';

Chart.register(LineController, LineElement, PointElement, BarController, BarElement, LinearScale, CategoryScale, Filler, Tooltip);

// 同一张卡片可同时出现在多个视图，只释放当前节点中的画布。
const disposedCharts = new WeakSet<Element>();
export function destroyTrackerChartsIn(container: HTMLElement): void {
	container.querySelectorAll('.dashboard-tracker-chart').forEach(node => disposedCharts.add(node));
	for (const canvas of Array.from(container.querySelectorAll<HTMLCanvasElement>('canvas.dashboard-chart-canvas'))) {
		Chart.getChart(canvas)?.destroy();
	}
}

export function renderTrackerBody(container: HTMLElement, card: DashboardCard, app: App, settings?: DashboardSettings): void {
	if (!card.trackerConfig) return;

	const config = card.trackerConfig;
	const size: CardSize = card.size || 'M';

	const el = container.createDiv({ cls: `dashboard-tracker dashboard-tracker--${size}` });

	bindTracking(el, app, config.key, config.days, false, data => drawTracker(el, card, data));
}

function drawTracker(el: HTMLElement, card: DashboardCard, data: TrackerDataPoint[]): void {
	const config = card.trackerConfig!;
	const size = card.size || 'M';
	const style: TrackerStyle = config.style || 'line';
	const existing = el.querySelector<HTMLElement>('.dashboard-tracker-chart');
	for (const child of Array.from(el.children)) if (child !== existing) child.remove();
	const validPoints = data.filter(p => p.value !== null);

	if (validPoints.length === 0) {
		if (existing) { destroyTrackerChartsIn(el); existing.remove(); }
		el.createDiv({ cls: 'dashboard-tracker-empty', text: t('tracker.noData') + ': ' + config.key });
		return;
	}

	const values = data.map(p => p.value);
	const minVal = Math.min(...values.filter((v): v is number => v !== null));
	const maxVal = Math.max(...values.filter((v): v is number => v !== null));
	const sum = validPoints.reduce((s, p) => s + p.value!, 0);
	const avg = (sum / validPoints.length).toFixed(1);
	const latest = validPoints[validPoints.length - 1]!.value as number;
	const prev = validPoints[validPoints.length - 2]?.value;
	const trendDir = prev == null ? 'none' : latest > prev ? 'up' : latest < prev ? 'down' : 'flat';
	const trend = prev == null || prev === 0 ? '—'
		: (trendDir === 'up' ? '+' : '') + ((latest - prev) / Math.abs(prev) * 100).toFixed(1) + '%';
	if (config.key !== card.title) el.setAttribute('aria-description', t('tracker.keyLabel') + ' ' + config.key);

	if (size === 'S') {
		const row = el.createDiv({ cls: 'dashboard-tracker-compact' });
		row.createDiv({ cls: 'dashboard-tracker-compact-value', text: String(latest) });
		const arrow = row.createDiv({ cls: `dashboard-tracker-trend dashboard-tracker-trend--${trendDir}` });
		arrow.setText(trendDir === 'none' ? '—' : trendDir === 'up' ? '↑' : trendDir === 'down' ? '↓' : '→');
		return;
	}

	if (style === 'heatmap') {
		renderTrackerHeatmap(el, data, minVal, maxVal, size, 'var(--db-accent)');
	} else {
		const chartWrap = existing ?? el.createDiv('dashboard-tracker-chart');
		chartWrap.setAttribute('role', 'img');
		const titleId = el.closest('.dashboard-card')?.getAttribute('aria-labelledby');
		if (titleId) chartWrap.setAttribute('aria-labelledby', titleId);
		else chartWrap.setAttribute('aria-label', card.title || config.key);
		chartWrap.setAttribute('aria-description', [
			t(style === 'bar' ? 'tracker.styleBar' : 'tracker.styleLine'),
			validPoints[0]!.date + ' – ' + validPoints[validPoints.length - 1]!.date,
			t('tracker.min') + ' ' + minVal, t('tracker.max') + ' ' + maxVal,
		].join(' · '));
		// 完整刷新先离屏构建，挂载后才能取得当前视图的主题变量和尺寸。
		queueMicrotask(() => {
			if (!chartWrap.isConnected || disposedCharts.has(chartWrap)) return;
			const accent = getDashboardCssColor('--db-accent', el);
			const canvas = chartWrap.querySelector('canvas');
			const chart = canvas && Chart.getChart(canvas);
			if (chart) {
				chart.data.labels = data.map(p => p.date.slice(5));
				const dataset = chart.data.datasets[0]!;
				dataset.data = data.map(p => p.value);
				if (style === 'bar') dataset.backgroundColor = barColors(data, accent);
				chart.update('none');
				return;
			}
			const render = style === 'bar' ? renderTrackerBarChart : renderTrackerLineChart;
			render(chartWrap, data, size, accent);
		});
	}

	// Stats
	const stats = el.createDiv({ cls: 'dashboard-tracker-stats' });
	const addStat = (label: string, value: string | number) => {
		const stat = stats.createDiv({ cls: 'dashboard-tracker-stat' });
		stat.createSpan({ cls: 'dashboard-tracker-stat-label', text: label });
		stat.createSpan({ cls: 'dashboard-tracker-stat-value', text: String(value) });
	};
	addStat(t('tracker.current'), latest);
	addStat(t('tracker.avg'), avg);

	addStat(t('tracker.trend'), trend);

	if (size === 'L') {
		addStat(t('tracker.streak'), t('tracker.dayCount', { count: latestStreak(data) }));
		addStat(t('tracker.min'), minVal);
		addStat(t('tracker.max'), maxVal);
	}
}

function renderTrackerLineChart(chartWrap: HTMLElement, data: TrackerDataPoint[], size: CardSize, accentColor: string): void {
	const canvasEl = chartWrap.createEl('canvas', { cls: 'dashboard-chart-canvas' });
	const ctx = canvasEl.getContext('2d');
	if (!ctx) return;

	new Chart(ctx, {
		type: 'line',
		data: {
			labels: data.map(p => p.date.slice(5)),
			datasets: [{
				data: data.map(p => p.value),
				borderColor: accentColor,
				backgroundColor: `${accentColor}22`,
				fill: true,
				tension: 0.4,
				pointRadius: size === 'L' ? 3 : 0,
				pointHoverRadius: 5,
				pointBackgroundColor: accentColor,
				borderWidth: 2,
			}],
		},
		options: {
			responsive: true,
			maintainAspectRatio: false,
			plugins: { legend: { display: false }, tooltip: { enabled: true } },
			scales: {
				x: { display: false },
				y: { display: false },
			},
			animation: motionPreference(chartWrap)?.matches ? false : { duration: 300 },
		},
	});
}

function barColors(data: TrackerDataPoint[], accent: string): string[] {
	const max = Math.max(...data.map(p => Math.abs(p.value ?? 0)));
	return data.map(p => {
		if (p.value === null) return 'transparent';
		const intensity = max > 0 ? Math.abs(p.value) / max : 0;
		return accent + Math.round(40 + intensity * 180).toString(16).padStart(2, '0');
	});
}

function renderTrackerBarChart(chartWrap: HTMLElement, data: TrackerDataPoint[], size: CardSize, accentColor: string): void {
	const canvasEl = chartWrap.createEl('canvas', { cls: 'dashboard-chart-canvas' });
	const ctx = canvasEl.getContext('2d');
	if (!ctx) return;

	const textColor = getDashboardCssColor('--db-text-muted', chartWrap);

	new Chart(ctx, {
		type: 'bar',
		data: {
			labels: data.map(p => p.date.slice(5)),
			datasets: [{
				data: data.map(p => p.value),
				backgroundColor: barColors(data, accentColor),
				borderRadius: 2,
				barPercentage: 0.8,
			}],
		},
		options: {
			responsive: true,
			maintainAspectRatio: false,
			plugins: { legend: { display: false }, tooltip: { enabled: true } },
			scales: {
				x: { display: false },
				y: { display: size === 'L', grid: { display: false }, ticks: { color: textColor, font: { size: 10 } } },
			},
			animation: motionPreference(chartWrap)?.matches ? false : { duration: 300 },
		},
	});
}

function renderTrackerHeatmap(el: HTMLElement, data: TrackerDataPoint[], minVal: number, maxVal: number, size: CardSize, accentColor: string): void {
	const heatmap = el.createDiv({ cls: 'dashboard-tracker-heatmap' });

	const range = maxVal - minVal || 1;
	const cellSize = size === 'M' ? 10 : 14;
	const gap = 2;

	// Organize data into weeks (columns), days are rows (Mon-Sun)
	// Each column = 1 week, from oldest to newest
	const firstDate = data[0] ? new Date(data[0].date + 'T00:00:00') : new Date();
	const startDayOfWeek = firstDate.getDay(); // 0=Sun, 1=Mon...
	const mondayOffset = startDayOfWeek === 0 ? 6 : startDayOfWeek - 1; // days from Monday

	// Build week columns
	const weeks: (TrackerDataPoint | null)[][] = [];
	let currentWeek: (TrackerDataPoint | null)[] = [];

	// Pad first week with nulls to align to Monday
	for (let i = 0; i < mondayOffset; i++) {
		currentWeek.push(null);
	}

	for (const point of data) {
		currentWeek.push(point);
		if (currentWeek.length === 7) {
			weeks.push(currentWeek);
			currentWeek = [];
		}
	}
	if (currentWeek.length > 0) {
		weeks.push(currentWeek);
	}

	// 保留整个统计区间，初始滚动到最新一周。

	const grid = heatmap.createDiv({ cls: 'dashboard-tracker-heatmap-grid' });
	grid.setCssProps({ 'display': 'grid' });
	grid.setCssProps({ 'grid-template-columns': `repeat(${weeks.length}, ${cellSize}px)` });
	grid.setCssProps({ 'grid-template-rows': `repeat(7, ${cellSize}px)` });
	grid.setCssProps({ 'gap': `${gap}px` });

	// Day labels (Mon, Tue, ... Sun) for L size
	if (size === 'L') {
		const labels = heatmap.createDiv({ cls: 'dashboard-tracker-heatmap-labels' });
		const dayNames = t('tracker.weekdays').split('|');
		for (const name of dayNames) {
			labels.createDiv({ cls: 'dashboard-tracker-heatmap-day-label', text: name });
		}
	}

	for (const week of weeks) {
		for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
			const point = week[dayIdx] ?? null;
			const cell = grid.createDiv({ cls: 'dashboard-tracker-heatmap-cell' });
			cell.setCssProps({ 'width': `${cellSize}px` });
			cell.setCssProps({ 'height': `${cellSize}px` });
			cell.setCssProps({ 'border-radius': 'var(--db-radius-control)' });

			if (point === null || point.value === null) {
				cell.addClass('dashboard-tracker-heatmap-cell--empty');
			} else {
				const intensity = (point.value - minVal) / range;
				const alpha = 0.38 + intensity * 0.62;
				cell.setCssProps({ 'background-color': accentColor });
				cell.setCssProps({ 'opacity': String(alpha) });
				cell.dataset.readingDay = point.date;
				cell.setAttribute('aria-label', `${point.date}: ${point.value}`);
			}
		}
	}
	enableHeatmapNavigation(grid);
	queueMicrotask(() => { if (grid.isConnected && !grid.dataset.scrollRestored) grid.scrollLeft = grid.scrollWidth; });
}

/** 一张热力图只占一个 Tab 停靠点。每列七天，跳过没有读数的日期。 */
export function enableHeatmapNavigation(grid: HTMLElement): void {
	const cells = Array.from(grid.children) as HTMLElement[];
	const valid = cells.filter(cell => cell.hasAttribute('aria-label'));
	let current = valid[valid.length - 1];
	if (!current) return;
	for (const cell of valid) {
		cell.setAttribute('role', 'button');
		cell.tabIndex = cell === current ? 0 : -1;
	}
	grid.addEventListener('focusin', event => {
		const cell = event.target as HTMLElement;
		if (!valid.includes(cell)) return;
		if (current) current.tabIndex = -1;
		current = cell;
		current.tabIndex = 0;
	});
	grid.addEventListener('click', event => {
		let target = event.target as HTMLElement;
		// 仅补齐格间空隙，空白日期和网格末端留白都不触发。按中心距离选取唯一读数。
		if (target === grid) {
			const gap = parseFloat(grid.style.gap) || 0;
			let best = Infinity;
			for (const cell of valid) {
				const rect = cell.getBoundingClientRect();
				const dx = Math.abs(event.clientX - rect.left - rect.width / 2);
				const dy = Math.abs(event.clientY - rect.top - rect.height / 2);
				if (dx > rect.width / 2 + gap || dy > rect.height / 2 + gap) continue;
				const distance = dx * dx + dy * dy;
				if (distance < best) { best = distance; target = cell; }
			}
		}
		const label = target === grid ? null : target.getAttribute('aria-label');
		if (label) new Notice(label);
	});
	grid.addEventListener('keydown', event => {
		if (event.isComposing || !current || event.target !== current) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat) current.click();
			return;
		}
		const step = ({ ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[event.key];
		if (!step) return;
		event.preventDefault();
		event.stopPropagation();
		for (let i = cells.indexOf(current) + step; i >= 0 && i < cells.length; i += step) {
			const cell = cells[i]!;
			if (cell.hasAttribute('aria-label')) { cell.focus(); return; }
		}
	});
}
