import { showFieldError } from '../../ui/field-error';
import { createButton } from '@reman/obsidian-ui';
import { createIconButton } from '../../ui/icon-button';
import type { DeviceConfig } from './collector';
import { renderDeviceSettings } from './device-settings';
import { App, Menu, Setting } from 'obsidian';
import { t } from '../../core/i18n';
import type { UsageItem } from '../../core/types';
import { DashboardModal } from '../../ui/dashboard-modal';
import { initializeDashboardModal } from '../../ui/theme';
import { createSaveActions, createModalInputField } from '../../ui/modal-form';
import { isUsageItem, presets } from './index';

export class UsageModal extends DashboardModal {
	private menu?: Menu;

	constructor(app: App, private items: UsageItem[], private config: DeviceConfig,
		private save: (items: UsageItem[], config: DeviceConfig, calibration?: number) => Promise<void>) {
		super(app);
	}

	onOpen(): void {
		initializeDashboardModal(this, t('usage.manage'));
		const root = this.contentEl;
		root.addClass('dashboard-usage-settings');
		const selected = new Set(this.items.map(item => item.key));
		const { config } = this;
		for (const key of presets) {
			const label = t('usage.' + key);
			const row = new Setting(root).setName(label);
			const help = row.infoEl.createDiv({ cls: 'setting-item-description', text: t('usage.' + key + 'Help') });
			help.hidden = true;
			help.id = 'db-help-' + crypto.randomUUID();
			const info = createIconButton(row.nameEl, 'info', t('usage.help', { name: label }), 'dashboard-usage-help');
			info.setAttribute('aria-controls', help.id);
			info.setAttribute('aria-expanded', 'false');
			info.onclick = () => {
				help.hidden = !help.hidden;
				info.setAttribute('aria-expanded', String(!help.hidden));
			};
			row.addToggle(toggle => {
				toggle.toggleEl.setAttribute('aria-label', label);
				toggle.setValue(selected.has(key)).onChange(enabled => {
					if (enabled) selected.add(key);
					else selected.delete(key);
					device.update();
				});
			});
		}
		const list = root.createDiv({ cls: 'dashboard-modal-form' });
		const editors = new Map<HTMLElement, (items: UsageItem[]) => UsageItem | void>();
		const add = (item: UsageItem, fromFile = Boolean(item.key)) => {
			const box = list.createDiv({ cls: 'dashboard-usage-editor' });
			const field = (key: string, value?: string | number, number = false) => {
				const input = createModalInputField(box, {
					label: t('usage.' + key), type: number ? 'number' : 'text', value: String(value ?? ''),
				});
				if (number) input.step = 'any';
				return input;
			};
			const name = field('name', item.name);
			const remove = createIconButton(box, 'trash-2', t('common.delete'));
			remove.addEventListener('click', () => {
				const next = box.nextElementSibling ?? box.previousElementSibling;
				editors.delete(box);
				box.remove();
				(next?.querySelector('input') ?? addButton).focus();
			});
			if (fromFile) {
				const key = field('key', item.key.trim());
				editors.set(box, items => {
					const item = { key: key.value.trim(), name: name.value.trim() };
					if (!item.name) return showFieldError(name, t('field.name'));
					if (!isUsageItem(item)) return showFieldError(key, t('field.key'));
					if (presets.some(k => k === item.key) || items.some(i => i.key === item.key)) {
						return showFieldError(key, t('field.duplicate'));
					}
					return item;
				});
			} else {
				const remaining = field('remaining', item.remaining, true);
				const unit = field('unit', item.unit);
				const total = field('limit', item.limit, true);
				editors.set(box, () => {
					const item = {
						key: '', name: name.value.trim(), unit: unit.value.trim(), remaining: remaining.valueAsNumber,
						limit: total.value ? total.valueAsNumber : undefined,
					};
					if (!item.name) return showFieldError(name, t('field.name'));
					if (!Number.isFinite(item.remaining)) return showFieldError(remaining, t('field.amount'));
					if (!item.unit) return showFieldError(unit, t('field.unit'));
					if (total.validity.badInput || !isUsageItem(item)) return showFieldError(total, t('field.limit'));
					return item;
				});
			}
			return name;
		};
		for (const item of this.items) {
			if (!presets.some(key => key === item.key)) add(item);
		}
		const buttons = root.createDiv('dashboard-usage-actions');
		const addButton = createButton(buttons, t('usage.addItem'));
		addButton.setAttribute('aria-haspopup', 'menu');
		addButton.setAttribute('aria-expanded', 'false');
		addButton.onclick = () => {
			this.menu?.hide();
			const menu = this.menu = new Menu();
			for (const fromFile of [false, true]) {
				menu.addItem(item => item.setTitle(t(fromFile ? 'usage.addFile' : 'usage.add'))
					.onClick(() => { add({ name: '', key: '' }, fromFile).focus(); }));
			}
			menu.onHide(() => {
				this.menu = undefined;
				addButton.setAttribute('aria-expanded', 'false');
				if (root.ownerDocument.activeElement === root.ownerDocument.body) addButton.focus();
			});
			addButton.setAttribute('aria-expanded', 'true');
			const { left, bottom } = addButton.getBoundingClientRect();
			menu.showAtPosition({ x: left, y: bottom }, root.ownerDocument);
		};
		const lisaDisplay = this.items.find(item => item.key === 'lisahost')?.lisaDisplay;
		const device = renderDeviceSettings(root, config, selected, lisaDisplay);
		createSaveActions(root, async () => {
			const result: UsageItem[] = presets.filter(key => selected.has(key)).map(key => {
				const item: UsageItem = { key, name: t('usage.' + key) };
				if (key === 'lisahost') item.lisaDisplay = device.display();
				return item;
			});
			for (const read of editors.values()) {
				const item = read(result);
				if (!item) return;
				result.push(item);
			}
			if (!device.validate()) return;
			await this.save(result, config, device.calibration());
			this.close();
		}, () => this.close());
	}

	onClose(): void {
		this.menu?.hide();
		this.contentEl.empty();
	}
}
