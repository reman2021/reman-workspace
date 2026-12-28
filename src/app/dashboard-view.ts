import { readViewPreference, saveViewPreference } from '../data/view-preferences';
import { dayKey } from '../utils/calendar-day';
import { parseDocPaths } from '../core/project-links';
import { MarkdownIndex } from '../data/markdown-index';
import { taskEnd } from '../data/markdown/task-blocks';
import { refreshTracking } from '../features/tracking/live';
import { openLinkedFile } from '../ui/open-file';
import { watchLocalDay } from '../utils/local-day';
import { cancelInlineEdits, deferEditRefresh } from '../ui/inline-edit';
import { rotateContent, scrollBehavior } from '../ui/motion';
import { rememberViewState } from '../ui/view-state';
import { libraryPosition, refreshLibraries, type LibraryPosition } from '../features/library/section';
import { drawerKeys } from '../ui/keyboard';
import { cancelReorder } from '../ui/reorder';
import { UsageMonitor, presets } from '../features/usage';
import { TodoSourceController } from '../features/todo-source/controller';
import { TodoSourceConfigModal } from '../features/todo-source/config-modal';
import { handleAsync } from '../utils/async';
import { getCommands } from '../utils/internal-api';
import { ItemView, Notice, WorkspaceLeaf, TFile, Events } from 'obsidian';
import type DashboardPlugin from '../main';
import type { DashboardData, DashboardColumn, DashboardCard, DashboardUpdate, QuickAction, BannerData, LibraryConfig } from '../core/types';
import { SyncEngine } from '../data/sync/sync-engine';
import { renderDashboard, renderDashboardSection, renderCard, destroyChartsIn } from './dashboard-renderer';
import { renderSidebarWeekCalendar } from './sidebar-calendar';
import { CalendarModal } from '../features/calendar/modal';
import { parseCalendar } from '../features/calendar/model';
import { calendarPath } from '../features/calendar/store';
import { createIconButton } from '../ui/icon-button';
import { renderBanner, BannerEditModal, resolveVaultImage } from '../features/banner';
import { parseQuoteLibraryLine } from '../features/banner/quote-library';
import { getRecentDocs, renderRecentDocs } from '../features/recent';
import { renderQuickActions, AddActionModal, DocSearchModal } from '../features/quick-actions';
import { CardEditModal } from '../features/cards/edit-modal';
import { showConfirmDialog } from '../ui/confirm-dialog';
import { LibraryConfigModal } from '../features/library/config-modal';
import { TrackerConfigModal } from '../features/tracking/tracker-config-modal';
import { HeatmapConfigModal } from '../features/tracking/heatmap-config-modal';
import { TemplatePickerModal } from '../features/templates/modal';
import { ReminderController } from '../features/cards/reminder-controller';
import { t } from '../core/i18n';
import {
	DASHBOARD_ROOT_CLASS,
	LEGACY_DASHBOARD_ROOT_CLASS,
	DASHBOARD_VIEW_TYPE,
	SIDEBAR_PINNED_STORAGE_KEY,
	LEGACY_SIDEBAR_PINNED_STORAGE_KEY,
	BANNER_COLLAPSED_STORAGE_KEY,
	LEGACY_BANNER_COLLAPSED_STORAGE_KEY,
} from '../core/identity';

export { DASHBOARD_VIEW_TYPE, LEGACY_DASHBOARD_VIEW_TYPE } from '../core/identity';

// Repainting or opening a second view of the same home must not release a pending add.
const addingCards = new WeakMap<TFile, Map<string, Promise<boolean>>>();

export class DashboardView extends ItemView {
	private sourceControllers = new Map<string, TodoSourceController>();
	private plugin: DashboardPlugin;
	private sync: SyncEngine;
	private data: DashboardData | null = null;
	private cleanupFns: Array<() => void> = [];
	private bannerCleanupFns: Array<() => void> = [];
	private vaultEventRefs: Array<{ evt: Events; ref: unknown }> = [];
	private fileRefreshTimer?: number;
	private fileWindow: Window = window;
	private pendingFiles = new Set<string>();
	private vaultChanges = new Set<string>();
	private readonly markdownIndex = new MarkdownIndex(this.app);
	private reindex = false;
	private stopDay?: () => void;
	private bannerQuoteIndex = 0;
	private bannerImageIndex = 0;
	private static readonly BANNER_QUOTE_ROTATION_MS = 60 * 60 * 1000; // 1 hour (on the hour)
	private static readonly BANNER_IMAGE_ROTATION_MS = 30 * 60 * 1000; // 30 min (on the half)
	private static readonly BANNER_QUOTE_OFFSET_MS = 60 * 60 * 1000; // offset by 1 hour from image
	private readonly reminderController: ReminderController;
	private sidebarPinned = readViewPreference(this.app, SIDEBAR_PINNED_STORAGE_KEY,
		LEGACY_SIDEBAR_PINNED_STORAGE_KEY, 'sidebar-pinned') === 'true';
	private sidebarExpanded = false;
	private drawerTrigger?: HTMLButtonElement;
	private usage?: UsageMonitor;
	private calendar?: CalendarModal;
	private markWeek?: ReturnType<typeof renderSidebarWeekCalendar>;
	private weekRead = 0;
	private bannerCollapsed = readViewPreference(this.app, BANNER_COLLAPSED_STORAGE_KEY,
		LEGACY_BANNER_COLLAPSED_STORAGE_KEY, 'banner-collapsed') === 'true';
	private closed = false;
	private scrollFrame: number | null = null;
	private pendingScrollToLastCardOfColumn: string | null = null;
	private preserveBannerOnNextRender = false;
	private sourceControllersMountedInRender: Set<string> | null = null;
	private readonly viewType: string;

	constructor(leaf: WorkspaceLeaf, plugin: DashboardPlugin, viewType = DASHBOARD_VIEW_TYPE) {
		super(leaf);
		this.plugin = plugin;
		this.viewType = viewType;
		const backupDir = `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}/backups`;
		this.sync = new SyncEngine(this.app, this.plugin.settings, backupDir);
		this.reminderController = new ReminderController(
			this.app,
			() => this.data,
			(cardId, taskIndex, reminder) => this.sync.editTaskReminder(cardId, taskIndex, reminder),
			() => this.dashboardPath,
			() => this.getDashboardRoot(),
		);
	}

	getViewType(): string {
		return this.viewType;
	}

	get dashboardPath(): string | undefined { return this.sync.dashboardPath; }

	getDisplayText(): string {
		return this.plugin.settings.dashboardTitle.trim() || t('main.dashboard');
	}

	getIcon(): string {
		return 'home';
	}

	async onOpen(): Promise<void> {
		this.sync.updateSettings(this.plugin.settings);
		this.sync.onDataUpdate((data, update) => this.applyDataUpdate(data, update));

		await this.sync.init();
		if (this.closed) return;
		this.registerVaultListeners();
		this.stopDay = watchLocalDay(this.containerEl.ownerDocument, () => {
			this.markWeek?.();
			this.flushFileUpdates(true);
		});
		this.reminderController.start();

	}

	async onClose(): Promise<void> {
		this.closed = true;
		cancelInlineEdits(this.containerEl);
		this.calendar?.close();
		this.runCleanup();
		this.stopDay?.();
		this.unregisterVaultListeners();
		this.markdownIndex.clear();
		this.reminderController.stop();
		this.sync.destroy();
	}

	async refresh(): Promise<void> {
		if (this.closed) return;
		this.markdownIndex.clear();
		this.sync.updateSettings(this.plugin.settings);
		const data = this.sync.getData();
		if (data) {
			this.render(data);
		}
	}

	addSection(): void {
		this.containerEl.querySelector<HTMLElement>('.dashboard-add-section')?.click();
	}

	private applyDataUpdate(data: DashboardData, update: DashboardUpdate): void {
		const root = this.getDashboardRoot();
		if (root && !this.sync.blockedReason && !root.hasAttribute('data-blocked')) {
			if (update.scope === 'full' && update.reason === 'external' && this.data) {
				const { columns: before, banner: oldBanner, ...previous } = this.data;
				const { columns, banner, ...next } = data;
				if (columns.length === before.length
					&& new Set(columns.map(col => col.name)).size === columns.length
					&& columns.every((col, index) => col.name === before[index]?.name)) {
					const changed = columns.filter((col, index) => JSON.stringify(col) !== JSON.stringify(before[index]));
					this.renderUpdatedColumns(data, changed.map(col => col.name));
					if (JSON.stringify(oldBanner) !== JSON.stringify(banner)) this.renderUpdatedBanner(data);
					if (JSON.stringify(previous) !== JSON.stringify(next)) this.renderUpdatedQuickActions(data);
					return;
				}
			}
			if (update.scope === 'columns') {
				this.renderUpdatedColumns(data, update.columnNames);
				return;
			}
			if (update.scope === 'quick-actions') {
				this.renderUpdatedQuickActions(data);
				return;
			}
			if (update.scope === 'banner') {
				this.renderUpdatedBanner(data);
				return;
			}
		}
		this.render(data, true);
	}

	private getDashboardRoot(): HTMLElement | null {
		const host = this.containerEl.children[1] as HTMLElement | undefined;
		if (!host) return null;
		if (host.hasClass(DASHBOARD_ROOT_CLASS) || host.hasClass(LEGACY_DASHBOARD_ROOT_CLASS)) return host;
		return host.querySelector<HTMLElement>(`:scope > .${DASHBOARD_ROOT_CLASS}, :scope > .${LEGACY_DASHBOARD_ROOT_CLASS}`);
	}

	private render(data: DashboardData, stale = false): void {
		const host = this.containerEl.children[1] as HTMLElement;
		const previousRoot = this.getDashboardRoot();
		if (previousRoot && deferEditRefresh(previousRoot, () => {
			const latest = this.sync.getData();
			if (!this.closed && latest) this.render(latest, stale);
		}, stale)) {
			if (stale) this.preserveBannerOnNextRender = false;
			return;
		}
		const issue = this.sync.blockedReason;
		if (issue) {
			this.markdownIndex.clear();
			this.runCleanup();
			this.data = null;
			this.reminderController.reconcile({ ...data, columns: [] });
			const warning = host.ownerDocument.createElement('div');
			warning.addClass(DASHBOARD_ROOT_CLASS, LEGACY_DASHBOARD_ROOT_CLASS);
			warning.dataset.blocked = '';
			warning.createEl('p', { text: t(issue), attr: { role: 'alert' } });
			const retry = createIconButton(warning, 'refresh-cw', t('sync.retry'));
			retry.onclick = () => {
				retry.disabled = true;
				void this.sync.retry().finally(() => { retry.disabled = false; });
			};
			host.replaceChildren(warning);
			return;
		}
		const shouldPreserveBanner = this.preserveBannerOnNextRender;
		this.preserveBannerOnNextRender = false;
		const preservedBanner = shouldPreserveBanner
			? previousRoot?.querySelector<HTMLElement>('.dashboard-banner') ?? null
			: null;

		const savedKanbanScroll = previousRoot?.querySelector<HTMLElement>('.dashboard-kanban')?.scrollTop ?? 0;
		const savedSidebarScroll = previousRoot?.querySelector<HTMLElement>('.dashboard-sidebar-scroll')?.scrollTop ?? 0;
		const restore = previousRoot && rememberViewState(previousRoot);
		const positions = new Map<string, LibraryPosition>();
		previousRoot?.querySelectorAll<HTMLElement>('.dashboard-section-row[data-column]').forEach(section => {
			if (section.querySelector('.dashboard-library-content')) positions.set(section.dataset.column!, libraryPosition(section));
		});
		const rootScroll = previousRoot?.scrollTop ?? 0;
		const drawer = previousRoot?.querySelector<HTMLElement>('.dashboard-mobile-drawer-content');
		const drawerType = drawer?.querySelector('.dashboard-recent') ? 'recent' : 'quickActions';

		this.runCleanup(Boolean(preservedBanner), true);
		this.data = data;
		this.reminderController.reconcile(data);
		this.sourceControllersMountedInRender = new Set();

		const root = host.ownerDocument.createElement('div');
		root.addClass(DASHBOARD_ROOT_CLASS, LEGACY_DASHBOARD_ROOT_CLASS);
		root.dataset.theme = 'default';

		if (preservedBanner) {
			root.appendChild(preservedBanner);
		} else {
			const bannerEl = renderBanner(root, data.banner, () => this.openBannerEditModal(data), this.app);
			this.renderMobileActions(bannerEl);
			this.setupBannerBehavior(bannerEl);
			void this.applyQuoteLibrary(data.banner, bannerEl);
			this.setupBannerRotation(root, data.banner);
		}

		const mainLayout = root.createDiv({ cls: 'dashboard-main' });
		const sidebar = mainLayout.createDiv({ cls: 'dashboard-sidebar' });
		if (this.sidebarPinned) sidebar.addClass('dashboard-sidebar--pinned');
		else if (this.sidebarExpanded) sidebar.addClass('dashboard-sidebar--expanded');
		else sidebar.addClass('dashboard-sidebar--collapsed');
		this.renderSidebar(sidebar, root);
		this.setupSidebarBehavior(sidebar, root);

		const kanban = mainLayout.createDiv({ cls: 'dashboard-kanban-wrapper' });
		renderDashboard(kanban, data, this.createCallbacks(), this.app, this.plugin.settings, positions, this.markdownIndex);
		for (const [name, controller] of this.sourceControllers) {
			if (this.sourceControllersMountedInRender.has(name)) continue;
			controller.unload();
			this.sourceControllers.delete(name);
		}
		this.sourceControllersMountedInRender = null;
		kanban.addEventListener('dashboard-library-config', ((event: CustomEvent) => {
			this.openLibraryConfigModal((event.detail as { columnName: string }).columnName);
		}) as EventListener);

		host.removeClass(DASHBOARD_ROOT_CLASS, LEGACY_DASHBOARD_ROOT_CLASS);
		host.removeAttribute('data-theme');
		host.replaceChildren(root);
		this.observePane(root);
		this.setupCardScrollbars(root);

		root.querySelector<HTMLElement>('.dashboard-kanban')?.scrollTo({ top: savedKanbanScroll });
		root.querySelector<HTMLElement>('.dashboard-sidebar-scroll')?.scrollTo({ top: savedSidebarScroll });
		root.scrollTop = rootScroll;
		if (drawer && root.hasClass('is-compact')) {
			const trigger = root.querySelectorAll<HTMLButtonElement>('.dashboard-mobile-action-btn')[drawerType === 'recent' ? 1 : 0];
			if (trigger) this.openMobileDrawer(drawerType, trigger, false);
		}
		restore?.(root);
		this.applyPendingScroll(root);
	}

	// 分区配置、顺序及归档列表都没变时，保留其他卡片和它们正在使用的控件。
	private patchCards(section: HTMLElement, previous: DashboardColumn, column: DashboardColumn, data: DashboardData, force?: HTMLElement): boolean {
		const type = section.dataset.sectionType;
		if (!type || type === 'library' || type === 'heatmap') return false;
		const structure = (col: DashboardColumn) => JSON.stringify({
			...col, cards: col.cards.map(card => card.archived || card.type === 'weather' ? card : card.id),
		});
		if (structure(previous) !== structure(column)) return false;
		const cards = column.cards.filter(card => !card.archived && card.type !== 'weather');
		const nodes = section.querySelectorAll<HTMLElement>('.dashboard-section-cards > .dashboard-card[data-card-id]');
		if (nodes.length !== cards.length || cards.some((card, i) => nodes[i]?.dataset.cardId !== card.id)) return false;
		const old = new Map(previous.cards.map(card => [card.id, card]));
		const restore = rememberViewState(section);
		for (const [index, card] of cards.entries()) {
			const before = old.get(card.id);
			const node = nodes[index]!;
			if (node !== force && (card === before || JSON.stringify(card) === JSON.stringify(before))) continue;
			if (this.deferColumnRefresh(node, column.name)) continue;
			const replacement = renderCard(card, column.name, type, this.createCallbacks(), this.app, data,
				this.plugin.settings, type === 'memo' && cards.length > 1, node.ownerDocument);
			cancelReorder(node);
			destroyChartsIn(node);
			node.replaceWith(replacement);
		}
		restore(section);
		return true;
	}

	private deferColumnRefresh(scope: HTMLElement, columnName: string): boolean {
		return deferEditRefresh(scope, () => {
			const latest = this.sync.getData();
			if (this.closed || !latest) return;
			if (this.sync.blockedReason) this.render(latest);
			else this.renderUpdatedColumns(latest, [columnName], scope);
		}, true);
	}

	private renderUpdatedColumns(data: DashboardData, columnNames: string[], force?: HTMLElement): void {
		const root = this.getDashboardRoot();
		if (!root) { this.render(data); return; }
		const previous = this.data;
		this.data = data;
		this.reminderController.reconcile(data);
		for (const columnName of [...new Set(columnNames)]) {
			const column = data.columns.find(item => item.name === columnName);
			const current = Array.from(root.querySelectorAll<HTMLElement>('.dashboard-section-row'))
				.find(section => section.dataset.column === columnName);
			if (!column || !current) { this.render(data); return; }
			const parent = current.parentElement;
			if (!parent) continue;
			const before = previous?.columns.find(item => item.name === columnName);
			if (force !== current && before && this.patchCards(current, before, column, data, force)) continue;
			if (this.deferColumnRefresh(current, columnName)) continue;
			const restore = rememberViewState(current);
			const position = column.sectionType === 'library' ? libraryPosition(current) : undefined;
			if (current.dataset.sectionType === 'todo' && column.sectionType !== 'todo') {
				this.sourceControllers.get(columnName)?.unload();
				this.sourceControllers.delete(columnName);
			}
			destroyChartsIn(current);
			if (current.parentElement !== parent) continue;
			const replacement = renderDashboardSection(column, this.createCallbacks(), this.app, data, this.plugin.settings, position, root.ownerDocument, this.markdownIndex);
			if (current.parentElement !== parent) continue;
			cancelReorder(current);
			parent.replaceChild(replacement, current);
			restore(replacement);
		}
		this.applyPendingScroll(root);
	}

	private renderUpdatedQuickActions(data: DashboardData): void {
		const root = this.getDashboardRoot();
		const sidebar = root?.querySelector<HTMLElement>('.dashboard-sidebar');
		const current = sidebar?.querySelector<HTMLElement>('.dashboard-quick-actions');
		if (!root || !sidebar || !current) { this.render(data); return; }
		this.data = data;
		const restore = rememberViewState(current);
		const staging = root.ownerDocument.createElement('div');
		this.renderSidebarQuickActions(staging, sidebar);
		const replacement = staging.firstElementChild;
		if (!(replacement instanceof root.ownerDocument.defaultView!.HTMLElement)) { this.render(data); return; }
		cancelReorder(current);
		current.replaceWith(replacement);
		restore(replacement);
		const mobile = root.querySelector<HTMLElement>('.dashboard-mobile-drawer-content .dashboard-quick-actions');
		if (mobile && this.drawerTrigger) {
			const restoreDrawer = rememberViewState(mobile.parentElement!);
			const scroll = mobile.parentElement!.scrollTop;
			this.openMobileDrawer('quickActions', this.drawerTrigger, false);
			const content = root.querySelector<HTMLElement>('.dashboard-mobile-drawer-content')!;
			content.scrollTop = scroll;
			restoreDrawer(content);
		}
	}

	private renderUpdatedBanner(data: DashboardData): void {
		const root = this.getDashboardRoot();
		const current = root?.querySelector<HTMLElement>('.dashboard-banner');
		if (!root || !current) { this.render(data); return; }
		this.data = data;
		for (const fn of this.bannerCleanupFns) fn();
		this.bannerCleanupFns = [];
		const restore = rememberViewState(current);
		const staging = root.ownerDocument.createElement('div');
		const replacement = renderBanner(staging, data.banner, () => this.openBannerEditModal(data), this.app);
		this.renderMobileActions(replacement);
		if (this.drawerTrigger) {
			const index = Array.from(current.querySelectorAll('.dashboard-mobile-action-btn')).indexOf(this.drawerTrigger);
			const next = replacement.querySelectorAll<HTMLButtonElement>('.dashboard-mobile-action-btn')[index];
			if (next) {
				this.drawerTrigger = next;
				next.setAttribute('aria-expanded', 'true');
				replacement.inert = true;
			} else this.closeMobileDrawer(false);
		}
		replacement.toggleClass('dashboard-banner--collapsed', this.bannerCollapsed && !root.hasClass('is-compact'));
		current.replaceWith(replacement);
		this.setupBannerBehavior(replacement);
		void this.applyQuoteLibrary(data.banner, replacement);
		this.setupBannerRotation(root, data.banner);
		restore(replacement);
	}

	private applyPendingScroll(root: HTMLElement): void {
		if (this.pendingScrollToLastCardOfColumn) {
			const columnName = this.pendingScrollToLastCardOfColumn;
			const section = Array.from(root.querySelectorAll<HTMLElement>('.dashboard-section-row'))
				.find(item => item.dataset.column === columnName);
			const cards = section?.querySelectorAll<HTMLElement>('.dashboard-card');
			const lastCard = cards?.[cards.length - 1];
			if (this.scrollFrame !== null) this.containerEl.ownerDocument.defaultView?.cancelAnimationFrame(this.scrollFrame);
			this.scrollFrame = lastCard ? (lastCard.ownerDocument.defaultView ?? window).requestAnimationFrame(() => {
				this.scrollFrame = null;
				if (lastCard.isConnected) lastCard.scrollIntoView({ behavior: scrollBehavior(lastCard), block: 'center', inline: 'center' });
			}) : null;
			this.pendingScrollToLastCardOfColumn = null;
		}
	}

	private openCalendar(date: Date): void {
		if (this.calendar) return;
		this.closeMobileDrawer();
		this.calendar = new CalendarModal(this.app, () => this.plugin.settings, date, () => {
			this.calendar = undefined;
		});
		this.calendar.open(this.getDashboardRoot());
	}

	private renderMobileActions(bannerEl: HTMLElement): void {
		const actions = bannerEl.createDiv({ cls: 'dashboard-mobile-actions' });

		const linksBtn = createIconButton(actions, 'zap', t('mobile.quickActions'), 'dashboard-mobile-action-btn');
		linksBtn.setAttribute('aria-haspopup', 'dialog');
		linksBtn.setAttribute('aria-expanded', 'false');
		linksBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this.openMobileDrawer('quickActions', linksBtn);
		});

		const recentBtn = createIconButton(actions, 'clock', t('mobile.recent'), 'dashboard-mobile-action-btn');
		recentBtn.setAttribute('aria-haspopup', 'dialog');
		recentBtn.setAttribute('aria-expanded', 'false');
		recentBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this.openMobileDrawer('recent', recentBtn);
		});

		const calendar = createIconButton(actions, 'calendar-days', t('calendar.open'), 'dashboard-mobile-action-btn');
		calendar.addEventListener('click', event => {
			event.stopPropagation();
			this.openCalendar(new Date());
		});
	}

	private observePane(root: HTMLElement): void {
		const update = () => {
			const compact = root.clientWidth <= 640;
			root.toggleClass('is-compact', compact);
			root.querySelector('.dashboard-banner')?.toggleClass('dashboard-banner--collapsed', this.bannerCollapsed && !compact);
			if (!compact && this.drawerTrigger) {
				this.closeMobileDrawer(false);
				root.querySelector<HTMLElement>('.dashboard-sidebar--collapsed .dashboard-sidebar-slim-indicator, .dashboard-sidebar:not(.dashboard-sidebar--collapsed) .dashboard-qa-add-btn')?.focus();
			}
		};
		update();
		const win = root.ownerDocument.defaultView ?? window;
		const observer = new win.ResizeObserver(update);
		observer.observe(root);
		this.cleanupFns.push(() => observer.disconnect());
	}

	private setupCardScrollbars(root: HTMLElement): void {
		const win = root.ownerDocument.defaultView ?? window;
		// Chromium 的标准滚动条不支持单独设置滑块悬停色。只在指针进入滚动条区域时切换颜色。
		let current: HTMLElement | null = null;
		const clear = () => {
			current?.classList.remove('is-scrollbar-hovered');
			current = null;
		};
		const move = (event: PointerEvent) => {
			const el = event.target;
			if (event.pointerType !== 'mouse' || !(el instanceof win.HTMLElement) ||
				!el.matches('.dashboard-section-cards, .dashboard-task-list, .dashboard-memo-view, .dashboard-memo-textarea')) return;
			const rect = el.getBoundingClientRect();
			const x = event.clientX - rect.left - el.clientLeft;
			const y = event.clientY - rect.top - el.clientTop;
			const over = (el.scrollHeight > el.clientHeight && (x < 0 || x >= el.clientWidth)) ||
				(el.scrollWidth > el.clientWidth && y >= el.clientHeight);
			if (!over) return clear();
			if (current === el) return;
			clear();
			current = el;
			el.classList.add('is-scrollbar-hovered');
		};
		root.addEventListener('pointermove', move, { passive: true });
		root.addEventListener('pointerout', clear);
		this.cleanupFns.push(() => {
			root.removeEventListener('pointermove', move);
			root.removeEventListener('pointerout', clear);
			clear();
		});
	}

	private setupBannerBehavior(bannerEl: HTMLElement): void {
		const pinBtn = createIconButton(bannerEl, 'bookmark', t(this.bannerCollapsed ? 'ui.expandBanner' : 'ui.collapseBanner'), 'dashboard-banner-pin-btn');

		pinBtn.setAttribute('aria-expanded', String(!this.bannerCollapsed));
		pinBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (bannerEl.closest('.reman-workspace-root.is-compact')) return;
			this.bannerCollapsed = !this.bannerCollapsed;
			pinBtn.setAttribute('aria-expanded', String(!this.bannerCollapsed));
			pinBtn.setAttribute('aria-label', t(this.bannerCollapsed ? 'ui.expandBanner' : 'ui.collapseBanner'));
			bannerEl.toggleClass('dashboard-banner--collapsed', this.bannerCollapsed);
			saveViewPreference(this.app, BANNER_COLLAPSED_STORAGE_KEY, String(this.bannerCollapsed));
		});
	}

	private setupBannerRotation(container: HTMLElement, banner: BannerData): void {
		// Quote rotation
		const quotes = banner.quoteLibraryPath?.trim() ? undefined : banner.quotes;
		if (quotes && quotes.length > 1) {
			// Offset by 1 hour so quote and image swaps don't overlap
			const quoteIndex = Math.floor((Date.now() + DashboardView.BANNER_QUOTE_OFFSET_MS) / DashboardView.BANNER_QUOTE_ROTATION_MS) % quotes.length;
			this.bannerQuoteIndex = quoteIndex;

			const quoteEl = container.querySelector('.dashboard-banner-quote') as HTMLElement;
			const authorEl = container.querySelector('.dashboard-banner-author') as HTMLElement;
			if (quoteEl && authorEl) {
				const initial = quotes[quoteIndex]!;
				quoteEl.textContent = initial.quote;
				authorEl.textContent = initial.author;

				this.bannerCleanupFns.push(rotateContent(quoteEl, DashboardView.BANNER_QUOTE_ROTATION_MS, 400, () => {
					quoteEl.addClass('dashboard-banner-quote--fading');
					authorEl.addClass('dashboard-banner-author--fading');
				}, () => {
					this.bannerQuoteIndex = (this.bannerQuoteIndex + 1) % quotes.length;
					const next = quotes[this.bannerQuoteIndex]!;
					quoteEl.textContent = next.quote;
					authorEl.textContent = next.author;
					quoteEl.removeClass('dashboard-banner-quote--fading');
					authorEl.removeClass('dashboard-banner-author--fading');
				}));
			}
		}

		// Image rotation
		const images = banner.images;
		if (images && images.length > 1) {
			const imgIndex = Math.floor(Date.now() / DashboardView.BANNER_IMAGE_ROTATION_MS) % images.length;
			this.bannerImageIndex = imgIndex;

			const bannerEl = container.querySelector('.dashboard-banner') as HTMLElement;
			if (bannerEl) {
				const resolved = resolveVaultImage(this.app, images[imgIndex]!);
				if (resolved) {
					bannerEl.setCssProps({ 'background-image': `url("${resolved}")` });
				}

				this.bannerCleanupFns.push(rotateContent(bannerEl, DashboardView.BANNER_IMAGE_ROTATION_MS, 600, () => {
					bannerEl.addClass('dashboard-banner--fading');
				}, () => {
					this.bannerImageIndex = (this.bannerImageIndex + 1) % images.length;
					const next = resolveVaultImage(this.app, images[this.bannerImageIndex]!);
					if (next) bannerEl.setCssProps({ 'background-image': `url("${next}")` });
					bannerEl.removeClass('dashboard-banner--fading');
				}));
			}
		}
	}

	private async applyQuoteLibrary(banner: BannerData, bannerEl: HTMLElement): Promise<void> {
		const path = banner.quoteLibraryPath?.trim();
		if (!path) return;
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		try {
			const raw = await this.app.vault.read(file);
			const quotes = raw.split(/\r?\n/).map(parseQuoteLibraryLine).filter(item => item.quote);
			if (quotes.length === 0) return;
			const quoteEl = bannerEl.querySelector('.dashboard-banner-quote');
			const authorEl = bannerEl.querySelector('.dashboard-banner-author');
			if (!quoteEl || !authorEl) return;
			if (this.closed || !bannerEl.isConnected) return;
			const rotate = () => {
				const index = Math.floor(Date.now() / DashboardView.BANNER_QUOTE_ROTATION_MS) % quotes.length;
				const next = quotes[index];
				if (next) { quoteEl.textContent = next.quote; authorEl.textContent = next.author; }
			};
			rotate();
			const win = bannerEl.ownerDocument.defaultView ?? window;
			const timer = win.setInterval(rotate, DashboardView.BANNER_QUOTE_ROTATION_MS);
			this.bannerCleanupFns.push(() => win.clearInterval(timer));
		} catch {
			// Keep the manually configured quote as the fallback.
		}
	}

	private openMobileDrawer(type: 'quickActions' | 'recent', trigger: HTMLButtonElement, focus = true): void {
		this.closeMobileDrawer(false);

		const root = this.getDashboardRoot();
		if (!root) return;

		const firstSection = root.querySelector('.dashboard-section-row') as HTMLElement;
		const drawerTop = firstSection ? firstSection.getBoundingClientRect().top - root.getBoundingClientRect().top : 0;

		this.drawerTrigger = trigger;
		trigger.setAttribute('aria-expanded', 'true');
		root.addClass('db-drawer-open');
		root.querySelectorAll<HTMLElement>(':scope > .dashboard-banner, :scope > .dashboard-main').forEach(el => { el.inert = true; });
		const drawer = root.createDiv({ cls: 'dashboard-mobile-drawer' });
		drawer.setCssProps({ top: Math.max(0, drawerTop + root.scrollTop) + 'px', bottom: -root.scrollTop + 'px' });

		const content = drawer.createDiv({ cls: 'dashboard-mobile-drawer-content', attr: { role: 'dialog', 'aria-modal': 'true' } });
		const header = content.createDiv({ cls: 'dashboard-drawer-header' });
		const title = header.createEl('h4', { text: t('mobile.' + type), cls: 'dashboard-mobile-drawer-title' });
		title.id = 'db-drawer-' + crypto.randomUUID();
		content.setAttribute('aria-labelledby', title.id);
		const close = createIconButton(header, 'x', t('access.close'), 'dashboard-drawer-close');
		close.addEventListener('click', () => this.closeMobileDrawer());
		drawerKeys(content, () => this.closeMobileDrawer());

		if (type === 'quickActions') {
			if (this.data) {
				renderQuickActions(
					content,
					this.data.quickActions,
					(action) => { this.closeMobileDrawer(); void this.executeAction(action); },
					this.confirmQuickActionRemoval,
					() => this.openAddActionModal(),
					undefined,
					undefined,
					this.data.quickActionOrder,
					handleAsync((order: string[]) => this.sync.reorderQuickActions(order)),
					this.data.hiddenPresets,
					{ app: this.app, onOpen: path => { void this.navigateToPath(path); } },
				);
				const add = content.querySelector('.dashboard-qa-add-btn');
				if (add) header.insertBefore(add, close);
			}
			this.usage?.mount(content);
		} else {
			const docs = getRecentDocs(this.markdownIndex, this.plugin.settings.recentDocCount);
			renderRecentDocs(content, docs, handleAsync((path: string) => { this.closeMobileDrawer(); return this.navigateToPath(path); }));
		}

		const backdrop = drawer.createDiv({ cls: 'dashboard-mobile-drawer-backdrop' });
		backdrop.addEventListener('click', () => this.closeMobileDrawer());

		if (focus) close.focus({ preventScroll: true });
	}

	private closeMobileDrawer(restore = true): void {
		const trigger = this.drawerTrigger;
		if (!trigger) return;
		this.drawerTrigger = undefined;
		trigger.setAttribute('aria-expanded', 'false');
		const root = this.getDashboardRoot();
		if (!root) return;
		const existing = root.querySelector<HTMLElement>('.dashboard-mobile-drawer');
		if (existing) {
			cancelReorder(existing);
			existing.remove();
		}
		root.removeClass('db-drawer-open');
		root.querySelectorAll<HTMLElement>(':scope > .dashboard-banner, :scope > .dashboard-main').forEach(el => { el.inert = false; });
		if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
	}

	refreshUsage(root = this.getDashboardRoot()): void {
		if (!root) return;
		this.usage?.stop();
		this.usage = undefined;
		root.querySelectorAll('.dashboard-usage').forEach(el => el.remove());
		const items = this.plugin.settings.usageItems;
		if (!items?.length) return;
		const directory = `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}`;
		this.usage = new UsageMonitor(root, this.app.vault.adapter, directory,
			items.map(item => presets.some(key => key === item.key) ? { ...item, name: t('usage.' + item.key) } : item),
			() => this.plugin.manageUsage(root), this.plugin.usageCollector);
		root.querySelectorAll<HTMLElement>('.dashboard-sidebar-scroll > .dashboard-quick-actions, .dashboard-mobile-drawer-content > .dashboard-quick-actions').forEach(anchor => {
			const staging = root.ownerDocument.createElement('div');
			this.usage?.mount(staging);
			anchor.after(...Array.from(staging.children));
		});
	}

	async refreshWeekMarkers(changed?: string, previous?: string): Promise<void> {
		if (!this.markWeek) return;
		let path: string;
		try { path = calendarPath(this.plugin.settings); }
		catch {
			this.weekRead++;
			this.markWeek(new Set());
			return;
		}
		if (changed && ![changed, previous].some(p => p && (p === path || path.startsWith(p + '/')))) return;
		const version = ++this.weekRead;
		const file = this.app.vault.getFileByPath(path);
		if (!file) {
			this.markWeek(new Set());
			return;
		}
		try {
			const text = await this.app.vault.read(file);
			if (version !== this.weekRead) return;
			this.markWeek(new Set(parseCalendar(text).entries.map(item => item.date)));
		} catch {
			if (version === this.weekRead) this.markWeek(new Set());
		}
	}

	private renderSidebar(sidebar: HTMLElement, root: HTMLElement): void {
		if (!this.data) return;

		const scroll = sidebar.createDiv({ cls: 'dashboard-sidebar-scroll' });
		this.markWeek = renderSidebarWeekCalendar(scroll, date => this.openCalendar(date));
		void this.refreshWeekMarkers();
		this.cleanupFns.push(() => { this.weekRead++; this.markWeek = undefined; });
		this.renderSidebarQuickActions(scroll, sidebar);
		this.refreshUsage(root);
		this.cleanupFns.push(() => { this.usage?.stop(); this.usage = undefined; });

		const docs = getRecentDocs(this.markdownIndex, this.plugin.settings.recentDocCount);
		renderRecentDocs(
			scroll,
			docs,
			handleAsync((path: string) => this.navigateToPath(path)),
		);
	}

	private readonly confirmQuickActionRemoval = (key: string, action: QuickAction, index: number): void => {
		const preset = key.startsWith('p:');
		const items = this.sync.getData()?.quickActions ?? [];
		if (!preset && (index < 0 || JSON.stringify(items[index]) !== JSON.stringify(action))) {
			new Notice(t('sync.conflict'));
			return;
		}
		const duplicate = !preset && items.filter(item => item.target === action.target).length > 1;
		const commit = this.guardEdit<void>(
			data => preset ? data.hiddenPresets : data.quickActions,
			() => duplicate ? this.sync.removeQuickAction(index) : this.sync.removeQuickActionByKey(key),
		);
		const title = t(preset ? 'actions.hidePreset' : 'actions.removeShortcut');
		void showConfirmDialog(this.app, {
			source: this.getDashboardRoot(),
			title, confirmText: t(preset ? 'actions.hide' : 'actions.remove'), danger: false, commit,
			message: t(preset ? 'actions.hideNamed' : 'actions.removeNamed', { name: action.name }),
		});
	};

	private renderSidebarQuickActions(container: HTMLElement, sidebar: HTMLElement): void {
		if (!this.data) return;
		renderQuickActions(
			container,
			this.data.quickActions,
			handleAsync((action: QuickAction) => this.executeAction(action)),
			this.confirmQuickActionRemoval,
			() => this.openAddActionModal(),
			this.sidebarPinned,
			() => {
				this.sidebarPinned = !this.sidebarPinned;
				saveViewPreference(this.app, SIDEBAR_PINNED_STORAGE_KEY, String(this.sidebarPinned));
				if (this.sidebarPinned) {
					sidebar.addClass('dashboard-sidebar--pinned');
					sidebar.removeClass('dashboard-sidebar--expanded');
					sidebar.removeClass('dashboard-sidebar--collapsed');
					this.sidebarExpanded = false;
				} else {
					sidebar.removeClass('dashboard-sidebar--pinned');
					sidebar.removeClass('dashboard-sidebar--collapsed');
					sidebar.addClass('dashboard-sidebar--expanded');
					this.sidebarExpanded = true;
				}
			},
			this.data.quickActionOrder,
			handleAsync((order: string[]) => this.sync.reorderQuickActions(order)),
			this.data.hiddenPresets,
			{ app: this.app, onOpen: path => { void this.navigateToPath(path); } },
		);
	}

	private setupSidebarBehavior(sidebar: HTMLElement, root: HTMLElement): void {
		const expand = createIconButton(sidebar, 'chevron-right', t('access.expandSidebar'), 'dashboard-sidebar-slim-indicator');
		const show = () => {
			if (this.sidebarPinned || this.sidebarExpanded) return;
			sidebar.removeClass('dashboard-sidebar--collapsed');
			sidebar.addClass('dashboard-sidebar--expanded');
			this.sidebarExpanded = true;
			sidebar.querySelector<HTMLElement>('.dashboard-qa-pin-btn')?.focus({ preventScroll: true });
		};
		expand.addEventListener('click', show);
		sidebar.addEventListener('mousedown', event => {
			if (event.target === sidebar && sidebar.hasClass('dashboard-sidebar--collapsed')) {
				event.preventDefault();
				show();
			}
		});
		const collapse = () => {
			sidebar.removeClass('dashboard-sidebar--expanded');
			sidebar.addClass('dashboard-sidebar--collapsed');
			this.sidebarExpanded = false;
		};
		sidebar.addEventListener('keydown', event => {
			if (this.sidebarPinned || !this.sidebarExpanded || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
			event.preventDefault();
			event.stopPropagation();
			collapse();
			expand.focus({ preventScroll: true });
		});

		// Click outside to collapse
		const outsideHandler = (e: MouseEvent) => {
			if (this.sidebarPinned) return;
			if (!this.sidebarExpanded) return;
			if (sidebar.contains(e.target as Node)) return;
			collapse();
		};
		root.addEventListener('click', outsideHandler);
		this.cleanupFns.push(() => root.removeEventListener('click', outsideHandler));
	}

	private saveInline(home: TFile | null, original: DashboardCard | DashboardColumn, save: () => Promise<boolean>): Promise<boolean> {
		const columns = this.sync.getData()?.columns ?? [];
		const current = 'id' in original
			? columns.flatMap(column => column.cards).find(card => card.id === original.id)
			: columns.find(column => column.name === original.name);
		// 分区标题不会随局部卡片刷新重建，比较时排除与重命名无关的卡片内容。
		const signature = (item?: DashboardCard | DashboardColumn) =>
			JSON.stringify(item && ('cards' in item ? { ...item, cards: undefined }
				: { ...item, tasks: item.tasks.map(task => [task.checked, task.text, task.reminder]) }));
		if (home === this.sync.homeFile && !this.sync.blockedReason && signature(current) === signature(original)) return save();
		new Notice(t('sync.editConflict'));
		return Promise.resolve(false);
	}

	private addDefaultCard(home: TFile | null, column: string): Promise<boolean> {
		if (!home || home !== this.sync.homeFile || this.closed) return Promise.resolve(false);
		const pending = addingCards.get(home) ?? new Map<string, Promise<boolean>>();
		const previous = pending.get(column);
		if (previous) return previous;
		addingCards.set(home, pending);
		this.pendingScrollToLastCardOfColumn = column;
		const save = async () => {
			let saved = false;
			try {
				saved = await this.sync.addCard(column);
				return saved;
			} finally {
				pending.delete(column);
				if (!pending.size) addingCards.delete(home);
				if (!saved && this.pendingScrollToLastCardOfColumn === column) this.pendingScrollToLastCardOfColumn = null;
			}
		};
		const task = save();
		pending.set(column, task);
		return task;
	}

	private createCallbacks() {
		const home = this.sync.homeFile;
		const findCard = (id: string) => this.data?.columns.flatMap(col => col.cards).find(card => card.id === id);
		return {
			onTodoSourcesConfigure: (columnName: string) => {
				const config = this.data?.columns.find(column => column.name === columnName)?.todoSources;
				new TodoSourceConfigModal(this.app, config, this.guardEdit(
					data => data.columns.filter(item => item.name === columnName).map(item => item.todoSources),
					value => this.sync.updateTodoSources(columnName, value),
				)).open(this.getDashboardRoot());
			},
			onTodoSourcesMount: (container: HTMLElement, column: import('../core/types').DashboardColumn) => {
				this.sourceControllersMountedInRender?.add(column.name);
				const existing = this.sourceControllers.get(column.name);
				if (!column.todoSources?.monthly.enabled && !column.todoSources?.daily.enabled) {
					existing?.unload(); this.sourceControllers.delete(column.name); return;
				}
				if (existing?.rebind(container, column.todoSources)) return;
				existing?.unload(); this.sourceControllers.delete(column.name);
				const controller = new TodoSourceController(this.app, container, column.todoSources);
				this.sourceControllers.set(column.name, controller); controller.load();
			},
			onCardEdit: (card: DashboardCard) => this.openCardEditModal(card),
			onCardDelete: async (cardId: string) => {
				const commit = this.guardEdit<void>(
					data => data.columns.flatMap(column => column.cards).find(card => card.id === cardId),
					() => this.sync.deleteCard(cardId),
				);
				const confirmed = await showConfirmDialog(this.app, {
					source: this.getDashboardRoot(),
					title: t('common.confirmDelete'),
					commit, message: t('actions.deleteCard', { name: findCard(cardId)?.title || cardId }),
				});
				if (confirmed) new Notice(t('card.deleted'));
			},
			onCardArchive: async (cardId: string) => {
				const commit = this.guardEdit<void>(
					data => data.columns.flatMap(column => column.cards).find(card => card.id === cardId),
					() => this.sync.archiveCard(cardId),
				);
				const confirmed = await showConfirmDialog(this.app, {
					source: this.getDashboardRoot(),
					title: t('renderer.archiveCard'),
					commit, message: t('actions.archive', { name: findCard(cardId)?.title || cardId }),
					danger: false,
					confirmText: t('renderer.archiveCard'),
				});
				if (confirmed) new Notice(t('renderer.cardArchived'));
			},
			onCardRestore: async (cardId: string) => {
				if (await this.sync.restoreCard(cardId)) new Notice(t('renderer.cardRestored'));
			},
			onCheckboxToggle: (cardId: string, idx: number, checked: boolean) => this.runTaskMutation(() => this.sync.toggleTask(cardId, idx, checked)),
			onTaskAdd: (cardId: string, text: string) => this.runTaskMutation(() => this.sync.addTask(cardId, text)),
			onTaskDelete: async (cardId: string, idx: number) => {
				const tasks = findCard(cardId)?.tasks ?? [];
				const layout = tasks[idx]?.markdown;
				const block = taskEnd(tasks, idx) > idx + 1 || layout?.notes.length || layout?.tail.length;
				const commit = this.guardEdit<void>(
					data => data.columns.flatMap(column => column.cards).find(card => card.id === cardId),
					() => this.sync.deleteTask(cardId, idx),
				);
				await showConfirmDialog(this.app, {
					source: this.getDashboardRoot(),
					title: t('common.confirmDelete'),
					message: t(block ? 'actions.deleteTaskBlock' : 'actions.deleteTask', { name: tasks[idx]?.text || '' }),
					commit: () => this.runTaskMutation(commit),
				});
			},
			onTaskReorder: (cardId: string, from: number, to: number) => this.runTaskMutation(() => this.sync.reorderTask(cardId, from, to)),
			onTaskMoveToCard: (srcCardId: string, taskIndex: number, destCardId: string, destIndex: number) => this.runTaskMutation(() => this.sync.moveTaskToCard(srcCardId, taskIndex, destCardId, destIndex)),
			onTaskEdit: (card: DashboardCard, idx: number, text: string) =>
				this.saveInline(home, card, () => this.runTaskMutation(() => this.sync.editTask(card.id, idx, text))),
			onMemoUpdate: (card: DashboardCard, updates: { body: string; blockquote: string }) =>
				this.saveInline(home, card, () => this.sync.updateMemoCard(card.id, updates)),
			onProjectDocsUpdate: (card: DashboardCard, docPaths: string[]) => {
				const current = this.sync.getData()?.columns.flatMap(col => col.cards).filter(item => item.id === card.id);
				if (current?.length !== 1 || current[0]?.body !== card.body) {
					new Notice(t('sync.conflict'));
					return Promise.resolve(false);
				}
				return this.sync.updateProjectDocs(card.id, docPaths);
			},
			onProjectDocsReorder: (cardId: string, from: number, to: number) => this.sync.reorderDocPaths(cardId, from, to),
				onDocMoveToCard: (srcCardId: string, docIndex: number, destCardId: string, destIndex: number) => this.sync.moveDocToCard(srcCardId, docIndex, destCardId, destIndex),
			onCardAdd: (colName: string) => {
				const column = this.data?.columns.find(col => col.name === colName);
				const effectiveType = column?.sectionType ?? colName.toLowerCase();
				if (effectiveType === 'dashboard') {
					this.openTrackerConfigModal(colName);
				} else if (effectiveType === 'memo' || effectiveType === 'todo') {
					return this.addDefaultCard(home, colName);
				} else {
					this.openProjectSearchModal(colName);
				}
				return Promise.resolve(true);
			},
			onColumnAdd: async (name: string, sectionType?: string) => {
				const saved = await this.sync.addColumn(name, sectionType);
				if (saved && sectionType === 'library') this.openLibraryConfigModal(name);
				return saved;
			},
			onBannerEdit: () => {
				if (this.data) this.openBannerEditModal(this.data);
			},
			onQuickActionAdd: () => this.openAddActionModal(),
			onMemoColorChange: (card: DashboardCard, color: string) => this.sync.updateMemoColor(card.id, color),
			onProjectCoverChange: (card: DashboardCard, imagePath: string) => this.sync.updateProjectCover(card.id, imagePath),
				onCardTitleEdit: (card: DashboardCard, newTitle: string) =>
					this.saveInline(home, card, () => this.sync.updateCard(card.id, { title: newTitle })),
				onCardWidthChange: (cardId: string, width: number) => void this.sync.updateCardWidth(cardId, width),
				onCardReorder: (columnName: string, sourceCardId: string, targetCardId: string, position: 'before' | 'after') =>
					void this.sync.reorderCard(columnName, sourceCardId, targetCardId, position),
					onCardSizeChange: (cardId: string, size: string) => this.sync.updateCardSize(cardId, size as import('../core/types').CardSize),
				onCardGridChange: (cardId: string, gridCols: number, gridRows: number) => this.sync.updateCardGrid(cardId, gridCols, gridRows),
				onCardGridMove: (cardId: string, gridCol: number, gridRow: number) => this.sync.updateCardGridMove(cardId, gridCol, gridRow),
				onFileDrop: (card: DashboardCard, kind: 'memo' | 'todo' | 'project', paths: string[]) =>
					void this.saveInline(home, card, () => this.handleFileDrop(card, kind, paths)),
				onColumnRename: (column: DashboardColumn, newName: string) =>
					this.saveInline(home, column, () => this.sync.renameColumn(column.name, newName)),
			onTaskReminderEdit: (cardId: string, taskIndex: number, reminder: string | undefined) => this.sync.editTaskReminder(cardId, taskIndex, reminder),
			onAddFromTemplate: (columnName: string) => this.openTemplatePicker(columnName),
				onLibraryConfigChange: (columnName: string, config: LibraryConfig) => this.sync.updateLibraryConfig(columnName, config, false),
			onHeatmapAdd: (columnName: string) => this.openHeatmapConfigModal(columnName),
			onHeatmapEdit: (columnName: string, itemId: string) => {
				const col = this.data?.columns.find(c => c.name === columnName);
				const item = col?.heatmapItems?.find(i => i.id === itemId);
				if (item) this.openHeatmapConfigModal(columnName, item);
			},
			onHeatmapDelete: (columnName: string, itemId: string) => {
				const read = (data: DashboardData) => data.columns.filter(col => col.name === columnName)
					.flatMap(col => col.heatmapItems ?? []).filter(item => item.id === itemId);
				const items = this.data && read(this.data);
				if (items?.length !== 1) { new Notice(t('sync.conflict')); return; }
				const item = items[0]!;
				void showConfirmDialog(this.app, {
					source: this.getDashboardRoot(),
					title: t('actions.removeHeatmap'), confirmText: t('actions.remove'), danger: false,
					message: t('actions.removeHeatmapNamed', { name: item.label.trim() || item.key }),
					commit: this.guardEdit<void>(read, () => this.sync.deleteHeatmapItem(columnName, itemId)),
				});
			},
			onHeatmapLayoutToggle: (columnName: string) => this.sync.toggleHeatmapLayout(columnName),
		};
	}

	private async handleFileDrop(card: DashboardCard, kind: 'memo' | 'todo' | 'project', paths: string[]): Promise<boolean> {
		if (this.closed || !this.data || card.archived) return false;
		const current = parseDocPaths(card.body);
		const additions = paths.filter(path => {
			const names = [path, path.replace(/\.md$/i, '')];
			return !names.some(name => {
				const link = '[[' + name + ']]';
				if (kind === 'todo') return card.tasks.some(task => task.text === link && !task.checked);
				if (kind === 'memo') return card.body.includes(link);
				return current.includes(name);
			});
		});
		if (!additions.length) return false;
		if (kind === 'project') return this.sync.updateProjectDocs(card.id, [...current, ...additions]);
		const links = additions.map(path => '[[' + path + ']]');
		if (kind === 'todo') return this.runTaskMutation(() => this.sync.addTasks(card.id, links));
		return this.sync.updateMemoCard(card.id, {
			body: [card.body, ...links].filter(Boolean).join('\n'), blockquote: card.blockquote,
		});
	}

	// 弹窗跨越外部重载时，仅允许保存仍与打开时一致的对象。
	private guardEdit<T>(read: (data: DashboardData) => unknown, save: (value: T) => Promise<boolean>): (value: T) => Promise<boolean> {
		const snapshot = () => {
			const data = this.sync.getData();
			return data && JSON.stringify(read(data));
		};
		const original = snapshot();
		const home = this.sync.homeFile;
		return value => {
			if (home === this.sync.homeFile && !this.sync.blockedReason && snapshot() === original) return save(value);
			new Notice(t('sync.conflict'));
			return Promise.resolve(false);
		};
	}

	private openBannerEditModal(data: DashboardData): void {
		const modal = new BannerEditModal(this.app, data.banner,
			this.guardEdit(current => current.banner, updates => this.sync.updateBanner(updates)));
		modal.open(this.getDashboardRoot());
	}

	private async runTaskMutation(action: () => Promise<boolean>): Promise<boolean> {
		this.preserveBannerOnNextRender = true;
		try {
			return await action();
		} finally {
			this.preserveBannerOnNextRender = false;
		}
	}

	private openCardEditModal(card: DashboardCard): void {
		const modal = new CardEditModal(this.app, card, this.guardEdit(
			data => data.columns.flatMap(column => column.cards).find(item => item.id === card.id),
			updates => this.sync.updateCard(card.id, updates),
		));
		modal.open(this.getDashboardRoot());
	}

	private openTrackerConfigModal(colName: string): void {
		const modal = new TrackerConfigModal(this.app, (title, config) => {
			return this.sync.addCard(colName, {
				title,
				type: 'tracker',
				trackerConfig: config,
			});
		});
		modal.open(this.getDashboardRoot());
	}

	private openTemplatePicker(colName: string): void {
		const modal = new TemplatePickerModal(
			this.app,
			this.plugin,
			(template) => {
				this.pendingScrollToLastCardOfColumn = colName;
				return this.sync.addCard(colName, {
					title: template.name,
					type: 'task',
					tasks: template.tasks.map(text => ({ text, checked: false })),
				});
			},
		);
		modal.open(this.getDashboardRoot());
	}

	private openHeatmapConfigModal(columnName: string, existing?: import('../core/types').HeatmapItem): void {
		const modal = new HeatmapConfigModal(this.app, this.guardEdit(
			data => data.columns.filter(column => column.name === columnName).map(column => column.heatmapItems),
			item => existing
				? this.sync.updateHeatmapItem(columnName, existing.id, item)
				: this.sync.addHeatmapItem(columnName, item),
		), existing);
		modal.open(this.getDashboardRoot());
	}

	private openLibraryConfigModal(colName: string): void {
		const column = this.data?.columns.find(col => col.name === colName);
		const existingConfig = column?.libraryConfig ?? {
			filters: [],
			viewMode: 'grid' as const,
			sortBy: 'modified',
			sortDesc: true,
		};
		const modal = new LibraryConfigModal(
			this.app,
			existingConfig,
			this.guardEdit(data => data.columns.filter(item => item.name === colName).map(item => item.libraryConfig),
				config => this.sync.updateLibraryConfig(colName, config)),
			this.markdownIndex,
		);
		modal.open(this.getDashboardRoot());
	}

	private openAddActionModal(): void {
		const modal = new AddActionModal(this.app, (action) => {
			return this.sync.addQuickAction(action);
		});
		modal.open(this.getDashboardRoot());
	}

	private async executeAction(action: QuickAction): Promise<void> {
		if (action.type === 'file') {
			await this.navigateToPath(action.target);
		} else if (action.type === 'command') {
			if (action.target === 'daily-notes') {
				await this.createNewJournal();
			} else {
				try {
					if (getCommands(this.app)?.executeCommandById(action.target)) return;
				} catch { /* 命令所属插件可能已经卸载。 */ }
				new Notice(t('quickActions.unavailable'));
			}
		}
	}

	private async createNewJournal(): Promise<void> {
		const dateStr = dayKey(new Date());
		const filePath = `${dateStr}.md`;

		let file = this.app.vault.getFileByPath(filePath);
		if (!file) {
			file = await this.app.vault.create(filePath, `# ${dateStr}\n\n`);
		}

		await this.app.workspace.getLeaf(false).openFile(file);
	}

	private openProjectSearchModal(colName: string): void {
		const modal = new DocSearchModal(this.app, (link) => {
			return this.sync.addCard(colName, {
				title: link.name,
				body: `[[${link.path}]]`,
			});
		});
		modal.open(this.getDashboardRoot());
	}

	private async navigateToPath(path: string): Promise<void> {
		const folder = this.app.vault.getAbstractFileByPath(path.replace(/\/$/, ''));
		if (!folder || folder instanceof TFile) {
			const root = this.getDashboardRoot() ?? this.containerEl;
			const active = root.ownerDocument.activeElement;
			await openLinkedFile(this.app, path, active instanceof root.ownerDocument.defaultView!.HTMLElement && root.contains(active) ? active : root);
		} else {
			const leaves = this.app.workspace.getLeavesOfType('file-explorer');
			if (leaves.length > 0) {
				this.app.workspace.setActiveLeaf(leaves[0]!, { focus: true });
			}
		}
	}

	private registerVaultListeners(): void {
		this.fileWindow = this.containerEl.ownerDocument.defaultView ?? window;
		const events = this.app.vault;
		const metadata = this.app.metadataCache;
		const handler = (file: import('obsidian').TAbstractFile, oldPath?: string) => {
			const home = this.sync.isDashboardFile(file);
			if (!home) void this.refreshWeekMarkers(file.path, oldPath);
			if (file instanceof TFile) this.queueFileUpdate(file.path, home ? 'home' : 'vault', oldPath);
		};
		// 目录级移动或删除可能没有逐文件通知，下一批重新建立路径快照。
		const movedOrDeleted = (file: import('obsidian').TAbstractFile, oldPath?: string) => {
			handler(file, oldPath);
			if (file instanceof TFile) return;
			this.reindex = true;
			this.fileRefreshTimer ??= this.fileWindow.setTimeout(() => this.flushFileUpdates(false), 250);
		};
		const changed = (file: TFile) => {
			this.queueFileUpdate(file.path, this.sync.isDashboardFile(file) ? 'home' : 'metadata');
		};
		this.vaultEventRefs = [
			{ evt: events, ref: events.on('create', handler) },
			{ evt: events, ref: events.on('modify', handler) },
			{ evt: events, ref: events.on('delete', movedOrDeleted) },
			{ evt: events, ref: events.on('rename', movedOrDeleted) },
			{ evt: metadata, ref: metadata.on('changed', changed) },
		];
	}

	private unregisterVaultListeners(): void {
		if (this.fileRefreshTimer !== undefined) this.fileWindow.clearTimeout(this.fileRefreshTimer);
		this.pendingFiles.clear();
		this.vaultChanges.clear();
		this.reindex = false;
		this.fileRefreshTimer = undefined;
		for (const { evt, ref } of this.vaultEventRefs) evt.offref(ref as Parameters<typeof evt.offref>[0]);
		this.vaultEventRefs = [];
	}

	// Vault 与 metadataCache 通常为一次编辑各发一次事件。按路径合并，连续写入也不会无限推迟刷新。
	private queueFileUpdate(path: string, source: 'home' | 'vault' | 'metadata', oldPath?: string): void {
		for (const key of [path, oldPath]) {
			if (!key || !/\.md$/i.test(key)) continue;
			this.pendingFiles.add(key);
			if (source === 'vault') this.vaultChanges.add(key);
		}
		if (!this.pendingFiles.size) return;
		this.fileRefreshTimer ??= this.fileWindow.setTimeout(() => this.flushFileUpdates(false), 250);
	}

	private flushFileUpdates(rollover: boolean): void {
		if (this.fileRefreshTimer !== undefined) this.fileWindow.clearTimeout(this.fileRefreshTimer);
		this.fileRefreshTimer = undefined;
		const paths = this.pendingFiles;
		const recent = this.vaultChanges;
		const reset = this.reindex;
		this.pendingFiles = new Set();
		this.vaultChanges = new Set();
		this.reindex = false;
		const root = this.getDashboardRoot();
		if (!root || this.closed || !this.data) return;
		refreshTracking(root, paths, rollover);
		if (reset) this.markdownIndex.clear();
		else this.markdownIndex.update(paths);
		if (recent.size || rollover || reset) this.refreshRecentDocs(false);
		refreshLibraries(root, reset ? undefined : paths, rollover);
	}

	refreshRecentDocs(refresh = true): void {
		const root = this.getDashboardRoot();
		if (!root) return;

		const docs = getRecentDocs(this.markdownIndex, this.plugin.settings.recentDocCount, refresh);
		for (const section of Array.from(root.querySelectorAll<HTMLElement>('.dashboard-recent'))) {
			const drawer = section.closest<HTMLElement>('.dashboard-mobile-drawer-content');
			const parent = section.parentElement;
			if (!parent) continue;
			const scroll = parent.scrollTop;
			const restore = rememberViewState(section);
			const staging = root.ownerDocument.createElement('div');
			renderRecentDocs(staging, docs, handleAsync(path => {
				if (drawer) this.closeMobileDrawer();
				return this.navigateToPath(path);
			}));
			const next = staging.firstElementChild as HTMLElement;
			if (section.isEqualNode(next)) continue;
			section.replaceWith(next);
			parent.scrollTop = scroll;
			restore(next);
		}
	}

	private runCleanup(preserveBanner = false, preserveSourceControllers = false): void {
		this.closeMobileDrawer(false);
		if (this.scrollFrame !== null) this.containerEl.ownerDocument.defaultView?.cancelAnimationFrame(this.scrollFrame);
		this.scrollFrame = null;
		const root = this.getDashboardRoot();
		if (root) cancelReorder(root);
		if (!preserveSourceControllers) {
			this.sourceControllers.forEach(controller => controller.unload()); this.sourceControllers.clear();
		}
		if (root) destroyChartsIn(root);
		for (const fn of this.cleanupFns) fn();
		this.cleanupFns = [];
		if (!preserveBanner) {
			for (const fn of this.bannerCleanupFns) fn();
			this.bannerCleanupFns = [];
		}
	}

}
