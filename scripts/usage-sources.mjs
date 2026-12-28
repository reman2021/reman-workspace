import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { get } from 'node:https';
import { readdir, stat } from 'node:fs/promises';
import { join, delimiter, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

function check(ok, message) {
	if (!ok) throw new Error(message);
}

export function codexReadings(result) {
	const limits = result.rateLimitsByLimitId?.codex ?? result.rateLimits;
	const windows = [limits?.primary, limits?.secondary].filter(Boolean);
	check(windows.length, '没有可用的 Codex 额度窗口');
	return windows.map(({ usedPercent, windowDurationMins: mins, resetsAt }, index) => {
		check(Number.isFinite(usedPercent) && usedPercent >= 0 && usedPercent <= 100, '无效额度');
		let label = '#' + (index + 1);
		if (Number.isInteger(mins) && mins > 0) {
			label = mins % 1440 === 0 ? mins / 1440 + 'd' : mins % 60 === 0 ? mins / 60 + 'h' : mins + 'min';
		}
		return { label, remaining: 100 - usedPercent, limit: 100, unit: '%',
			resetsAt: Number.isSafeInteger(resetsAt) && resetsAt > 0 ? resetsAt * 1000 : undefined };
	});
}

function childEnv(variable) {
	const env = { ...process.env };
	const excluded = ['DEEPSEEK_API_KEY', 'DEEPSEEKKEY', variable?.toUpperCase()];
	for (const name of Object.keys(env)) {
		if (excluded.includes(name.toUpperCase())) delete env[name];
	}
	return env;
}

// GUI launches may not inherit the shell PATH, especially on Windows and macOS.
async function findCodex() {
	const windows = process.platform === 'win32';
	const name = windows ? 'codex.exe' : 'codex';
	const dirs = (process.env.PATH || '').split(delimiter).filter(dir => isAbsolute(dir));
	if (!windows) dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/Applications/Codex.app/Contents/Resources');
	for (const dir of dirs) {
		const file = join(dir, name);
		if ((await stat(file).catch(() => null))?.isFile()) return file;
	}
	if (windows && process.env.LOCALAPPDATA) {
		const base = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
		const candidates = await Promise.all((await readdir(base).catch(() => [])).map(async dir => {
			const file = join(base, dir, name);
			const info = await stat(file).catch(() => null);
			return info?.isFile() ? { file, time: info.mtimeMs } : null;
		}));
		const newest = candidates.filter(Boolean).sort((a, b) => b.time - a.time)[0];
		if (newest) return newest.file;
	}
	throw new Error('codexMissing');
}

export async function readCodex({ signal, variable } = {}) {
	const executable = await findCodex();
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const proc = spawn(executable, ['app-server', '--listen', 'stdio://'], {
			stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: childEnv(variable), signal,
		});
		const lines = createInterface({ input: proc.stdout });
		const timer = setTimeout(() => finish(), 30_000);
		let done = false;
		function finish(values) {
			if (done) return;
			done = true;
			clearTimeout(timer);
			lines.close();
			proc.stdin.end();
			proc.kill();
			if (values) resolve(values);
			else reject(new Error('请检查 Codex CLI 和登录状态'));
		}
		proc.on('error', () => finish());
		proc.stdin.on('error', () => finish());
		proc.on('close', () => finish());
		const send = msg => proc.stdin.write(JSON.stringify(msg) + '\n');
		lines.on('line', line => {
			if (done) return;
			try {
				const msg = JSON.parse(line);
				if (msg.error) return finish();
				if (msg.id === 1 && msg.result) {
					send({ method: 'initialized' });
					send({ method: 'account/rateLimits/read', id: 2 });
				} else if (msg.id === 2) finish(codexReadings(msg.result));
			} catch { finish(); }
		});
		send({ method: 'initialize', id: 1, params: {
			clientInfo: { name: 'reman_workspace', title: 'Reman Workspace', version: '1.0.0' },
		} });
	});
}

export function deepSeekReadings(data) {
	check(Array.isArray(data.balance_infos) && data.balance_infos.length, '未返回余额');
	return data.balance_infos.map(({ currency, total_balance: total }) => {
		check(['CNY', 'USD'].includes(currency) && typeof total === 'string' &&
			/^-?\d+(\.\d+)?$/.test(total) && Number.isFinite(Number(total)), '余额格式错误');
		return { unit: currency, remaining: Number(total) };
	});
}

export async function readDeepSeek({ variable = 'DEEPSEEK_API_KEY', signal } = {}) {
	check(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(variable), 'invalidName');
	const key = process.env[variable]?.trim();
	check(key && /^sk-[A-Za-z0-9_-]+$/.test(key), 'missingKey');
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const request = get('https://api.deepseek.com/user/balance', {
			headers: { Authorization: 'Bearer ' + key }, signal,
		}, response => {
			let text = '';
			response.setEncoding('utf8');
			response.on('error', reject);
			response.on('data', part => {
				text += part;
				if (text.length > 65536) request.destroy(new Error('invalidResponse'));
			});
			response.on('end', () => {
				try {
					check(response.statusCode === 200, [401, 403].includes(response.statusCode) ? 'denied' : 'network');
					resolve(deepSeekReadings(JSON.parse(text)));
				} catch (error) { reject(error); }
			});
		});
		const timer = setTimeout(() => request.destroy(new Error('network')), 15_000);
		request.on('error', reject);
		request.on('close', () => clearTimeout(timer));
	});
}

// Calendar dates refer to the server's local day, the same boundary as vnStat's daily rows.
function dayNumber({ year, month, day }) {
	const d = new Date(Date.UTC(year, month - 1, day));
	check(d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day, '日期无效');
	return d.valueOf() / 86400000;
}

function cycleStart(today, day) {
	const date = new Date(today * 86400000);
	const year = date.getUTCFullYear(), month = date.getUTCMonth();
	const start = m => Math.min(Date.UTC(year, m, day), Date.UTC(year, m + 1, 0)) / 86400000;
	return start(month) <= today ? start(month) : start(month - 1);
}

export function estimateTraffic(output, config, previous, calibration) {
	const { host, iface, resetDay, direction, limit, bytes } = config;
	check(Number.isInteger(resetDay) && resetDay >= 1 && resetDay <= 31 &&
		['both', 'rx', 'tx'].includes(direction) && Number.isFinite(limit) && limit > 0 &&
		[1e9, 1073741824].includes(bytes), '套餐参数无效');
	const newline = output.indexOf('\n');
	const [year, month, day] = output.slice(0, newline).trim().split('-').map(Number);
	const today = dayNumber({ year, month, day });
	const cycle = cycleStart(today, resetDay);
	const data = JSON.parse(output.slice(newline + 1));
	check(String(data.jsonversion) === '2', '需要 vnStat 2 的 JSON 格式');
	const device = data.interfaces.find(item => item.name === iface);
	const rows = new Map();
	for (const row of device.traffic.day) {
		const date = dayNumber(row.date);
		check(!rows.has(date) && [row.rx, row.tx].every(v => Number.isSafeInteger(v) && v >= 0), '计数无效');
		rows.set(date, direction === 'both' ? row.rx + row.tx : row[direction]);
	}
	const fingerprint = createHash('sha256').update(JSON.stringify([host, iface, resetDay, direction, bytes])).digest('hex');
	let baseline = previous?.baseline;
	if (baseline?.cycle !== cycle || baseline?.fingerprint !== fingerprint) baseline = undefined;
	if (calibration !== undefined) {
		check(rows.has(today) && Number.isFinite(calibration) && calibration >= 0, '无法校准');
		baseline = { fingerprint, cycle, day: today, counted: rows.get(today), used: calibration };
	}
	let delta = 0;
	for (let date = baseline?.day ?? cycle; date < today; date++) {
		check(rows.has(date), '缺少日记录，请校准');
		delta += rows.get(date);
	}
	if (baseline) {
		check(baseline.day <= today && rows.get(baseline.day) >= baseline.counted, '计数回退，请校准');
		delta -= baseline.counted;
	}
	// vnStat can still end at yesterday on the first poll after server midnight.
	if (!rows.has(today) && Math.max(...rows.keys()) === today - 1) throw new Error('lisaPending');
	check(rows.has(today), '缺少日记录，请校准');
	delta += rows.get(today);
	const used = (baseline?.used ?? 0) + delta / bytes;
	check(Number.isFinite(used) && used >= 0, '流量无效');
	return { readings: [{ remaining: limit - used, limit, unit: 'GB' }], baseline };
}

export async function readLisa(previous, calibration, { signal, variable, lisa } = {}) {
	const env = process.env;
	const config = lisa ?? { host: env.LISA_HOST, iface: env.LISA_IFACE, resetDay: Number(env.LISA_RESET_DAY),
		direction: env.LISA_DIRECTION, limit: Number(env.LISA_LIMIT_GB ?? 600), bytes: Number(env.LISA_GB_BYTES ?? 1e9) };
	check(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(config.host ?? '') && config.iface, 'lisaSetup');
	check(Number.isInteger(config.resetDay) && config.resetDay >= 1 && config.resetDay <= 31 &&
		['both', 'rx', 'tx'].includes(config.direction), 'lisaSetup');
	signal?.throwIfAborted();
	const { stdout } = await promisify(execFile)('ssh', [
		'-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=10',
		config.host, 'date +%F && vnstat --json d 35',
	], { timeout: 25_000, windowsHide: true, env: childEnv(variable), signal });
	try { return estimateTraffic(stdout, config, previous, calibration); }
	catch (error) {
		if (error.message === 'lisaPending') throw error;
		throw new Error('lisaData');
	}
}
