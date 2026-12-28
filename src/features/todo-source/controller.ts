import { isProtectedHome } from '../../data/home-protection';
import { watchLocalDay } from '../../utils/local-day';
import { rememberViewState } from '../../ui/view-state';
import { createIconButton } from '../../ui/icon-button';
import { App, Component, MarkdownRenderer, Notice, setIcon, TFile } from 'obsidian';
import type { TodoSourceConfig, TodoSourceOptions } from '../../core/types';
import { defaultTodoSources, patchSourceTask, readSourceTasks, resolveSourcePath } from './model';
import type { SourceSnapshot, SourceTask } from './model';
import { getCommands } from '../../utils/internal-api';
import { t } from '../../core/i18n';

type SourceKind = keyof TodoSourceConfig;
interface SourceCard {
	el: HTMLElement;
	options: TodoSourceOptions;
	generation: number;
	last?: { file: TFile; path: string; content: string };
}

// 部分主题只为已选中的 [/] 绘制专用遮罩。没有该样式时保留半选和状态标记，避免误显示为已完成。
function applyProgressStyle(card: HTMLElement): void {
	const boxes = card.querySelectorAll<HTMLInputElement>('input.dashboard-task-checkbox[data-task="/"]');
	const sample = boxes[0];
	if (!sample) return;
	sample.indeterminate = false;
	sample.checked = true;
	const mask = sample.ownerDocument.defaultView?.getComputedStyle(sample).maskImage;
	const themed = Boolean(mask && mask !== 'none');
	boxes.forEach(box => {
		box.defaultChecked = themed;
		box.checked = themed;
		box.indeterminate = !themed;
		const status = box.parentElement?.querySelector<HTMLElement>('.dashboard-source-status');
		if (status) status.hidden = themed;
	});
}

/** One component per Todo section; source changes never serialize the dashboard. */
export class TodoSourceController extends Component {
	private cards = new Map<SourceKind, SourceCard>();
	private timers = new Map<SourceKind, number>();
	private readonly win = this.container.ownerDocument.defaultView ?? window;
	private disposed = false;
	private renderComponents = new Map<SourceKind, Component>();
	constructor(private app: App, private container: HTMLElement, private config: TodoSourceConfig = defaultTodoSources()) { super(); }
	/** Reuse the live controller during an atomic dashboard rebuild when its source configuration is unchanged. */
	rebind(container: HTMLElement, config: TodoSourceConfig): boolean {
		if (this.disposed || container.ownerDocument !== this.container.ownerDocument || JSON.stringify(this.config) !== JSON.stringify(config)) return false;
		this.container = container;
		for (const kind of ['monthly', 'daily'] as const) {
			const card = this.cards.get(kind);
			if (card) container.appendChild(card.el);
		}
		return true;
	}

	onload(): void {
		for (const kind of ['monthly', 'daily'] as const) {
			if (!this.config[kind].enabled) continue;
			this.cards.set(kind, { el: this.container.createDiv({ cls: 'dashboard-card dashboard-card--task dashboard-source-card' }), options: this.config[kind], generation: 0 });
		}
		const changed = (file: TFile, oldPath?: string) => {
			for (const [kind, card] of this.cards) {
				const path = this.sourcePath(card);
				if (path !== file.path && path !== oldPath) continue;
				this.win.clearTimeout(this.timers.get(kind));
				this.timers.set(kind, this.win.setTimeout(() => { void this.renderCard(kind, card, true); }, 100));
			}
		};
		const changedFile = (file: import('obsidian').TAbstractFile) => { if (file instanceof TFile) changed(file); };
		this.registerEvent(this.app.vault.on('create', changedFile));
		this.registerEvent(this.app.vault.on('modify', changedFile));
		this.registerEvent(this.app.vault.on('delete', changedFile));
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { if (file instanceof TFile) changed(file, oldPath); }));
		this.registerEvent(this.app.workspace.on('css-change', () => this.cards.forEach(card => applyProgressStyle(card.el))));
		const doc = this.container.ownerDocument;
		let foreground: number | undefined;
		const resume = () => {
			if (doc.hidden || foreground !== undefined) return;
			foreground = this.win.setTimeout(() => { foreground = undefined; void this.refresh(true); }, 60);
		};
		this.registerDomEvent(doc, 'visibilitychange', resume);
		this.registerDomEvent(doc.defaultView ?? window, 'focus', resume);
		this.register(watchLocalDay(doc, resume));
		this.register(() => this.win.clearTimeout(foreground));
		void this.refresh();
	}

	onunload(): void {
		this.disposed = true;
		this.timers.forEach(timer => this.win.clearTimeout(timer));
		this.timers.clear();
		this.cards.forEach(card => { card.generation++; });
		this.renderComponents.forEach(component => this.removeChild(component));
		this.renderComponents.clear();
	}
	async refresh(background = false): Promise<void> {
		if (this.disposed) return;
		await Promise.all([...this.cards].map(([kind, card]) => this.renderCard(kind, card, background)));
	}
	private openFile(file: TFile, line?: number): void {
		void this.app.workspace.getLeaf(false).openFile(file, line === undefined ? undefined : { eState: { line } });
	}
	private async renderCard(kind: SourceKind, card: SourceCard, background = false): Promise<void> {
		if (this.disposed) return;
		this.win.clearTimeout(this.timers.get(kind));
		this.timers.delete(kind);
		const generation = ++card.generation;
		const component = this.addChild(new Component());
		const el = card.el.ownerDocument.createElement('div');
		card.el.dataset.sourceKind = kind;
		if (!card.el.firstChild) card.el.setText(t('source.loading'));
		try {
			const path = this.sourcePath(card);
			const file = path && !isProtectedHome(this.app, path) && this.app.vault.getFileByPath(path);
			const source = file ? { file, path, content: await this.app.vault.read(file) } : undefined;
			if (this.disposed || generation !== card.generation) return;
			if (background && source && card.last?.file === source.file &&
				card.last.path === path && card.last.content === source.content) return;
			await this.buildCard(kind, card, generation, el, component, path, source);
			if (this.disposed || generation !== card.generation) return;
			card.last = source;
			const restore = rememberViewState(card.el);
			const previous = this.renderComponents.get(kind);
			this.renderComponents.set(kind, component);
			card.el.replaceChildren(...Array.from(el.childNodes));
			if (previous) this.removeChild(previous);
			applyProgressStyle(card.el);
			restore(card.el);
		} catch (error) {
			if (this.disposed || generation !== card.generation) return;
			console.error('Todo source read failed', error);
			if (this.renderComponents.has(kind)) new Notice(t('source.readFailed'));
			else {
				card.el.empty();
				card.el.createDiv({ cls: 'dashboard-source-empty', text: t('source.readFailed') });
				const retry = createIconButton(card.el, 'refresh-cw', t('source.refresh'), 'dashboard-source-refresh');
				retry.addEventListener('click', () => { void this.renderCard(kind, card); });
			}
		} finally {
			if (!this.disposed && this.renderComponents.get(kind) !== component) this.removeChild(component);
		}
	}
	private sourcePath(card: SourceCard): string {
		try { return resolveSourcePath(card.options.pathTemplate); } catch { return ''; }
	}
	private async buildCard(kind: SourceKind, card: SourceCard, generation: number, el: HTMLElement, component: Component,
		path: string, source: SourceCard['last']): Promise<void> {
		const header = el.createDiv({ cls: 'dashboard-card-header dashboard-source-header' });
		header.createEl('h4', { cls: 'dashboard-card-title', text: t(`source.${kind}`) });
		const refresh = createIconButton(header, 'refresh-cw', t('source.refresh'), 'dashboard-source-refresh');
		refresh.addEventListener('click', () => { void this.renderCard(kind, card); });
		const cardBody = el.createDiv({ cls: 'dashboard-card-body' });
		if (!path) { cardBody.createDiv({ text: t('source.invalidPath'), cls: 'dashboard-source-empty' }); return; }
		if (isProtectedHome(this.app, path)) {
			cardBody.createDiv({ text: t('source.home'), cls: 'dashboard-source-empty' });
			return;
		}
		if (!source) {
			cardBody.createDiv({ cls: 'dashboard-source-empty', text: t('source.missing', { name: t(`source.${kind}`) }) });
			cardBody.createEl('code', { cls: 'dashboard-source-path', text: path });
			const registry = getCommands(this.app), commandId = card.options.createCommandId;
			const available = Boolean(commandId && registry?.commands[commandId]);
			const create = cardBody.createEl('button', { text: t('source.create') }); create.disabled = !available;
			if (!available) cardBody.createDiv({ cls: 'dashboard-source-empty', text: t('source.commandUnavailable') });
			create.addEventListener('click', () => {
				try {
					if (!getCommands(this.app)?.executeCommandById(commandId)) new Notice(t('source.commandUnavailable'));
				} catch (error) { console.error('Todo source creation command failed', error); new Notice(t('source.commandUnavailable')); }
			});
			return;
		}
		const { file, content } = source;
		const sourceLink = header.createEl('a', { cls: 'internal-link dashboard-source-path', text: `[[${file.basename}]]`, href: path, attr: { 'aria-label': path } });
		refresh.before(sourceLink);
		sourceLink.addEventListener('click', event => { event.preventDefault(); this.openFile(file); });
		const body = cardBody.createDiv({ cls: 'dashboard-task-list dashboard-source-body' });
		const snapshot = readSourceTasks(content, path, card.options.heading);
		const rank = (task: SourceTask) => task.state === 'x' || task.state === 'X' ? 2 : task.state === '-' ? 1 : 0;
		const tasks = [...snapshot.tasks].sort((left, right) => rank(left) - rank(right));
		if (!tasks.length) {
			const key = !snapshot.sectionFound ? 'source.headingMissing' : 'source.noTasks';
			body.createDiv({ cls: 'dashboard-source-empty', text: t(key) }); return;
		}
		const active = tasks.filter(task => task.state !== '-');
		if (active.length) {
			const percent = Math.round(active.filter(task => task.state === 'x' || task.state === 'X').length / active.length * 100);
			const progress = cardBody.createDiv({ cls: 'dashboard-progress' });
			progress.createDiv({ cls: 'dashboard-progress-bar' }).createDiv({ cls: 'dashboard-progress-fill', attr: { style: `width: ${percent}%` } });
			progress.createSpan({ cls: 'dashboard-progress-text', text: `${percent}%` });
		}
		let heading: string | undefined;
		for (const task of tasks) {
			if (task.heading !== heading) { heading = task.heading; if (heading) body.createDiv({ cls: 'dashboard-source-heading', text: heading }); }
			await this.renderTask(body, file, snapshot, task, component, () => this.renderCard(kind, card));
			if (this.disposed || generation !== card.generation) return;
		}
	}
	private async renderTask(body: HTMLElement, file: TFile, snapshot: SourceSnapshot, task: SourceTask, component: Component, refresh: () => Promise<void>): Promise<void> {
		const row = body.createDiv({ cls: 'dashboard-task-item dashboard-source-task', attr: { 'data-state': task.state, 'data-line': String(task.line) } });
		row.style.setProperty('--source-indent', `${Math.min(task.indent * 4, 48)}px`);
		const done = task.state === 'x' || task.state === 'X';
		const checkbox = row.createEl('input', { cls: 'dashboard-task-checkbox task-list-item-checkbox', type: 'checkbox',
			attr: { 'aria-label': task.text, 'data-task': task.state } });
		checkbox.defaultChecked = done;
		checkbox.disabled = task.state === '-';
		if (task.state === '/') {
			checkbox.indeterminate = true;
		}
		checkbox.addEventListener('change', () => {
			// 写回依据来源状态，主题为 [/] 绘制图标时也应一步完成任务。
			checkbox.checked = checkbox.defaultChecked;
			checkbox.indeterminate = task.state === '/' && !checkbox.checked;
			if (this.disposed || checkbox.disabled || checkbox.hasAttribute('aria-busy')) return;
			if (isProtectedHome(this.app, file.path)) {
				new Notice(t('source.home'));
				void refresh();
				return;
			}
			checkbox.setAttribute('aria-busy', 'true');
			void this.app.vault.process(file, content => {
				if (file.path !== snapshot.path || this.app.vault.getFileByPath(snapshot.path) !== file ||
					isProtectedHome(this.app, file.path)) throw new Error('Source file changed');
				return patchSourceTask(content, snapshot, task, !done);
			}).catch((error: unknown) => { console.error('Todo source sync failed', error); new Notice(t('source.writeFailed')); }).then(async () => {
				if (!this.disposed) await refresh();
				checkbox.removeAttribute('aria-busy');
			});
		});
		const text = row.createDiv({ cls: 'dashboard-task-text dashboard-source-task-text' + (done || task.state === '-' ? ' dashboard-task-text--done' : '') });
		await MarkdownRenderer.render(this.app, task.text, text, snapshot.path, component);
		if (task.state === '/' || task.state === '-') {
			const description = t(task.state === '/' ? 'source.inProgress' : 'source.cancelled');
			checkbox.setAttribute('aria-description', description);
			const marker = row.createSpan({ cls: 'dashboard-source-status', attr: { role: 'img', 'aria-label': description } });
			setIcon(marker, task.state === '/' ? 'clock' : 'circle-slash');
		}
		const locate = createIconButton(row, 'arrow-up-right', t('source.locate'), 'dashboard-source-locate');
		locate.addEventListener('click', () => this.openFile(file, task.line));
	}
}
