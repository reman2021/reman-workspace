import assert from 'node:assert/strict';
import { codexReadings, deepSeekReadings, estimateTraffic } from '../../scripts/usage-sources.mjs';

export async function runUsageTests({ test, core, fixture, file, settings, window }) {
	await test('device preferences are local, accept names only and cannot start mobile collection', async () => {
		const app = new core.App([]);
		const config = core.deviceConfig(app);
		assert.equal(config.enabled, false);
		assert.equal(config.intervalMinutes, 5);
		assert.ok(core.validVariable('DeepSeekKey'));
		assert.ok(!core.validVariable('sk-example-only'));
		assert.ok(!core.validVariable('123 bad'));
		config.enabled = true;
		config.variable = 'MY_DEEPSEEK';
		for (const intervalMinutes of [undefined, 0, -1, 1.5, '5', 35792]) {
			core.saveDeviceConfig(app, { ...config, intervalMinutes });
			assert.equal(core.deviceConfig(app).intervalMinutes, 5);
		}
		config.intervalMinutes = 12;
		core.saveDeviceConfig(app, config);
		assert.equal(core.deviceConfig(app).intervalMinutes, 12);
		assert.equal(core.deviceConfig(app).variable, 'MY_DEEPSEEK');
		assert.equal(core.deviceConfig(new core.App([])).enabled, false);
		assert.equal(app.backups.size, 0);
		core.Platform.isDesktopApp = false;
		try {
			const monitor = new core.UsageCollector(app.vault.adapter, 'test', () => { throw Error('unexpected'); });
			monitor.configure([{ key: 'deepseek' }], config);
			assert.equal(monitor.timer, undefined);
			assert.equal(core.deviceConfig(app).enabled, false);
			assert.match(monitor.status('deepseek', true), /移动端/);
		} finally { core.Platform.isDesktopApp = true; }
	});

	await test('malformed device options fall back independently without persisting environment defaults', () => {
		const app = new core.App([]);
		const key = 'reman-workspace-usage-device';
		const defaults = core.deviceConfig(app);
		const saved = { enabled: 'yes', variable: ['USER_KEY'], intervalMinutes: 12,
			lisa: { resetDay: 0, host: 2, iface: 'ens3', direction: 'invalid', limit: -4, bytes: 12, extra: 'unused' } };
		app.saveLocalStorage(key, saved);
		assert.deepEqual(core.deviceConfig(app), { ...defaults, intervalMinutes: 12,
			lisa: { ...defaults.lisa, resetDay: 0, iface: 'ens3' } });
		assert.deepEqual(app.loadLocalStorage(key), saved);
	});

	await test('a failed device change cannot roll back a subsequent successful local configuration', async () => {
		const app = new core.App([]);
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings: { ...settings } });
		const device = core.deviceConfig(app);
		const first = Promise.withResolvers();
		const snapshots = [];
		plugin.saveData = async value => {
			snapshots.push(value);
			if (snapshots.length === 1) await first.promise;
		};
		const a = plugin.saveSettings({ usageItems: [{ key: 'chatgpt', name: 'A' }] },
			{ device: { ...device, intervalMinutes: 6 } });
		const b = plugin.saveSettings({ usageItems: [{ key: 'deepseek', name: 'B' }] },
			{ device: { ...device, intervalMinutes: 7 } });
		await Promise.resolve();
		assert.equal(core.deviceConfig(app).intervalMinutes, 6);
		first.reject(new Error('offline'));
		await assert.rejects(a);
		await b;
		assert.equal(core.deviceConfig(app).intervalMinutes, 7);
		assert.equal(plugin.settings.usageItems[0].name, 'B');
		assert.ok(snapshots.every(item => !('device' in item) && !('variable' in item)));
	});

	await test('unload cancels the next collection while a non-cancellable write drains', async () => {
		const app = new core.App([file('Home.md', fixture)]);
		const config = { ...core.deviceConfig(app), enabled: true };
		const started = Promise.withResolvers(), release = Promise.withResolvers();
		const adapter = app.vault.adapter;
		let calls = 0;
		adapter.write = async () => { started.resolve(); await release.promise; };
		const collector = new core.UsageCollector(adapter, 'test', async () => {
			calls++;
			return { readings: [] };
		});
		const plugin = Object.assign(new core.DashboardPlugin(), { app, settings, manifest: { id: core.PLUGIN_ID }, usageCollector: collector });
		const view = new core.DashboardView({ app }, plugin);
		await view.onOpen();
		try {
			const providers = [{ key: 'deepseek' }];
			collector.configure(providers, config);
			await started.promise;
			await view.onClose();
			assert.equal(collector.pending.signal.aborted, false);
			collector.configure(providers, config);
			plugin.onunload();
			release.resolve();
			await new Promise(resolve => setImmediate(resolve));
			assert.equal(calls, 1);
			assert.equal(collector.writes.size, 0);
			assert.equal(collector.timer, undefined);
		} finally {
			release.resolve();
			collector.stop();
		}
	});

	await test('a newly loaded plugin waits for a previous instance writing the same vault snapshot', async () => {
		const app = new core.App([]);
		const config = { ...core.deviceConfig(app), enabled: true };
		const providers = [{ key: 'deepseek' }];
		const adapter = app.vault.adapter;
		const started = Promise.withResolvers(), release = Promise.withResolvers();
		const writes = [];
		adapter.write = async (_path, text) => {
			const value = JSON.parse(text).readings[0].remaining;
			if (value === 1) { started.resolve(); await release.promise; }
			writes.push(value);
		};
		const monitor = value => new core.UsageCollector(adapter, 'test', async () =>
			({ readings: [{ remaining: value, unit: 'GB' }] }));
		const old = monitor(1), next = monitor(2);
		try {
			old.configure(providers, config);
			await started.promise;
			old.stop();
			next.configure(providers, config);
			await new Promise(resolve => setImmediate(resolve));
			assert.deepEqual(writes, []);
			release.resolve();
			await new Promise(resolve => setImmediate(resolve));
			assert.deepEqual(writes, [1, 2]);
			assert.equal(next.writes.size, 0);
		} finally {
			release.resolve();
			old.stop();
			next.stop();
		}
	});

	await test('reconfiguration waits for an in-flight write before reading the next Lisa baseline', async () => {
		const app = new core.App([]);
		const config = { ...core.deviceConfig(app), enabled: true };
		const adapter = app.vault.adapter;
		const original = adapter.write;
		const started = Promise.withResolvers(), release = Promise.withResolvers(), finished = Promise.withResolvers();
		const path = 'test/usage-lisahost.json';
		const prior = [];
		adapter.write = async (name, text) => {
			if (name === path && !prior.length) {
				started.resolve();
				await release.promise;
			}
			await original(name, text);
			if (name === path && prior.length) finished.resolve();
		};
		const collector = new core.UsageCollector(adapter, 'test', async (key, _config, _signal, previous, calibration) => {
			if (key === 'lisahost' && calibration === undefined) prior.push(previous?.baseline);
			return { baseline: calibration ?? 2, readings: [] };
		});
		try {
			collector.configure([{ key: 'lisahost' }], config, 1);
			await started.promise;
			collector.configure([{ key: 'lisahost' }, { key: 'deepseek' }], config);
			await new Promise(resolve => setImmediate(resolve));
			assert.ok(app.backups.has('test/usage-deepseek.json'));
			assert.deepEqual(prior, []);
			release.resolve();
			await finished.promise;
			assert.deepEqual(prior, [1]);
			assert.equal(JSON.parse(app.backups.get(path)).baseline, 2);
		} finally {
			release.resolve();
			collector.stop();
		}
	});

	await test('switching the local collection interval replaces the timer and disabling stops it', () => {
		const app = new core.App([]);
		const config = { ...core.deviceConfig(app), enabled: true };
		const items = [{ key: 'deepseek' }];
		const timers = new Map();
		const set = window.setInterval, clear = window.clearInterval;
		let id = 0;
		window.setInterval = (_, ms) => { timers.set(++id, ms); return id; };
		window.clearInterval = key => timers.delete(key);
		const signals = [];
		const collector = new core.UsageCollector(app.vault.adapter, 'test', async (_, __, signal) => {
			signals.push(signal);
			return { readings: [] };
		});
		try {
			collector.configure(items, config);
			assert.deepEqual([...timers.values()], [300000]);
			collector.configure(items, { ...config, intervalMinutes: 12 });
			assert.deepEqual([...timers.values()], [720000]);
			assert.equal(signals[0].aborted, true);
			assert.equal(signals[1].aborted, false);
			collector.configure(items, { ...config, enabled: false });
			assert.equal(signals[1].aborted, true);
			assert.equal(timers.size, 0);
		} finally {
			collector.stop();
			window.setInterval = set;
			window.clearInterval = clear;
		}
	});

	await test('one plugin timer, isolated failures, no overlap, abort on unload and no delayed writes', async () => {
		const app = new core.App([]);
		const config = { ...core.deviceConfig(app), enabled: true, variable: 'TEST_DEEPSEEK' };
		const items = [{ key: 'chatgpt' }, { key: 'deepseek' }, { key: 'lisahost' }, { key: 'custom' }];
		let unblock, signal, calls = 0, tick;
		const set = window.setInterval, clear = window.clearInterval;
		window.setInterval = (fn, delay) => { assert.equal(delay, 300000); assert.ok(!tick); tick = fn; return 321; };
		window.clearInterval = id => { assert.equal(id, 321); tick = undefined; };
		const monitor = new core.UsageCollector(app.vault.adapter, 'test', async (key, options, abort, old, amount) => {
			calls++;
			if (key === 'deepseek') throw new Error('missingKey');
			if (key === 'lisahost') assert.equal(amount, 29.91);
			if (key === 'chatgpt') {
				signal = abort;
				await new Promise(resolve => { unblock = resolve; });
			}
			return { readings: [{ remaining: 1, unit: 'GB' }] };
		});
		try {
			monitor.configure(items, config, 29.91);
			await new Promise(resolve => setTimeout(resolve, 5));
			tick();
			await monitor.collect();
			assert.equal(calls, 3);
			assert.ok(app.backups.has('test/usage-lisahost.json'));
			assert.match(monitor.status('deepseek', true), /TEST_DEEPSEEK/);
			const plugin = new core.DashboardPlugin();
			plugin.usageCollector = monitor;
			plugin.onunload();
			assert.equal(signal.aborted, true);
			assert.equal(tick, undefined);
			unblock();
			await new Promise(resolve => setTimeout(resolve, 5));
			assert.equal(app.backups.size, 1);
			monitor.configure([{ key: 'custom' }], config);
			assert.equal(tick, undefined);
		} finally {
			monitor.stop();
			window.setInterval = set;
			window.clearInterval = clear;
		}
	});
	await test('Codex windows and separate DeepSeek balances preserve zero and reject malformed data', () => {
		const windows = codexReadings({ rateLimitsByLimitId: { codex: {
			primary: { usedPercent: 23, windowDurationMins: 300, resetsAt: 1900000000 },
			secondary: { usedPercent: 100, windowDurationMins: 10080 },
		} } });
		assert.equal(windows[0].label, '5h');
		assert.equal(windows[0].resetsAt, 1900000000000);
		assert.equal(windows[0].remaining, 77);
		assert.equal(windows[1].label, '7d');
		assert.equal(windows[1].remaining, 0);
		assert.throws(() => codexReadings({ rateLimits: { primary: {} } }));
		assert.deepEqual(deepSeekReadings({ balance_infos: [
			{ currency: 'CNY', total_balance: '15.80' }, { currency: 'USD', total_balance: '0.00' },
		] }), [{ remaining: 15.8, unit: 'CNY' }, { remaining: 0, unit: 'USD' }]);
		assert.throws(() => deepSeekReadings({ balance_infos: [{ currency: 'USD', total_balance: '' }] }));
	});

	await test('LisaHost uses calibrated deltas, handles rollover and rejects incomplete billing periods', () => {
		const config = { host: 'vps', iface: 'ens3', direction: 'both', resetDay: 21, bytes: 1e9, limit: 600 };
		const row = (day, rx, tx) => ({ date: { year: 2026, month: 12, day }, rx: rx * 1e9, tx: tx * 1e9 });
		const sample = (...day) => '2026-12-' + day.at(-1).date.day + '\n' + JSON.stringify({
			jsonversion: '2', interfaces: [{ name: 'lo', traffic: { day: [] } }, { name: 'ens3', traffic: { day } }],
		});
		const initial = sample(row(19, 3, 4));
		assert.throws(() => estimateTraffic(initial, config));
		const base = estimateTraffic(initial, config, null, 29.91);
		assert.equal(base.readings[0].remaining, 570.09);
		const updated = estimateTraffic(sample(row(19, 4, 5), row(20, 1, 2)), config, base);
		assert.equal(updated.readings[0].remaining, 565.09);
		assert.throws(() => estimateTraffic(sample(row(19, 1, 1)), config, base));
		assert.throws(() => estimateTraffic(initial, { ...config, direction: 'tx' }, base));
		const next = estimateTraffic(sample(row(21, 4, 1)), config, updated);
		assert.equal(next.readings[0].remaining, 595);
		assert.equal(next.baseline, undefined);
		assert.equal(estimateTraffic(sample(row(21, 4, 1)), { ...config, direction: 'tx' }).readings[0].remaining, 599);
	});

	await test('only a missing current server day gets a grace period, including on reset day', () => {
		const config = { host: 'vps', iface: 'eth0', direction: 'both', resetDay: 15, bytes: 1e9, limit: 600 };
		const row = (day, rx = 1e9) => ({ date: { year: 2026, month: 12, day }, rx, tx: 0 });
		const sample = (date, ...day) => '2026-12-' + date + '\n' + JSON.stringify({
			jsonversion: '2', interfaces: [{ name: 'eth0', traffic: { day } }],
		});
		const base = estimateTraffic(sample(21, row(21)), config, undefined, 43.31);
		const pending = sample(22, row(21));
		assert.throws(() => estimateTraffic(pending, config, base), /lisaPending/);
		assert.throws(() => estimateTraffic(pending, { ...config, resetDay: 22 }, base), /lisaPending/);
		assert.throws(() => estimateTraffic(pending, config, base, 44), /无法校准/);
		assert.throws(() => estimateTraffic(pending, config), /缺少日记录/);
		assert.throws(() => estimateTraffic(sample(23, row(21)), config, base), /缺少日记录/);
		assert.throws(() => estimateTraffic(sample(22, row(21, 0)), config, base), /计数回退/);
		const result = estimateTraffic(sample(22, row(21, 2e9), row(22)), config, base);
		assert.equal(result.readings[0].remaining, 554.69);
		assert.deepEqual(result.baseline, base.baseline);
	});

	await test('LisaHost holds its snapshot across midnight, warns after 15 minutes and clears on recovery', async () => {
		const app = new core.App([file('Home.md', fixture)]);
		const directory = '.obsidian/plugins/reman-workspace';
		const path = directory + '/usage-lisahost.json';
		const usageItems = [{ name: 'LisaHost', key: 'lisahost' }];
		const config = { ...core.deviceConfig(app), enabled: true };
		const clock = Date.now;
		let now = clock(), error = 'lisaPending';
		const old = JSON.stringify({ collectedAt: now - 4 * 60_000, baseline: { used: 43.31 },
			readings: [{ remaining: 556.69, limit: 600, unit: 'GB' }] });
		const usageCollector = new core.UsageCollector(app.vault.adapter, directory, async () => {
			if (error) throw new Error(error);
			return { readings: [{ remaining: 555, limit: 600, unit: 'GB' }] };
		});
		const plugin = { app, manifest: { id: core.PLUGIN_ID }, settings: { ...settings, usageItems }, usageCollector };
		const view = new core.DashboardView({ app }, plugin);
		const flush = () => new Promise(resolve => setTimeout(resolve, 5));
		const poll = async () => { await usageCollector.collect(); await flush(); };
		try {
			Date.now = () => now;
			usageCollector.configure(usageItems, config);
			await view.onOpen();
			await flush();
			const card = document.querySelector('.dashboard-usage');
			const warning = () => card.querySelector('.dashboard-usage-error')?.textContent;
			assert.match(card.textContent, /等待今日流量/);
			assert.equal(warning(), undefined);
			app.backups.set(path, old);
			now += 15 * 60_000 - 1;
			await poll();
			assert.equal(warning(), undefined);
			assert.equal(card.querySelector('strong').textContent, '556.69/600 GB · 92.78%');
			assert.doesNotMatch(card.textContent, /等待今日流量/);
			now++;
			await poll();
			assert.equal(warning(), '今日流量未更新');
			assert.equal(app.backups.get(path), old);
			assert.equal(card.querySelector('strong').textContent, '556.69/600 GB · 92.78%');
			error = '';
			await poll();
			assert.equal(warning(), undefined);
			assert.equal(card.querySelector('strong').textContent, '555/600 GB · 92.50%');
			error = 'lisaPending';
			now += 24 * 60 * 60_000;
			app.backups.set(path, JSON.stringify({ ...JSON.parse(old), collectedAt: now - 60_000 }));
			await poll();
			assert.equal(warning(), undefined);
			error = 'lisaData';
			await poll();
			assert.equal(warning(), '请检查网卡和流量记录');
		} finally {
			Date.now = clock;
			usageCollector.stop();
			await view.onClose();
		}
	});

	await test('LisaHost display follows the selected amount but warns on remaining traffic only', async () => {
		const app = new core.App([file('Home.md', fixture)]);
		const item = { name: 'LisaHost', key: 'lisahost' };
		const plugin = { app, manifest: { id: core.PLUGIN_ID }, settings: { ...settings, usageItems: [item] } };
		const view = new core.DashboardView({ app }, plugin);
		await view.onOpen();
		try {
			const path = '.obsidian/plugins/reman-workspace/usage-lisahost.json';
			for (const [mode, remaining, expected, amount, low] of [
				['used', 570.09, '已用29.91/600 GB · 4.99%', 29.91, false],
				['used', 60, '已用540/600 GB · 90.00%', 540, true],
				['used', 0, '已用600/600 GB · 100.00%', 600, true],
				['remaining', 0, '剩余0/600 GB · 0.00%', 0, true],
				['unknown', 600, '剩余600/600 GB · 100.00%', 600, false],
			]) {
				const snapshot = JSON.stringify({ collectedAt: Date.now(), readings: [{ remaining, limit: 600, unit: 'GB' }] });
				app.backups.set(path, snapshot);
				item.lisaDisplay = mode;
				view.refreshUsage();
				await new Promise(resolve => setTimeout(resolve, 5));
				const block = document.querySelector('.dashboard-usage-item');
				const meter = block.querySelector('progress');
				assert.equal(block.querySelector('strong').parentElement.textContent, expected);
				assert.equal(meter.getAttribute('aria-valuetext'), expected.slice(2));
				assert.ok(Math.abs(meter.value - amount) < 1e-8);
				assert.equal(!!block.querySelector('.is-low'), low);
				assert.equal(block.querySelector('.dashboard-usage-note'), null);
				assert.equal(app.backups.get(path), snapshot);
			}
		} finally {
			await view.onClose();
		}
	});

	await test('overview refreshes in isolation, retains last valid value and cleans timers on removal and close', async () => {
		const app = new core.App([file('Home.md', fixture)]);
		const plugin = { app, manifest: { id: core.PLUGIN_ID }, settings: { ...settings } };
		const view = new core.DashboardView({ app }, plugin);
		await view.onOpen();
		assert.equal(document.querySelector('.dashboard-usage'), null);
		const kanban = document.querySelector('.dashboard-kanban');
		const before = app.modifyCount;
		const path = '.obsidian/plugins/reman-workspace/usage-lisahost.json';
		const sample = (remaining, age = 0) => JSON.stringify({ collectedAt: Date.now() - age, readings: [{ remaining, limit: 600, unit: 'GB' }] });
		const timers = new Map();
		const set = window.setInterval, clear = window.clearInterval;
		window.setInterval = (fn, ms) => { assert.equal(ms, 60000); timers.set(123, fn); return 123; };
		window.clearInterval = id => { if (id === 123) timers.delete(id); else clear.call(window, id); };
		const flush = () => new Promise(resolve => setTimeout(resolve, 5));
		try {
			plugin.settings.usageItems = [{ name: 'LisaHost', key: 'lisahost' }];
			view.refreshUsage();
			await flush();
			const card = document.querySelector('.dashboard-usage');
			assert.match(card.textContent, /usage-lisahost.json/);
			app.backups.set(path, sample(570.09, 2000000));
			timers.get(123)();
			await flush();
			assert.equal(card.querySelector('strong').textContent, '570.09/600 GB · 95.02%');
			assert.equal(card.querySelector('.dashboard-usage-note'), null);
			assert.match(card.textContent, /过期/);
			app.backups.set(path, '{');
			card.querySelector('button').click();
			await flush();
			assert.match(card.textContent, /570.09/);
			assert.match(card.textContent, /检查 usage/);
			app.backups.set(path, sample(0));
			timers.get(123)();
			await flush();
			assert.equal(card.querySelector('progress').value, 0);
			assert.equal(card.querySelector('.dashboard-usage-error'), null);
			assert.equal(document.querySelector('.dashboard-kanban'), kanban);
			assert.equal(app.modifyCount, before);
			plugin.settings.usageItems = [];
			view.refreshUsage();
			assert.equal(timers.size, 0);
			assert.equal(document.querySelector('.dashboard-usage'), null);
			plugin.settings.usageItems = [{ name: 'Test', key: 'test' }];
			view.refreshUsage();
		} finally {
			await view.onClose();
			window.setInterval = set;
			window.clearInterval = clear;
		}
		assert.equal(timers.size, 0);
	});
}
