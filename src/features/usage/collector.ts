import { Notice, Platform, type App, type DataAdapter } from 'obsidian';
import { t } from '../../core/i18n';
import type { UsageItem } from '../../core/types';
import { isObject } from '../../utils/validation';
import { presets } from './index';

const lisaGraceMs = 15 * 60_000;
const localKey = 'reman-workspace-usage-device';
// Browser timer delays are signed 32-bit milliseconds.
export const maxIntervalMinutes = Math.floor(0x7fffffff / 60_000);
type Provider = typeof presets[number];

export interface DeviceConfig {
	enabled: boolean;
	intervalMinutes: number;
	variable: string;
	lisa: {
		host: string;
		iface: string;
		resetDay: number;
		direction: string;
		limit: number;
		bytes: number;
	};
}

export function validVariable(name: string): boolean {
	return /^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(name);
}

export function validInterval(minutes: unknown): minutes is number {
	return typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 1 && minutes <= maxIntervalMinutes;
}

export function deviceConfig(app: App): DeviceConfig | undefined {
	let raw: unknown;
	try { raw = app.loadLocalStorage(localKey); }
	catch {
		new Notice(t('usage.deviceReadFailed'));
		return;
	}
	const saved = isObject(raw) ? raw : {};
	const lisa = isObject(saved.lisa) ? saved.lisa : {};
	const env = Platform.isDesktopApp ? globalThis.process?.env ?? {} : {};
	const numeric = (value: unknown, fallback: string | undefined, initial: number, valid: (n: number) => boolean) => {
		if (typeof value === 'number' && valid(value)) return value;
		const n = Number(fallback);
		return valid(n) ? n : initial;
	};
	const text = (value: unknown, fallback: string | undefined, valid: (s: string) => boolean) => {
		if (typeof value === 'string' && valid(value)) return value;
		return fallback && valid(fallback) ? fallback : '';
	};
	return {
		enabled: Platform.isDesktopApp && saved.enabled === true,
		intervalMinutes: validInterval(saved.intervalMinutes) ? saved.intervalMinutes : 5,
		variable: typeof saved.variable === 'string' && validVariable(saved.variable) ? saved.variable :
			(env.DeepSeekKey && !env.DEEPSEEK_API_KEY ? 'DeepSeekKey' : 'DEEPSEEK_API_KEY'),
		lisa: {
			host: text(lisa.host, env.LISA_HOST, s => !s || /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(s)),
			iface: text(lisa.iface, env.LISA_IFACE, s => !/[\r\n]/.test(s)),
			direction: text(lisa.direction, env.LISA_DIRECTION, s => ['', 'both', 'rx', 'tx'].includes(s)),
			resetDay: numeric(lisa.resetDay, env.LISA_RESET_DAY, 0, n => Number.isInteger(n) && n >= 0 && n <= 31),
			limit: numeric(lisa.limit, env.LISA_LIMIT_GB, 600, n => Number.isFinite(n) && n > 0),
			bytes: numeric(lisa.bytes, env.LISA_GB_BYTES, 1e9, n => n === 1e9 || n === 1073741824),
		},
	};
}

export function saveDeviceConfig(app: App, config: DeviceConfig): void {
	if (Platform.isDesktopApp && validVariable(config.variable)) app.saveLocalStorage(localKey, config);
}

// 只回滚原始本机值，避免将环境变量的默认值写入存储。
export function stageDeviceConfig(app: App, config: DeviceConfig): () => void {
	if (!Platform.isDesktopApp) return () => {};
	if (!validVariable(config.variable)) throw new Error(t('usage.deviceFailed'));
	const previous: unknown = app.loadLocalStorage(localKey) ?? null;
	saveDeviceConfig(app, config);
	return () => app.saveLocalStorage(localKey, previous);
}

async function query(key: Provider, config: DeviceConfig, signal: AbortSignal, previous?: unknown, calibration?: number) {
	const api = await import('../../../scripts/usage-sources.mjs');
	const options = { signal, variable: config.variable, lisa: config.lisa };
	if (key === 'lisahost') return api.readLisa(previous, calibration, options);
	const readings: unknown = await (key === 'chatgpt' ? api.readCodex(options) : api.readDeepSeek(options));
	return { readings };
}

// 快速重载会重新执行模块，旧实例已交给适配器的写入仍需完成。
// 仅按 Vault 适配器共享在途写入，完成时释放路径，不持有 Vault 引用。
const writeKey = Symbol.for('reman-workspace.usage-writes');
type Writes = Map<string, Promise<void>>;
function writesFor(adapter: DataAdapter, host: Window & { [writeKey]?: WeakMap<DataAdapter, Writes> } = window): Writes {
	const queues = host[writeKey] ??= new WeakMap<DataAdapter, Writes>();
	let writes = queues.get(adapter);
	if (!writes) {
		writes = new Map();
		queues.set(adapter, writes);
	}
	return writes;
}

// One scheduler per plugin instance. Changing settings invalidates all in-flight results.
export class UsageCollector {
	// Adapter writes cannot be aborted. A new configuration must wait for the same file only.
	private readonly writes: Writes;
	private timer?: number;
	private pending?: AbortController;
	private providers: Provider[] = [];
	private config?: DeviceConfig;
	private lisaPendingSince?: number;
	private statuses = new Map<string, string>();
	private listeners = new Set<() => void>();

	constructor(private adapter: DataAdapter, private directory: string, private read = query) {
		this.writes = writesFor(adapter);
	}

	configure(items: UsageItem[], config: DeviceConfig, calibration?: number): void {
		this.stop();
		if (!Platform.isDesktopApp || !config.enabled) return;
		this.config = config;
		this.providers = presets.filter(key => items.some(item => item.key === key));
		if (!this.providers.length) return;
		void this.collect(calibration);
		this.timer = window.setInterval(() => { void this.collect(); }, config.intervalMinutes * 60_000);
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	status(key: string, missing: boolean): string | undefined {
		const code = this.statuses.get(key);
		if (code === 'lisaPending' && !missing) return undefined;
		if (code) return t('usage.' + code, { variable: this.config?.variable ?? '' });
		if (missing && presets.some(p => p === key) && !this.providers.length) {
			return t(Platform.isDesktopApp ? 'usage.enableHint' : 'usage.mobile');
		}
		return undefined;
	}

	private notify(): void {
		this.listeners.forEach(listener => listener());
	}

	async collect(calibration?: number): Promise<void> {
		if (!this.config || this.pending || !this.providers.length) return;
		const config = this.config;
		const controller = new AbortController();
		const { signal } = controller;
		this.pending = controller;
		this.providers.forEach(key => {
			if (key !== 'lisahost' || this.lisaPendingSince === undefined) this.statuses.set(key, 'collecting');
		});
		this.notify();
		try {
			await Promise.all(this.providers.map(async key => {
				const path = this.directory + '/usage-' + key + '.json';
				let failure: string = key + 'Failed';
				try {
					const pending = this.writes.get(path);
					if (pending) await pending;
					if (signal.aborted) return;
					let previous: unknown;
					if (key === 'lisahost' && calibration === undefined && await this.adapter.exists(path)) {
						if (signal.aborted) return;
						previous = JSON.parse(await this.adapter.read(path));
					}
					if (signal.aborted) return;
					const result = await this.read(key, config, signal, previous, calibration);
					if (signal.aborted) return;
					failure = 'writeFailed';
					let complete!: () => void;
					this.writes.set(path, new Promise<void>(resolve => { complete = resolve; }));
					try {
						await this.adapter.write(path, JSON.stringify({ ...result, collectedAt: Date.now() }));
					} finally {
						this.writes.delete(path);
						complete();
					}
					if (signal.aborted) return;
					this.statuses.delete(key);
					if (key === 'lisahost') this.lisaPendingSince = undefined;
				} catch (error) {
					if (signal.aborted) return;
					const code = error instanceof Error ? error.message : '';
					if (key === 'lisahost' && code === 'lisaPending') {
						const now = Date.now();
						this.lisaPendingSince ??= now;
						this.statuses.set(key, now - this.lisaPendingSince >= lisaGraceMs ? 'lisaDelayed' : 'lisaPending');
					} else {
						if (key === 'lisahost') this.lisaPendingSince = undefined;
						this.statuses.set(key, ['codexMissing', 'missingKey', 'denied', 'lisaSetup', 'lisaData'].includes(code) ? code : failure);
					}
				}
				if (!signal.aborted) this.notify();
			}));
		} finally {
			if (this.pending === controller) this.pending = undefined;
		}
	}

	stop(): void {
		if (this.timer !== undefined) window.clearInterval(this.timer);
		this.timer = undefined;
		this.pending?.abort();
		this.pending = undefined;
		this.providers = [];
		this.statuses.clear();
		this.lisaPendingSince = undefined;
		this.config = undefined;
	}
}
