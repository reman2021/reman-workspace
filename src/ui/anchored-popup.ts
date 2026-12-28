import { attachPopover } from '@reman/obsidian-ui';

export { closePopoversIn as closePopupsIn } from '@reman/obsidian-ui';

/** 各分栏独立关闭浮层，旧的工作台样式变量继续随公共定位结果更新。 */
export function attachPopup(anchor: HTMLElement, popup: HTMLElement, close: () => void): () => void {
	popup.setCssProps({
		'--db-popup-width': 'var(--rm-popup-width)',
		'--db-popup-height': 'var(--rm-popup-height)',
	});
	return attachPopover(anchor, popup, close, target => target.closest('.reman-workspace-root'));
}
