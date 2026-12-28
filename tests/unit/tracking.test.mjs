import assert from 'node:assert/strict';

export async function runTrackingTests(context) {
	const { test, core, file } = context;
	await test('language dictionaries have identical keys and template parameters', () => {
		assert.deepEqual(Object.keys(core.en).sort(), Object.keys(core.zh).sort());
		const params = text => (text.match(/\{\w+\}/g) ?? []).sort();
		for (const key of Object.keys(core.en)) assert.deepEqual(params(core.en[key]), params(core.zh[key]), key);
	});
	await test('latest streak stops at gaps and includes zero and negative measurements', () => {
		const streak = (...values) => core.latestStreak(values.map(value => ({ value })));
		assert.equal(streak(null, null), 0);
		assert.equal(streak(2, null, 0, -1, null), 2);
		assert.equal(streak(2, 3, null, 1), 1);
		assert.equal(streak(0, 1, 0), 3);
		const date = core.dayKey(new Date());
		const app = new core.App([file(date + '.md', '', { date, fitness: Infinity })]);
		assert.equal(core.readTrackerData(app, '', 'fitness', 1)[0].value, null);
		assert.equal(core.readAllFrontmatterTrackerData(app, 'fitness', 1)[0].value, null);
	});
	await test('numeric strings are complete and invalid calendar dates fall through without rolling over', () => {
		const today = core.dayKey(new Date());
		const daily = file(today + '.md', '', { score: '12abc', other: [12], zero: '0', negative: ' -1.5e1 ' });
		const app = new core.App([daily]);
		assert.equal(core.readTrackerData(app, '', 'score', 1)[0].value, null);
		assert.equal(core.readAllFrontmatterTrackerData(app, 'score', 1)[0].value, null);
		assert.deepEqual(core.suggestTrackerKeys(app), ['negative', 'zero']);
		assert.equal(core.readTrackerData(app, '', 'zero', 1)[0].value, 0);
		assert.equal(core.readTrackerData(app, '', 'negative', 1)[0].value, -15);
		const time = '2024-02-29T23:30:00-05:00';
		const records = [file('Leap.md', '', { date: '2024/2/29', score: 0 }),
			file('Path/2023-11-30.md', '', { date: '2026-02-30', score: 2 }),
			file('Timestamp.md', '', { date: time, score: 4 }),
			file('2026-02-30.md', '', { date: '2026-02-30T10:00:00Z', score: 6 }),
			file('Fallback.md', '', { date: '2026-03-12oops', created: '2026-03-14', score: 8 })];
		const series = new core.HeatmapSeries(new core.App(records), 'score');
		assert.deepEqual(records.map(f => series.records.get(f.path).day),
			['2024-02-29', '2023-11-30', core.dayKey(new Date(time)), today, '2026-03-14']);
	});

	await test('tracking accepts custom multi-year periods but rejects unsafe day counts before iterating', () => {
		const app = new core.App([]);
		const series = new core.HeatmapSeries(app, 'score');
		for (const days of [1, 53, 730, 3660]) {
			assert.equal(core.readTrackerData(app, '', 'score', days).length, days);
			assert.equal(series.points(days).length, days);
		}
		for (const days of [-1, 0, 1.25, 3661, NaN, Infinity, 1e19]) {
			assert.deepEqual(core.readTrackerData(app, '', 'score', days), []);
			assert.deepEqual(series.points(days), []);
		}
		const tracker = days => core.parse('## Dashboard\n### Readings\ntype: tracker\ntrack: score\n' + days)
			.columns[0].cards[0].trackerConfig.days;
		assert.equal(tracker(''), 14);
		assert.equal(tracker('days: 730'), 730);
		for (const raw of ['-1', '1.5', '12abc', '3661', '10000000000000000000']) {
			assert.equal(tracker('days: ' + raw), 0);
		}
	});

	await test('invalid chart periods stay local, preserve note text and recover after explicit correction', async () => {
		const original = [
			'---', 'dashboard: true', 'columns:', '  - name: Heat', '    type: heatmap', '    heatmapItems:',
			'      - {id: h, key: score, days: .inf}', '      - {id: h2, key: hours, days: 730}',
			'  - name: Dashboard', '    type: dashboard', '  - name: Memo', '    type: memo', '---',
			'', '## Heat', '', '## Dashboard', '', '### Unsafe', 'id: tracker', 'type: tracker', 'track: x',
			'days: 10000000000000000000', '', '### Valid', 'id: safe', 'type: tracker', 'track: y', 'days: 730',
			'', '## Memo', '', '### Simple', 'id: m', 'memo text', '',
		].join('\n');
		const home = file('Home.md', original);
		const app = new core.App([home]);
		const view = new core.DashboardView({ app }, { app, manifest: { id: core.PLUGIN_ID }, settings: context.settings });
		await view.onOpen();
		try {
			const root = view.containerEl;
			const errors = () => root.querySelectorAll('[role=alert]');
			assert.equal(errors().length, 2);
			assert.match(root.querySelector('[data-heatmap-id=h] [role=alert]').textContent, /3660/);
			assert.match(root.querySelector('[data-card-id=tracker] [role=alert]').textContent, /3660/);
			assert.ok(root.querySelector('[data-card-id=safe] .dashboard-tracker-empty'));
			assert.ok(root.querySelector('[data-heatmap-id=h2] .dashboard-heatmap-item-no-data'));
			assert.equal(app.modifyCount, 0);
			assert.ok(await view.sync.updateCard('m', { title: 'Renamed' }));
			assert.equal(home.text, original.replace('Simple', 'Renamed'));
			root.querySelector('[data-heatmap-id=h] .dashboard-heatmap-item-btn').click();
			const modal = document.querySelector('.dashboard-modal-form');
			const key = modal.querySelector('input[required]');
			const before = core.Notice.messages.length;
			for (const options of [{ repeat: true }, { isComposing: true }]) {
				key.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ...options }));
			}
			await new Promise(resolve => setImmediate(resolve));
			assert.equal(core.Notice.messages.length, before);
			modal.querySelector('.mod-cta').click();
			await new Promise(resolve => setImmediate(resolve));
			assert.match(core.Notice.messages.at(-1), /3660/);
			assert.equal(app.modifyCount, 1);
			modal.querySelector('.chart-config-type-btn').click();
			modal.querySelector('.mod-cta').click();
			await new Promise(resolve => setImmediate(resolve));
			assert.equal(errors().length, 1);
			assert.equal(core.parse(home.text).columns[0].heatmapItems[0].days, 30);
			assert.match(home.text, /days: 10000000000000000000/);
			home.text = home.text.replace('days: 10000000000000000000', 'days: 53');
			await view.sync.refresh();
			assert.equal(errors().length, 0);
		} finally { await view.onClose(); }
	});

	await test('tracker reads existing numeric frontmatter and ignores missing days', () => {
		const today = new Date(); const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
		const app = new core.App([file('Diary/Diary_20261024.md', '', { date, fitness: 2 }), file('Other.md', '', { date, fitness: 4 })]);
		const points = core.readAllFrontmatterTrackerData(app, 'fitness', 7);
		assert.equal(points.at(-1).value, 3); assert.equal(points[0].value, null);
	});
}
