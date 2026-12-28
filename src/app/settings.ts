import { validNoteLocation } from '../data/vault-paths';
import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import { createIconButton } from '../ui/icon-button';
import { clearFieldError, showFieldError } from '../ui/field-error';
import { DocSearchModal } from '../features/quick-actions';
import { parseDashboardFile } from '../data/markdown';
import { markdownPath } from '../utils/markdown-path';
import { DASHBOARD_VIEW_TYPE, LEGACY_DASHBOARD_VIEW_TYPE } from '../core/identity';
import type DashboardPlugin from '../main';
import { DEFAULT_SETTINGS, type DashboardSettings } from '../core/types';
import { t, setLanguage } from '../core/i18n';
import { DashboardView } from './dashboard-view';

export type { DashboardSettings };

type TextKey = 'dashboardFile' | 'calendarFile' | 'dashboardTitle';

type Localize = (update: () => void) => void;

export class DashboardSettingTab extends PluginSettingTab {
	constructor(app: App, public plugin: DashboardPlugin) {
		super(app, plugin);
	}

	private readonly pending = new Map<keyof DashboardSettings, { value: unknown; restore: boolean }>();
	private readonly validating = new Map<TextKey, { value: string }>();
	private readonly inputs = new Map<keyof DashboardSettings, HTMLInputElement>();
	private readonly reset = new Map<keyof DashboardSettings, () => void>();
	private updateLabels?: () => void;

	private async save<K extends keyof DashboardSettings>(key: K, value: DashboardSettings[K],
		done?: () => void): Promise<void> {
		const previous = this.pending.get(key);
		if (value === (previous ? previous.value : this.plugin.settings[key])) return;
		const request = { value, restore: false };
		this.pending.set(key, request);
		try {
			await this.plugin.saveSettings({ [key]: value });
		} catch {
			if (this.pending.get(key) === request) {
				const field = this.inputs.get(key);
				if (field?.isConnected && field.value === value && !request.restore) {
					showFieldError(field, t('settings.saveFailed'), field.closest<HTMLElement>('.setting-item') ?? field);
					return;
				}
				if (!field || (request.restore && field.value === value)) this.reset.get(key)?.();
			}
			new Notice(t('settings.saveFailed'));
			return;
		} finally {
			if (this.pending.get(key) === request) this.pending.delete(key);
		}
		done?.();
	}

	private activeHome(path: string): boolean {
		return [DASHBOARD_VIEW_TYPE, LEGACY_DASHBOARD_VIEW_TYPE].some(type =>
			this.app.workspace.getLeavesOfType(type).some(leaf => leaf.view instanceof DashboardView
				&& leaf.view.dashboardPath?.toLowerCase() === path.toLowerCase()));
	}

	private textSetting(key: TextKey, localize: Localize): void {
		const title = key === 'dashboardTitle';
		const message = key === 'calendarFile' ? 'calendar.file' : 'settings.' + key;
		const row = new Setting(this.containerEl);
		row.settingEl.addClass('db-setting-text');
		row.addText(text => {
			const input = text.inputEl;
			this.inputs.set(key, input);
			this.reset.set(key, () => { text.setValue(this.plugin.settings[key]); });
			const submitted = () => {
				const pending = this.pending.get(key)?.value;
				return typeof pending === 'string' ? pending : this.plugin.settings[key];
			};
			text.setValue(this.validating.get(key)?.value ?? submitted());
			localize(() => {
				row.setName(t(message)).setDesc(t(message + 'Desc'));
				text.setPlaceholder(title ? t('main.dashboard') : DEFAULT_SETTINGS[key]);
				input.setAttribute('aria-label', t(message));
			});
			input.addEventListener('input', () => {
				if (this.inputs.get(key) !== input) return;
				this.validating.delete(key);
				const pending = this.pending.get(key);
				if (pending) pending.restore = false;
			});
			// 切换设置页会移除输入框，但不应取消此前的普通失焦提交。
			const commit = async (request: { value: string }) => {
				if (this.validating.get(key) !== request) return;
				const fail = (message: string) => {
					this.validating.delete(key);
					const field = this.inputs.get(key);
					if (field?.isConnected) showFieldError(field, message, field.closest<HTMLElement>('.setting-item') ?? field);
					else new Notice(message);
				};
				const submit = (value: string, done: () => void) => {
					this.validating.delete(key);
					const field = this.inputs.get(key);
					if (field) field.value = value;
					return this.save(key, value, done);
				};
				const value = request.value.trim();
				if (title) {
					await submit(value, () => this.plugin.refreshAllDashboards());
					return;
				}
				const path = markdownPath(value || DEFAULT_SETTINGS[key]);
				const other = markdownPath(this.plugin.settings[key === 'calendarFile' ? 'dashboardFile' : 'calendarFile']);
				if (!path || path.toLowerCase() === other?.toLowerCase()
					|| !validNoteLocation(this.app.vault, path)) {
					return fail(t('settings.badPath'));
				}
				if (key === 'calendarFile' && this.activeHome(path)) {
					return fail(t('settings.activeHome'));
				}
				const existing = this.app.vault.getFileByPath(path);
				if (key === 'dashboardFile' && existing) {
					const content = await this.app.vault.read(existing).catch(() => null);
					if (this.validating.get(key) !== request) return;
					if (this.app.vault.getFileByPath(path) !== existing || content === null || !parseDashboardFile(content)) {
						return fail(t('sync.notHome'));
					}
					if (path.toLowerCase() === markdownPath(this.plugin.settings.calendarFile)?.toLowerCase()) {
						return fail(t('settings.badPath'));
					}
				}
				await submit(path, () => {
					if (key === 'calendarFile') this.plugin.refreshAllDashboards('week');
				});
			};
			const schedule = (defer = false) => {
				if (this.inputs.get(key) !== input || this.validating.get(key)?.value === input.value) return;
				clearFieldError(input);
				const request = { value: input.value };
				this.validating.set(key, request);
				// 宿主按 Esc 时会先让输入框失焦。等本次按键处理完再提交，避免把取消当成保存。
				if (defer) (input.ownerDocument.defaultView ?? window).setTimeout(() => void commit(request), 0);
				else void commit(request);
			};
			input.addEventListener('change', () => schedule(true));
			input.addEventListener('keydown', event => {
				if (event.isComposing || this.inputs.get(key) !== input) return;
				if (event.defaultPrevented && event.key !== 'Escape') return;
				if (event.key !== 'Enter' && event.key !== 'Escape') return;
				event.stopPropagation();
				event.preventDefault();
				if (event.repeat) return;
				if (event.key === 'Enter') schedule();
				else {
					this.validating.delete(key);
					clearFieldError(input);
					// Esc 仅撤销当前草稿，之前已提交的值仍可能正在写入。
					const pending = this.pending.get(key);
					if (pending) pending.restore = true;
					text.setValue(submitted());
				}
			});
			if (title) return;
			const choose = () => t('settings.choose', { file: t(message) });
			const button = createIconButton(row.controlEl, 'folder-open', choose(), 'clickable-icon');
			localize(() => button.setAttribute('aria-label', choose()));
			button.onclick = () => {
				new DocSearchModal(this.app, ({ path }) => {
					text.setValue(path);
					schedule();
				}, choose()).open();
			};
		});
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('reman-workspace-settings');
		// 语言落盘期间可能已有输入或待完成的验证，只更新文案以保留控件和焦点。
		const labels: Array<() => void> = [];
		const localize: Localize = update => { labels.push(update); };
		const heading = (key: string) => {
			const row = new Setting(containerEl).setHeading();
			localize(() => { row.setName(t('settings.' + key)); });
		};
		heading('basic');
		const language = new Setting(containerEl);
		language.addDropdown(dropdown => {
			localize(() => {
				language.setName(t('settings.language'));
				dropdown.selectEl.setAttribute('aria-label', t('settings.language'));
			});
			this.reset.set('language', () => { dropdown.setValue(this.plugin.settings.language); });
			const pending = this.pending.get('language')?.value;
			dropdown.addOptions({ en: t('settings.languageEn'), zh: t('settings.languageZh') })
				.setValue(typeof pending === 'string' ? pending : this.plugin.settings.language)
				.onChange(value => {
					if (value !== 'en' && value !== 'zh') return;
					void this.save('language', value, () => {
						setLanguage(this.plugin.settings.language);
						this.updateLabels?.();
						this.plugin.refreshAllDashboards();
					});
				});
		});
		this.textSetting('dashboardTitle', localize);

		heading('files');
		this.textSetting('dashboardFile', localize);
		this.textSetting('calendarFile', localize);

		heading('display');
		const startup = new Setting(containerEl);
		startup.addToggle(toggle => {
			localize(() => {
				startup.setName(t('settings.openDashboardOnStartup')).setDesc(t('settings.openDashboardOnStartupDesc'));
				toggle.toggleEl.setAttribute('aria-label', t('settings.openDashboardOnStartup'));
			});
			this.reset.set('openDashboardOnStartup', () => { toggle.setValue(this.plugin.settings.openDashboardOnStartup); });
			toggle.setValue(Boolean(this.pending.get('openDashboardOnStartup')?.value ?? this.plugin.settings.openDashboardOnStartup))
				.onChange(value => void this.save('openDashboardOnStartup', value));
		});

		const recent = new Setting(containerEl);
		const recentCount = Number(this.pending.get('recentDocCount')?.value ?? this.plugin.settings.recentDocCount);
		const count = recent.nameEl.createSpan({ cls: 'db-setting-count', text: String(recentCount) });
		recent.addSlider(slider => {
			slider.setLimits(3, 15, 1).setValue(recentCount);
			const input = slider.sliderEl;
			this.reset.set('recentDocCount', () => {
				slider.setValue(this.plugin.settings.recentDocCount);
				count.setText(input.value);
			});
			localize(() => {
				recent.setName(t('settings.recentCount'));
				recent.nameEl.appendChild(count);
				input.setAttribute('aria-label', t('settings.recentCount'));
			});
			input.addEventListener('input', () => count.setText(input.value));
			input.addEventListener('change', () => {
				count.setText(input.value);
				void this.save('recentDocCount', input.valueAsNumber, () => this.plugin.refreshAllDashboards('recent'));
			});
		});

		const usage = new Setting(containerEl);
		usage.addButton(button => {
			localize(() => {
				usage.setName(t('usage.title')).setDesc(t('usage.setting'));
				button.setButtonText(t('usage.manage'));
			});
			button.onClick(() => this.plugin.manageUsage());
		});
		this.updateLabels = () => labels.forEach(update => update());
		this.updateLabels();
	}
}
