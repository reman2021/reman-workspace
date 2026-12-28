import type { App } from 'obsidian';
import type { DashboardData, TaskItem } from '../../core/types';
import { ReminderNoticeModal } from './reminder-notice';

type ReminderWriter = (cardId: string, taskIndex: number, reminder?: string) => Promise<boolean>;

export class ReminderController {
	private static readonly CHECK_INTERVAL_MS = 60 * 1000;
	private timer: number | null = null;
	private win: Window = window;
	private static readonly active = new WeakMap<App, Set<ReminderController>>();
	private fired = new Set<string>();
	private notices = new Map<string, ReminderNoticeModal>();

	constructor(
		private readonly app: App,
		private readonly getData: () => DashboardData | null,
		private readonly writeReminder: ReminderWriter,
		private readonly path: () => string | undefined,
		private readonly source?: () => HTMLElement | null,
	) {}

	start(): void {
		if (this.timer !== null) return;
		const group = ReminderController.active.get(this.app) ?? new Set<ReminderController>();
		group.add(this);
		ReminderController.active.set(this.app, group);
		this.check();
		this.win = this.source?.()?.ownerDocument.defaultView ?? window;
		this.timer = this.win.setInterval(() => this.check(), ReminderController.CHECK_INTERVAL_MS);
	}

	stop(): void {
		if (this.timer !== null) this.win.clearInterval(this.timer);
		this.timer = null;
		ReminderController.active.get(this.app)?.delete(this);
		for (const modal of this.notices.values()) modal.close();
		this.fired.clear();
	}

	private key(cardId: string, index: number, task: TaskItem): string {
		return JSON.stringify([this.path(), cardId, index, task.text, task.reminder]);
	}

	// 全量重绘不重新提醒。任务被完成、移动或改期时让旧弹窗立即失效。
	reconcile(data: DashboardData): void {
		if (!this.fired.size) return;
		const remaining = new Set<string>();
		for (const column of data.columns) for (const card of column.cards) {
			card.tasks.forEach((task, index) => {
				if (!task.checked && task.reminder) remaining.add(this.key(card.id, index, task));
			});
		}
		for (const key of this.fired) {
			if (remaining.has(key)) continue;
			this.fired.delete(key);
			this.notices.get(key)?.close();
		}
	}

	private check(): void {
		const data = this.getData();
		if (!data) return;
		const now = new Date();

		for (const column of data.columns) {
			for (const card of column.cards) {
				for (let taskIndex = 0; taskIndex < card.tasks.length; taskIndex++) {
					const task = card.tasks[taskIndex]!;
					if (!task.reminder || task.checked) continue;
					const key = this.key(card.id, taskIndex, task);
					if (this.fired.has(key)) continue;

					const [dateText, timeText] = task.reminder.trim().split(/\s+/);
					if (!dateText || !timeText) continue;
					const [year, month, day] = dateText.split('-').map(Number);
					const [hour, minute] = timeText.split(':').map(Number);
					if (!year || !month || !day) continue;
					const due = new Date(year, month - 1, day, hour ?? 0, minute ?? 0);
					if (now < due) continue;

					const peers = Array.from(ReminderController.active.get(this.app) ?? []).filter(other =>
						other === this || other.hasReminder(card.id, taskIndex, key));
					const duplicate = peers.some(other => other.fired.has(key));
					// 由最先检查到期的计时器立即派发。弹窗所属视图关闭后，其余视图仍记得已提醒。
					for (const peer of peers) peer.fired.add(key);
					if (duplicate) continue;
					const active = window.activeDocument ?? document;
					const owner = this.source?.()?.ownerDocument === active ? this
						: peers.find(other => other.source?.()?.ownerDocument === active) ?? this;
					const cleanText = task.text.replace(/\[\[[^\]]+\]\]/g, match => {
						const inner = match.slice(2, -2);
						return inner.split('|').pop()?.split('/').pop()?.replace(/\.md$/, '') ?? inner;
					});
					owner.show(key, cleanText, card.id, taskIndex);
				}
			}
		}
	}

	private hasReminder(cardId: string, index: number, key: string): boolean {
		return this.getData()?.columns.some(col => col.cards.some(card => {
			const item = card.tasks[index];
			return card.id === cardId && item && !item.checked && this.key(cardId, index, item) === key;
		})) ?? false;
	}

	private show(key: string, taskText: string, cardId: string, taskIndex: number): void {
		const modal = new ReminderNoticeModal(
			this.app,
			taskText,
			() => this.writeReminder(cardId, taskIndex, undefined),
			() => {
				const snoozed = new Date(Date.now() + 60 * 60 * 1000);
				const pad = (value: number) => String(value).padStart(2, '0');
				const reminder = `${snoozed.getFullYear()}-${pad(snoozed.getMonth() + 1)}-${pad(snoozed.getDate())} ${pad(snoozed.getHours())}:${pad(snoozed.getMinutes())}`;
				return this.writeReminder(cardId, taskIndex, reminder);
			},
			() => this.notices.delete(key),
		);
		this.notices.set(key, modal);
		modal.open(this.source?.());
	}
}
