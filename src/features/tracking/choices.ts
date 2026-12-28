import { createButton } from '@reman/obsidian-ui';
import { t } from '../../core/i18n';

/** 保留原生按钮的键盘操作，组名和当前选择可由辅助技术读取。 */
export function chartChoice<T extends string | number>(
	parent: HTMLElement, label: string, choices: readonly T[], current: T,
	display: (value: T) => string, select: (value: T) => void,
): void {
	const group = parent.createDiv({ cls: 'chart-config-field', attr: { role: 'group', 'aria-label': label } });
	group.createSpan({ text: label });
	const row = group.createDiv('chart-config-type-row');
	const buttons = choices.map(value => {
		const button = createButton(row, display(value), 'chart-config-type-btn');
		button.setAttribute('aria-pressed', String(value === current));
		button.onclick = () => {
			for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
			select(value);
		};
		return button;
	});
}

export function dayChoices(parent: HTMLElement, days: number[], current: number, select: (value: number) => void): void {
	chartChoice(parent, t('tracker.daysLabel'), days, current, value => t('tracker.days' + value), select);
}
