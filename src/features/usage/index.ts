import { isObject } from '../../utils/validation';
import { createIconButton } from '../../ui/icon-button';
import type { UsageCollector } from './collector';
import { type DataAdapter } from 'obsidian';
import type { UsageItem } from '../../core/types';
import { getLanguage, t } from '../../core/i18n';

type Reading = {
	remaining: number;
	unit: string;
	limit?: number;
	label?: string;
	resetsAt?: number;
};
type Snapshot = { collectedAt: number; readings: Reading[] };

export const presets = ['chatgpt', 'deepseek', 'lisahost'] as const;

export function isUsageItem(item: unknown): item is UsageItem {
	if (!isObject(item) || typeof item.key !== 'string' || typeof item.name !== 'string' || !item.name.trim()) return false;
	if (item.lisaDisplay !== undefined && item.lisaDisplay !== 'remaining' && item.lisaDisplay !== 'used') return false;
	if (item.unit !== undefined && typeof item.unit !== 'string') return false;
	if (item.limit !== undefined && !Number.isFinite(item.limit)) return false;
	if (item.remaining !== undefined && !Number.isFinite(item.remaining)) return false;
	if (item.key) return /^[a-z][a-z0-9_-]{0,39}$/.test(item.key);
	return validReading(item);
}

function validReading(value: unknown): value is Reading {
	return isObject(value) && typeof value.unit === 'string' && !!value.unit.trim()
		&& typeof value.remaining === 'number' && Number.isFinite(value.remaining)
		&& (value.limit === undefined || (typeof value.limit === 'number' && Number.isFinite(value.limit) && value.limit > 0 && value.remaining <= value.limit))
		&& (value.label === undefined || typeof value.label === 'string')
		&& (value.resetsAt === undefined || typeof value.resetsAt === 'number' && Number.isSafeInteger(value.resetsAt) && value.resetsAt > 0 && value.resetsAt < 8.64e15);
}

function parseSnapshot(text: string): Snapshot {
	const data: unknown = JSON.parse(text);
	if (!isObject(data) || typeof data.collectedAt !== 'number' || !Number.isSafeInteger(data.collectedAt)
		|| data.collectedAt <= 0 || data.collectedAt > Date.now() + 60_000
		|| !Array.isArray(data.readings) || !data.readings.length || !data.readings.every(validReading)) {
		throw new Error('Invalid usage data');
	}
	return { collectedAt: data.collectedAt, readings: data.readings };
}

function format(value: number, minimumFractionDigits = 0): string {
	return new Intl.NumberFormat('en', { minimumFractionDigits, maximumFractionDigits: 2, useGrouping: false }).format(value);
}

function readingTime(date: Date, compact = false): string {
	const now = new Date();
	const otherDay = date.toDateString() !== now.toDateString();
	const options: Intl.DateTimeFormatOptions = {};
	if (otherDay) {
		options.month = 'numeric';
		options.day = 'numeric';
		if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
	}
	if (!compact || !otherDay) {
		options.hour = options.minute = '2-digit';
		options.hourCycle = 'h23';
	}
	return date.toLocaleString(getLanguage() === 'zh' ? 'zh-CN' : 'en-GB', options);
}

function renderReading(parent: HTMLElement, value: Reading, item: UsageItem): void {
	const { remaining, limit, unit, label, resetsAt } = value;
	const row = parent.createDiv({ cls: 'dashboard-usage-row' });
	const space = unit === '%' ? '' : ' ';
	const lisa = item.key === 'lisahost' && limit !== undefined;
	const showUsed = lisa && item.lisaDisplay === 'used';
	const amount = showUsed ? limit - remaining : remaining;
	const caption = t(showUsed ? 'usage.usedLabel' : 'usage.remaining');
	const left = row.createSpan({ text: label ? label + ' ' + caption : caption });
	if (resetsAt) left.setAttribute('aria-label', t('usage.reset', { time: readingTime(new Date(resetsAt)) }));
	const text = lisa
		? `${format(amount)}/${format(limit)} ${unit} · ${format(Number((amount / limit * 100).toPrecision(12)), 2)}%`
		: format(amount) + space + unit;
	row.createEl('strong', { text });
	if (remaining <= (limit ?? 0) * 0.2) row.addClass('is-low');
	if (limit !== undefined) {
		const meter = parent.createEl('progress', { attr: { 'aria-label': item.name + ' ' + left.textContent } });
		meter.max = limit;
		meter.value = Math.min(limit, Math.max(0, amount));
		if (lisa) {
			meter.setAttribute('aria-valuetext', text);
			return;
		}
		const used = Number((limit - remaining).toPrecision(12));
		if (unit !== '%') parent.createDiv({ cls: 'dashboard-usage-note', text: t('usage.used', {
			amount: format(used), limit, unit, percent: format(Number((used * 100 / limit).toPrecision(12))),
		}) });
	}
}

export class UsageMonitor {
	private timer?: number;
	private readonly win = this.root.ownerDocument.defaultView ?? window;
	private stopped = false;
	private loading = false;
	private queued = false;
	private unsubscribe?: () => void;
	private snapshots = new Map<string, Snapshot>();
	private errors = new Map<string, string>();

	constructor(private root: HTMLElement, private adapter: DataAdapter, private directory: string,
		private items: UsageItem[], private configure: () => void, private collector?: UsageCollector) {
		this.unsubscribe = collector?.subscribe(() => { void this.refresh(); });
		if (items.some(item => item.key)) this.timer = this.win.setInterval(() => { void this.refresh(); }, 60_000);
	}

	mount(parent: HTMLElement): void {
		const card = parent.createDiv({ cls: 'dashboard-section dashboard-usage' });
		const header = card.createDiv({ cls: 'dashboard-usage-header' });
		header.createEl('h3', { cls: 'dashboard-section-title', text: t('usage.title') });
		const controls = header.createDiv({ cls: 'dashboard-usage-controls' });
		const button = (icon: string, label: string, action: () => void) => {
			const el = createIconButton(controls, icon, label, 'dashboard-usage-btn');
			el.addEventListener('click', action);
		};
		if (this.timer !== undefined) button('refresh-cw', t('usage.reload'), () => {
			void this.collector?.collect();
			void this.refresh();
		});
		button('settings-2', t('usage.manage'), this.configure);
		this.render(card.createDiv({ cls: 'dashboard-usage-body' }));
		void this.refresh();
	}

	private render(body: HTMLElement): void {
		body.empty();
		for (const source of this.items) {
			const block = body.createDiv({ cls: 'dashboard-usage-item' });
			const title = block.createDiv({ cls: 'dashboard-usage-row' });
			const item = presets.some(key => key === source.key) ? { ...source, name: t('usage.' + source.key) } : source;
			title.createSpan({ text: item.name });
			if (!item.key && validReading(item)) {
				title.createSpan({ text: t('usage.manual') });
				renderReading(block, item, item);
				continue;
			}
			const snapshot = this.snapshots.get(item.key);
			const message = this.collector?.status(item.key, !snapshot);
			let status = message ?? this.errors.get(item.key);
			if (snapshot) {
				const date = new Date(snapshot.collectedAt);
				const stale = Date.now() - snapshot.collectedAt > 30 * 60_000;
				const stamp = title.createEl('time', { text: readingTime(date, true), attr: { datetime: date.toISOString() } });
				stamp.setAttribute('aria-label', t('usage.updated', { time: readingTime(date) }));
				for (const value of snapshot.readings) renderReading(block, value, item);
				if (stale || snapshot.readings.some(v => v.resetsAt && v.resetsAt <= Date.now())) status ??= t('usage.stale');
			}
			if (!snapshot || status) block.createDiv({
				cls: status && status !== t('usage.collecting') && status !== t('usage.lisaPending')
					&& status !== t('usage.enableHint') && status !== t('usage.mobile')
					? 'dashboard-usage-error' : 'dashboard-usage-note', text: status || t('source.loading'),
			});
		}
	}

	private async refresh(): Promise<void> {
		if (this.stopped) return;
		if (this.loading) { this.queued = true; return; }
		this.loading = true;
		const keys = new Set(this.items.map(item => item.key).filter(Boolean));
		await Promise.all([...keys].map(async key => {
			const path = this.directory + '/usage-' + key + '.json';
			try {
				if (!await this.adapter.exists(path)) {
					this.snapshots.delete(key);
					this.errors.set(key, t('usage.missing', { key }));
				} else if (!this.stopped) {
					this.snapshots.set(key, parseSnapshot(await this.adapter.read(path)));
					this.errors.delete(key);
				}
			} catch {
				this.errors.set(key, t('usage.invalid', { key }));
			}
		}));
		this.loading = false;
		if (this.queued) { this.queued = false; void this.refresh(); return; }
		if (!this.stopped) this.root.querySelectorAll<HTMLElement>('.dashboard-usage-body').forEach(body => this.render(body));
	}

	stop(): void {
		this.stopped = true;
		this.unsubscribe?.();
		if (this.timer !== undefined) this.win.clearInterval(this.timer);
	}
}
