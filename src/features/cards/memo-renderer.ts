import { handleAsync } from '../../utils/async';
import { isEditing, rememberControl, trackInlineEdit } from '../../ui/inline-edit';
import { keyboardAction } from '../../ui/keyboard';
import type { App } from 'obsidian';
import type { DashboardCard, RenderCallbacks } from '../../core/types';
import { t } from '../../core/i18n';
import { attachFileSuggest } from '../../ui/file-suggest';
import { renderTextWithLinks } from '../../ui/rich-text';

export function renderMemoBody(container: HTMLElement, card: DashboardCard, callbacks: RenderCallbacks, app: App): void {
	const text = [card.blockquote && card.blockquote.split('\n').map(line => '> ' + line).join('\n'), card.body].filter(Boolean).join('\n');
	let dirty = false;
	let release: (() => void) | undefined;

	// View mode: rendered text with clickable links
	const view = container.createDiv({ cls: 'dashboard-memo-view' });
	renderMemoViewContent(view, text, app);
	keyboardAction(view);
	view.addEventListener('click', () => {
		release = trackInlineEdit(textarea);
		view.setCssProps({ 'display': 'none' });
		textarea.setCssProps({ 'display': '' });
		textarea.focus();
	});

	// Edit mode: textarea (hidden by default)
	const textarea = container.createEl('textarea', {
		cls: 'dashboard-memo-textarea',
		text: text,
		attr: { 'aria-label': t('ui.memo'), placeholder: t('renderer.writeThoughts') },
	});
	textarea.setCssProps({ 'display': 'none' });

	attachFileSuggest(textarea, app);

	textarea.addEventListener('input', () => {
		dirty = true;
	});

	const save = () => {
		if (!dirty) return undefined;
		dirty = false;
		const value = textarea.value;
		const lines = value.split('\n');
		const quoteLines: string[] = [];
		const bodyLines: string[] = [];

		for (const line of lines) {
			if (!bodyLines.length && line.startsWith('> ')) {
				quoteLines.push(line.slice(2));
			} else {
				bodyLines.push(line);
			}
		}

		return callbacks.onMemoUpdate(card, {
			body: bodyLines.join('\n').replace(/^\n+|\n+$/g, ''),
			blockquote: quoteLines.join('\n'),
		});
	};

	let restoreFocus: (() => void) | undefined;
	textarea.addEventListener('keydown', event => {
		if (event.isComposing || event.defaultPrevented) return;
		if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.ctrlKey || event.metaKey))) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Escape') {
			textarea.value = text;
			dirty = false;
		}
		restoreFocus = rememberControl(view, '.dashboard-memo-view');
		textarea.blur();
	});

	textarea.addEventListener('blur', handleAsync(async () => {
		const restore = restoreFocus;
		restoreFocus = undefined;
		await Promise.resolve();
		if (textarea.readOnly || !isEditing(textarea) || textarea.ownerDocument.activeElement === textarea) return;
		const pending = save();
		if (pending) {
			textarea.readOnly = true;
			const saved = await pending;
			textarea.readOnly = false;
			if (!saved) {
				dirty = true;
				if (restore && textarea.ownerDocument.activeElement === textarea.ownerDocument.body) textarea.focus();
				return;
			}
		}
		// If re-render didn't happen (not dirty), switch to view manually
		if (view.isConnected) {
			renderMemoViewContent(view, textarea.value, app);
			view.setCssProps({ 'display': '' });
			textarea.setCssProps({ 'display': 'none' });
		}
		release?.();
		release = undefined;
		restore?.();
	}));
}

function renderMemoViewContent(container: HTMLElement, text: string, app: App): void {
	container.empty();
	if (!text) {
		container.addClass('dashboard-memo-view--empty');
		container.setText(t('renderer.writeThoughts'));
		return;
	}
	container.removeClass('dashboard-memo-view--empty');

	const lines = text.split('\n');
	for (let i = 0; i < lines.length; i++) {
		if (i > 0) container.createEl('br');
		const line = lines[i]!;
		if (line.startsWith('> ')) {
			const quote = container.createDiv({ cls: 'dashboard-note-quote' });
			quote.setText(line.slice(2));
		} else {
			renderTextWithLinks(container, line, app);
		}
	}
}
