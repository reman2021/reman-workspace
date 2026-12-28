import { readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readCodex, readDeepSeek, readLisa } from './usage-sources.mjs';

async function update(directory, key, calibration) {
	const path = join(directory, 'usage-' + key + '.json');
	let snapshot;
	if (key === 'lisahost') {
		let previous;
		try { previous = JSON.parse(await readFile(path, 'utf8')); }
		catch (error) { if (error.code !== 'ENOENT' && calibration === undefined) throw error; }
		snapshot = await readLisa(previous, calibration);
	} else {
		snapshot = { readings: await (key === 'chatgpt' ? readCodex() : readDeepSeek()) };
	}
	const temp = path + '.' + process.pid + '.tmp';
	await writeFile(temp, JSON.stringify({ ...snapshot, collectedAt: Date.now() }), { mode: 0o600 });
	await rename(temp, path);
}

async function main() {
	const [folder, mode, amount, ...rest] = process.argv.slice(2);
	const calibrate = mode === '--calibrate';
	if (!folder || folder.startsWith('--') || rest.length || ![undefined, '--once', '--calibrate'].includes(mode) ||
		(calibrate ? !/^\d+(\.\d+)?$/.test(amount ?? '') : amount !== undefined)) {
		console.log('用法：node scripts/usage.mjs "<已安装的 Reman Workspace 插件目录>" [--once | --calibrate 面板已用GB]');
		process.exitCode = 1;
		return;
	}
	const directory = resolve(folder);
	const read = async name => JSON.parse(await readFile(join(directory, name), 'utf8'));
	if ((await read('manifest.json')).id !== 'reman-workspace') throw new Error();
	const hints = {
		chatgpt: '请检查 codex 命令、网络及 ChatGPT 登录状态。',
		deepseek: '请检查 DEEPSEEK_API_KEY 和网络。',
		lisahost: '请检查 SSH 别名、网卡、计费参数和 vnStat 日记录。记录不全时请用 --calibrate 校准。',
	};
	do {
		const items = (await read('data.json')).usageItems ?? [];
		const keys = Object.keys(hints).filter(key =>
			(!calibrate || key === 'lisahost') && items.some(item => item.key === key));
		if (!keys.length) {
			console.log('未选择对应自动项目，请先在用量概览中启用并保存。');
			if (mode) process.exitCode = 1;
			return;
		}
		await Promise.all(keys.map(async key => {
			try {
				await update(directory, key, calibrate ? Number(amount) : undefined);
				console.log(new Date().toLocaleString(), key, '已更新');
			} catch {
				console.error(key, '未更新。' + hints[key]);
				if (mode) process.exitCode = 1;
			}
		}));
		if (mode) return;
		await sleep(5 * 60_000);
	} while (true);
}

main().catch(() => {
	console.error('无法读取插件目录。请确认 manifest.json 和 data.json 已存在且格式正确。');
	process.exitCode = 1;
});
