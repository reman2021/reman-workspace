import { protectHome } from './data/home-protection';
import { UsageCollector, deviceConfig, stageDeviceConfig, type DeviceConfig } from './features/usage/collector';
import { UsageModal } from './features/usage/modal';
import { parseSettings, type DamagedCollections } from './data/settings';
import { isObject } from './utils/validation';
import { markdownPath } from './utils/markdown-path';
import { watchDataPaths } from './data/vault-paths';
import { Plugin, Notice, type App } from 'obsidian';
import type { DashboardSettings } from './core/types';
import { DashboardSettingTab } from './app/settings';
import { DashboardView } from './app/dashboard-view';
import { setLanguage, t } from './core/i18n';
import {
	DASHBOARD_VIEW_TYPE,
	LEGACY_DASHBOARD_VIEW_TYPE,
	LEGACY_PLUGIN_ID,
	PLUGIN_ID,
} from './core/identity';

// 卸载不会等待已交给宿主的写入。重载时按 App 接续队列，包括失败回滚。
const queueKey = Symbol.for('reman-workspace.settings-queue');
function settingsQueues(host: Window & { [queueKey]?: WeakMap<App, Promise<void>> } = window) {
	return host[queueKey] ??= new WeakMap<App, Promise<void>>();
}

export default class DashboardPlugin extends Plugin {
	settings!: DashboardSettings;
	usageCollector?: UsageCollector;

	async onload(): Promise<void> {
		this.unloaded = false;
		await this.loadSettings();
		if (this.unloaded) return;
		this.register(protectHome(this.app, () => this.settings.dashboardFile));
		this.registerEvent(watchDataPaths(this.app, this));
		this.usageCollector = new UsageCollector(this.app.vault.adapter, `${this.app.vault.configDir}/plugins/${this.manifest.id}`);
		this.registerDomEvent(window, 'unload', () => this.usageCollector?.stop());
		const config = deviceConfig(this.app);
		if (config) this.usageCollector.configure(this.settings.usageItems, config);

		this.registerView(DASHBOARD_VIEW_TYPE, (leaf) => new DashboardView(leaf, this, DASHBOARD_VIEW_TYPE));
		this.registerView(LEGACY_DASHBOARD_VIEW_TYPE, (leaf) => new DashboardView(leaf, this, LEGACY_DASHBOARD_VIEW_TYPE));

		this.addRibbonIcon('home', t('main.openDashboard'), () => this.openDashboard());

		this.addCommand({
			id: 'open-dashboard',
			name: t('main.openDashboard'),
			callback: () => this.openDashboard(),
		});

		this.addSettingTab(new DashboardSettingTab(this.app, this));
		this.app.workspace.onLayoutReady(() => {
			if (this.settings.openDashboardOnStartup) void this.openDashboard(true);
		});
		let cssTimer: number | undefined;
		this.registerEvent(this.app.workspace.on('css-change', () => {
			window.clearTimeout(cssTimer);
			cssTimer = window.setTimeout(() => this.refreshAllDashboards(), 80);
		}));
		this.register(() => window.clearTimeout(cssTimer));
	}

	onunload(): void {
		this.unloaded = true;
		this.usageCollector?.stop();
		this.usageCollector = undefined;
	}

	private opening?: Promise<void>;

	private openDashboard(first = false): Promise<void> {
		if (this.unloaded) return Promise.resolve();
		this.opening ??= this.showDashboard(first)
			.catch(() => { new Notice(t('main.openFailed')); })
			.finally(() => { this.opening = undefined; });
		return this.opening;
	}

	private async showDashboard(first: boolean): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE)[0]
			?? this.app.workspace.getLeavesOfType(LEGACY_DASHBOARD_VIEW_TYPE)[0];
		const leaf = existing ?? this.app.workspace.getLeaf(first ? false : 'tab');
		await leaf.setViewState({ type: DASHBOARD_VIEW_TYPE, active: true });
		if (!this.unloaded) await this.app.workspace.revealLeaf(leaf);
	}

	private readFailure?: string;
	private damaged: DamagedCollections = {};

	private unloaded = false;

	private get settingsQueue(): Promise<void> {
		return settingsQueues().get(this.app) ?? Promise.resolve();
	}

	private queueSettings(operation: () => Promise<void>): Promise<void> {
		if (this.unloaded) return Promise.reject(new Error(t('settings.saveFailed')));
		const queues = settingsQueues();
		const task = this.settingsQueue.then(operation, operation);
		queues.set(this.app, task);
		const release = () => {
			if (queues.get(this.app) === task) queues.delete(this.app);
		};
		void task.then(release, release);
		return task;
	}

	loadSettings(): Promise<void> {
		return this.queueSettings(() => this.readSettings());
	}

	private async readSettings(): Promise<void> {
		if (this.unloaded) return;
		let raw: unknown;
		let legacy = false;
		try {
			raw = await this.loadData();
			// 宿主解析失败也可能返回空值，此时导入旧配置会覆盖当前文件。
			if (raw == null) {
				const { vault } = this.app;
				const dir = this.manifest?.dir ?? `${vault.configDir}/plugins/${PLUGIN_ID}`;
				if (await vault.adapter.exists(dir + '/data.json') !== false) throw new Error(t('settings.readFailed'));
			}
			if (raw == null || (isObject(raw) && !Object.keys(raw).length)) {
				const path = `${this.app.vault.configDir}/plugins/${LEGACY_PLUGIN_ID}/data.json`;
				const adapter = this.app.vault.adapter;
				legacy = true;
				if (await adapter.exists(path)) {
					raw = JSON.parse(await adapter.read(path));
				} else {
					legacy = false;
					raw = {};
				}
			}
		} catch {
			raw = null;
		}
		if (this.unloaded) return;
		const { settings, invalid, damaged } = parseSettings(raw);
		this.settings = settings;
		this.damaged = damaged;
		const incomplete = Object.keys(damaged).length > 0;
		this.readFailure = !isObject(raw) || (legacy && incomplete)
			? (legacy ? 'settings.legacyFailed' : 'settings.readFailed') : undefined;
		setLanguage(settings.language);
		if (invalid) {
			new Notice(t(this.readFailure ?? (incomplete ? 'settings.incomplete' : 'settings.invalid')));
		} else if (legacy) {
			try { await this.saveData(settings); }
			catch { new Notice(t('settings.saveFailed')); }
		}
	}

	private readonly moves = { dashboardFile: 0, calendarFile: 0 };

	saveSettings(changes: Partial<DashboardSettings>, options: { moved?: boolean; device?: DeviceConfig } = {}): Promise<void> {
		const paths = (['dashboardFile', 'calendarFile'] as const).filter(key => changes[key] !== undefined);
		if (options.moved) for (const key of paths) this.moves[key]++;
		const versions = { ...this.moves };
		const superseded = () => paths.some(key => versions[key] !== this.moves[key]);
		const templates = this.settings.taskTemplates;
		const commit = async () => {
			if (this.readFailure) throw new Error(t(this.readFailure));
			if (Object.keys(this.damaged).some(key => key in changes)) throw new Error(t('settings.incomplete'));
			if (changes.taskTemplates && templates !== this.settings.taskTemplates) throw new Error(t('actions.templateChanged'));
			const next = { ...this.settings, ...changes };
			if (!options.moved && paths.length && (superseded()
				|| markdownPath(next.dashboardFile)?.toLowerCase() === markdownPath(next.calendarFile)?.toLowerCase())) {
				throw new Error(t('settings.badPath'));
			}
			if (options.device) await this.saveUsageSettings(next, options.device);
			else await this.saveSnapshot(next);
			// 文件已在 Vault 中移动，较早的保存回调不能恢复旧位置。
			if (!options.moved && !superseded()) this.settings = { ...this.settings, ...changes };
		};
		return this.queueSettings(commit);
	}

	// 当前文件中的损坏条目仅用于原样保留，不进入运行时设置或旧版迁移。
	private saveSnapshot(next: DashboardSettings): Promise<void> {
		return this.saveData({ ...next, ...this.damaged });
	}

	// 本机设置和共享设置在同一队列中提交，避免失败回滚覆盖下一次本机修改。
	private async saveUsageSettings(next: DashboardSettings, device: DeviceConfig): Promise<void> {
		let rollback: () => void;
		try {
			rollback = stageDeviceConfig(this.app, device);
		} catch {
			throw new Error(t('usage.deviceFailed'));
		}
		try {
			await this.saveSnapshot(next);
		} catch {
			try { rollback(); } catch { throw new Error(t('usage.rollbackFailed')); }
			throw new Error(t('usage.saveFailed'));
		}
	}

	manageUsage(source?: HTMLElement): void {
		const device = deviceConfig(this.app);
		if (!device) return;
		new UsageModal(this.app, this.settings.usageItems, device, async (items, config, calibration) => {
			await this.saveSettings({ usageItems: items }, { device: config });
			this.usageCollector?.configure(items, config, calibration);
			for (const type of [DASHBOARD_VIEW_TYPE, LEGACY_DASHBOARD_VIEW_TYPE]) {
				for (const leaf of this.app.workspace.getLeavesOfType(type)) {
					if (leaf.view instanceof DashboardView) leaf.view.refreshUsage();
				}
			}
		}).open(source);
	}

	refreshAllDashboards(scope: 'all' | 'week' | 'recent' = 'all'): void {
		const leaves = [
			...this.app.workspace.getLeavesOfType(DASHBOARD_VIEW_TYPE),
			...this.app.workspace.getLeavesOfType(LEGACY_DASHBOARD_VIEW_TYPE),
		];
		for (const leaf of new Set(leaves)) {
			if (leaf.view instanceof DashboardView) {
				if (scope === 'week') void leaf.view.refreshWeekMarkers();
				else if (scope === 'recent') leaf.view.refreshRecentDocs();
				else void leaf.view.refresh();
			}
		}
	}
}
