import { t } from '../../core/i18n';

function luminance(rgb: Uint8ClampedArray): number {
	return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
		const value = rgb[index]! / 255;
		return sum + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
	}, 0);
}

// 只对横幅底色做提示，不读取背景图片或改写用户选择。
export function quotePreview(parent: HTMLElement, quote: HTMLTextAreaElement, picker: HTMLInputElement,
	source: HTMLElement | null | undefined, color: () => string): () => void {
	const preview = parent.createDiv('db-quote-preview');
	const warning = parent.createDiv({ cls: 'db-quote-warning', attr: { role: 'status' } });
	warning.id = 'db-quote-' + crypto.randomUUID();
	picker.setAttribute('aria-describedby', warning.id);
	const doc = parent.ownerDocument;
	const win = doc.defaultView ?? window;
	const canvas = doc.createElement('canvas');
	canvas.width = canvas.height = 1;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	const sample = (value: string) => {
		ctx!.fillStyle = value;
		ctx!.fillRect(0, 0, 1, 1);
		return ctx!.getImageData(0, 0, 1, 1).data;
	};
	const text = () => preview.setText(quote.value.trim() || t('banner.colorPreview'));
	const update = () => {
		const owner = source?.closest<HTMLElement>('.reman-workspace-root');
		const vars = owner?.isConnected && win.getComputedStyle(owner);
		preview.style.backgroundColor = vars ? vars.getPropertyValue('--db-bg-banner') : '';
		preview.style.color = color() || (vars ? vars.getPropertyValue('--db-banner-text') : '');
		if (!ctx) return;
		const style = win.getComputedStyle(preview);
		const background = luminance(sample(style.backgroundColor));
		const rgb = sample(style.color);
		const foreground = luminance(rgb);
		if (!color()) picker.value = '#' + Array.from(rgb.slice(0, 3), n => n.toString(16).padStart(2, '0')).join('');
		const ratio = (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
		const low = !!color() && ratio < 4.5;
		warning.hidden = !low;
		warning.setText(low ? t('banner.lowContrast') : '');
	};
	quote.addEventListener('input', text);
	picker.addEventListener('input', update);
	parent.querySelector('.dashboard-banner-color-reset')?.addEventListener('click', update);
	const observer = new win.MutationObserver(update);
	const options = { attributes: true, attributeFilter: ['class', 'style'] };
	observer.observe(doc.body, options);
	if (source) observer.observe(source, options);
	text();
	update();
	return () => observer.disconnect();
}
