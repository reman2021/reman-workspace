import { isProtectedHome } from '../../data/home-protection';
import { propertyType } from '../../utils/internal-api';
import { editableProperty, propertyInput } from './property';
import { showFieldError } from '../../ui/field-error';
import { formatValue } from '../../utils/value';
import { bindInlineEdit } from '../../ui/inline-edit';
import { createIconButton } from '../../ui/icon-button';
import { App, Notice, TFile } from 'obsidian';
import { t } from '../../core/i18n';

export function startCellEdit(
	td: HTMLElement,
	file: TFile,
	prop: string,
	originalValue: unknown,
	app: App,
	committed: (value: unknown) => void,
): void {
	if (td.querySelector('input, select')) return;

	if (isProtectedHome(app, file.path)) {
		new Notice(t('library.home'));
		return;
	}
	const assigned = propertyType(app, prop);
	const temporal = assigned === 'date' || assigned === 'datetime';
	if (!editableProperty(originalValue) || (temporal && originalValue != null && typeof originalValue !== 'string')) {
		new Notice(t('library.complex'));
		return;
	}
	const expected = JSON.stringify(originalValue);
	const path = file.path;
	const isArr = Array.isArray(originalValue);
	const displayValue = originalValue == null ? '' : isArr
		? (originalValue as unknown[]).map(String).join(', ')
		: formatValue(originalValue);

	td.empty();
	td.removeClass('dashboard-library-table-empty');

	// 原生控件会静默清空无法表示的值。旧格式先原样显示，修改后再校验。
	const native = temporal && (!displayValue || propertyInput(displayValue, originalValue, assigned) !== undefined);
	const type = native ? (assigned === 'date' ? 'date' : 'datetime-local') : 'text';
	const input = td.createEl('input', {
		cls: 'dashboard-library-table-edit-input',
		attr: { type, 'aria-label': prop, value: displayValue },
	});
	if (type === 'datetime-local') input.step = '1';
	if (displayValue && !input.value) {
		input.type = 'text';
		input.value = displayValue;
	}
	// datetime-local 可能把 :00 秒省略，未修改时保留文件原文。
	const initial = input.value;
	input.focus();
	if (input.type === 'text') input.select();

	let latest = originalValue;
	let conflict = false;
	let actions: HTMLElement | undefined;
	const fail = (message: string) => {
		input.disabled = false;
		// 失败后改为显式提交，避免移焦到取消按钮时再次触发写入。
		td.dataset.dbEditGroup = '';
		actions?.remove();
		actions = td.createDiv('db-cell-actions');
		actions.onpointerdown = event => event.preventDefault();
		if (!conflict) createIconButton(actions, 'check', t('common.save')).onclick = () => void end(true);
		else {
			input.type = 'text'; // 允许完整复制日期时间草稿。
			input.readOnly = true;
		}
		createIconButton(actions, 'x', t('common.cancel')).onclick = () => void end(false);
		showFieldError(input, message);
		return false as const;
	};
	const finish = (value: unknown) => {
		delete td.dataset.dbEditGroup;
		committed(value);
		const text = Array.isArray(value) ? value.map(String).join(', ') : formatValue(value);
		td.textContent = text || '—';
		td.toggleClass('dashboard-library-table-empty', !text);
		td.dispatchEvent(new CustomEvent('dashboard-cell-end', { bubbles: true }));
	};

	const end = bindInlineEdit(input, save => {
		if (!save) return finish(latest);
		if (conflict) return fail(t('library.conflict'));
		const newValue = propertyInput(input.value.trim(), originalValue, assigned);
		if (input.validity.badInput || (input.value !== initial && (newValue === undefined || !input.validity.valid))) {
			return fail(t(assigned === 'date' ? 'library.dateFormat' : assigned === 'datetime' ? 'library.datetimeFormat' : 'library.invalidType'));
		}
		if (input.value === initial) return finish(originalValue);
		const changed = () => isProtectedHome(app, path) || file.path !== path || app.vault.getFileByPath(path) !== file
			|| propertyType(app, prop) !== assigned;
		if (changed()) {
			conflict = true;
			return fail(t('library.conflict'));
		}
		if (input.ownerDocument.activeElement === input) td.focus({ preventScroll: true });
		input.disabled = true;

		const write = async () => {
			try {
				await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
					latest = Object.prototype.hasOwnProperty.call(fm, prop) ? structuredClone(fm[prop]) : undefined;
					if (changed() || JSON.stringify(latest) !== expected) {
						conflict = true;
						throw new Error('Property changed');
					}
					if (newValue === null) delete fm[prop];
					else Object.defineProperty(fm, prop, { value: newValue, enumerable: true, configurable: true, writable: true });
				});
			} catch {
				return fail(conflict ? t('library.conflict') : t('library.writeFailed', { property: prop }));
			}
			finish(newValue === null ? undefined : newValue);
			return true;
		};
		return write();
	});
}
