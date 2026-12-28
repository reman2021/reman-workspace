import { clearFieldError, showFieldError } from '../../ui/field-error';
import { Platform, Setting } from 'obsidian';
import { t } from '../../core/i18n';
import { createModalSelectField, createModalInputField } from '../../ui/modal-form';
import { maxIntervalMinutes, validInterval, validVariable, type DeviceConfig } from './collector';

export function renderDeviceSettings(root: HTMLElement, config: DeviceConfig, selected: Set<string>, initialDisplay: 'used' | 'remaining' = 'remaining') {
	const section = root.createDiv({ cls: 'dashboard-usage-device' });
	const lisa = section.createEl('details');
	lisa.createEl('summary', { text: t('usage.lisaOptions') });
	const displayRow = lisa.createDiv({ cls: 'dashboard-usage-grid' });
	const mode = createModalSelectField(displayRow, {
		label: t('usage.lisaDisplay'), inputClass: 'dropdown',
		value: initialDisplay === 'used' ? 'used' : 'remaining',
		choices: { remaining: t('usage.remaining'), used: t('usage.usedLabel') },
	});
	const display = (): 'used' | 'remaining' => mode.value === 'used' ? 'used' : 'remaining';
	const updateLisa = () => { lisa.hidden = !selected.has('lisahost'); };
	if (!Platform.isDesktopApp) {
		root.createEl('p', { text: t('usage.mobile') });
		updateLisa();
		return { update: updateLisa, display, validate: () => true, calibration: () => undefined };
	}
	new Setting(section).setName(t('usage.auto')).setDesc(t('usage.autoHelp'))
		.addToggle(toggle => {
			toggle.toggleEl.setAttribute('aria-label', t('usage.auto'));
			toggle.setValue(config.enabled).onChange(enabled => {
				config.enabled = enabled;
				update();
			});
		});
	const interval = createModalInputField(section, {
		label: t('usage.interval'), type: 'number', value: String(config.intervalMinutes), fieldClass: 'dashboard-usage-interval',
	});
	interval.min = '1';
	interval.max = String(maxIntervalMinutes);
	interval.step = '1';
	const deep = section.createDiv();
	deep.createEl('h3', { text: t('usage.deepseekOptions') });
	const variable = createModalInputField(deep, {
		label: t('usage.variable'), value: config.variable, placeholder: t('usage.variableHelp'), fieldClass: 'dashboard-usage-variable',
	});
	variable.autocomplete = 'off';
	section.append(lisa);
	const grid = lisa.createDiv({ cls: 'dashboard-usage-grid' });
	displayRow.before(grid);
	const field = (key: string, value: string | number, numeric = false) => {
		const input = createModalInputField(grid, { label: t('usage.' + key), value: String(value), type: numeric ? 'number' : 'text' });
		if (numeric) input.step = 'any';
		return input;
	};
	const opts = config.lisa;
	const host = field('host', opts.host);
	const iface = field('iface', opts.iface);
	host.placeholder = t('usage.example', { value: 'lisa-vps' });
	iface.placeholder = t('usage.example', { value: 'ens3' });
	const reset = field('day', opts.resetDay || '', true);
	const total = field('total', opts.limit, true);
	const dropdown = (key: string, value: string, choices: Record<string, string>) =>
		createModalSelectField(grid, { label: t('usage.' + key), inputClass: 'dropdown', value, choices });
	const direction = dropdown('direction', opts.direction, {
		'': t('usage.choose'), both: t('usage.both'), tx: t('usage.tx'), rx: t('usage.rx'),
	});
	const bytes = dropdown('bytes', String(opts.bytes), {
		'1000000000': '1,000,000,000', '1073741824': '1,073,741,824',
	});
	const used = createModalInputField(displayRow, {
		label: t('usage.calibrate'), type: 'number', placeholder: t('usage.calibrateHelp'),
	});
	used.step = 'any';
	function update() {
		interval.disabled = !config.enabled;
		interval.parentElement?.toggleAttribute('hidden', interval.disabled);
		if (interval.disabled) clearFieldError(interval);
		deep.hidden = !config.enabled || !selected.has('deepseek');
		if (deep.hidden) clearFieldError(variable);
		updateLisa();
		grid.hidden = !config.enabled;
		if (grid.hidden || lisa.hidden) {
			for (const field of [host, iface, reset, total, direction, used]) clearFieldError(field);
		}
		used.parentElement?.toggleAttribute('hidden', !config.enabled);
	}
	update();
	return {
		update, display,
		calibration: () => config.enabled && !lisa.hidden && used.value ? used.valueAsNumber : undefined,
		validate() {
			if (config.enabled) {
				if (!validInterval(interval.valueAsNumber)) {
					return showFieldError(interval, t('usage.intervalInvalid', { max: maxIntervalMinutes }));
				}
				config.intervalMinutes = interval.valueAsNumber;
			}
			if (!deep.hidden) {
				if (!validVariable(variable.value.trim())) {
					return showFieldError(variable, t('usage.invalidName'));
				}
				config.variable = variable.value.trim();
			}
			if (config.enabled && !lisa.hidden) {
				const day = reset.value ? reset.valueAsNumber : 0;
				const limit = total.valueAsNumber;
				const alias = host.value.trim();
				const device = iface.value.trim();
				const problem = (field: HTMLInputElement | HTMLSelectElement, key: string) => {
					lisa.open = true;
					showFieldError(field, t('field.' + key));
				};
				if ((alias && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(alias)) || (used.value && !alias)) return problem(host, 'alias');
				if (used.value && !device) return problem(iface, 'device');
				if (reset.validity.badInput || !Number.isInteger(day) || day < 0 || day > 31 || (used.value && !day)) return problem(reset, 'day');
				if (!Number.isFinite(limit) || limit <= 0) return problem(total, 'total');
				if (used.value && !direction.value) return problem(direction, 'direction');
				if (used.validity.badInput || used.valueAsNumber < 0) return problem(used, 'used');
				Object.assign(opts, {
					host: alias, iface: device, resetDay: day, limit,
					direction: direction.value, bytes: bytes.value ? Number(bytes.value) : opts.bytes,
				});
			}
			return true;
		},
	};
}
