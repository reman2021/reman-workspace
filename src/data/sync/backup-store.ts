import type { App } from 'obsidian';

const MAX_BACKUPS = 5;
const backupName = /^dashboard-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.md$/;
type BackupResult = 'verified' | 'failed' | 'cleanupFailed';

// 同一 Vault 的各个视图共用队列，避免同时选中相同文件名或重复轮换。
const lastTime = new WeakMap<App, number>();
const queues = new WeakMap<App, Promise<BackupResult>>();

export function createDashboardBackup(app: App, dir: string, content: string): Promise<BackupResult> {
	const next = (queues.get(app) ?? Promise.resolve()).then(() => writeBackup(app, dir, content));
	queues.set(app, next);
	return next;
}

async function writeBackup(app: App, dir: string, content: string): Promise<BackupResult> {
	const adapter = app.vault.adapter;
	let path = '';
	try {
		if (!await adapter.exists(dir)) await adapter.mkdir(dir);
		let time = Math.max(Date.now(), (lastTime.get(app) ?? 0) + 1);
		let attempts = 0;
		do {
			if (++attempts > 100) return 'failed';
			const stamp = new Date(time++).toISOString().replace(/[:.]/g, '-');
			path = dir + '/dashboard-' + stamp + '.md';
		} while (await adapter.exists(path));
		lastTime.set(app, time - 1);
		try {
			await adapter.write(path, content);
			if (await adapter.read(path) !== content) throw new Error('Backup mismatch');
		} catch {
			// 未校验的副本不能参与后续轮换，尤其不能挤掉可恢复的旧备份。
			await adapter.remove(path).catch(() => undefined);
			return 'failed';
		}
	} catch {
		return 'failed';
	}

	try {
		const prefix = dir + '/';
		const older = (await adapter.list(dir)).files.filter(file =>
			file !== path && file.startsWith(prefix) && backupName.test(file.slice(prefix.length))).sort();
		for (const file of older.slice(0, Math.max(0, older.length - MAX_BACKUPS + 1))) await adapter.remove(file);
		return 'verified';
	} catch {
		return 'cleanupFailed';
	}
}
