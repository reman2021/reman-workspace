import assert from 'node:assert/strict';

export async function runLibraryTests(context) {
	const { test, core, fixture, file } = context;
	await test('10k notes share one index across sections and only recheck changed paths', () => {
		const notes = Array.from({ length: 10000 }, (_, i) => file('Data/n' + i + '.md', '', { rank: i, active: i % 2 === 0 }));
		const app = new core.App(notes);
		const byPath = new Map(notes.map(note => [note.path, note]));
		let scans = 0;
		let reads = 0;
		app.vault.getMarkdownFiles = () => { scans++; return notes; };
		app.vault.getFileByPath = path => byPath.get(path) ?? null;
		app.metadataCache.getFileCache = note => { reads++; return { frontmatter: note.frontmatter }; };
		const index = new core.MarkdownIndex(app);
		const queries = [new core.LibraryQuery(index), new core.LibraryQuery(index)];
		const config = { filters: [{ property: 'active', values: ['true'] }], sortBy: 'rank', sortDesc: true };
		const start = performance.now();
		index.recent(10);
		for (const query of queries) assert.equal(query.run(config).length, 5000);
		const initial = performance.now();
		assert.deepEqual([scans, reads], [1, 10000]);
		for (let i = 1; i < 200; i += 2) {
			const paths = new Set([notes[i].path]);
			index.update(paths);
			for (const query of queries) assert.equal(query.run(config, '', paths)[0].frontmatter.rank, 9998);
		}
		const end = performance.now();
		assert.deepEqual([scans, reads, ...queries.map(query => query.revision)], [1, 10100, 1, 1]);
		console.log('10k notes / 2 queries: initial ' + (initial - start).toFixed(1) + ' ms, 100 unrelated changes ' + (end - initial).toFixed(1) + ' ms');
		notes[3].frontmatter = { rank: 11111, active: true };
		notes[3].stat.mtime += 900000;
		notes[2].frontmatter.active = false;
		notes[4].frontmatter.rank = 12345;
		const paths = new Set([notes[2].path, notes[3].path, notes[4].path]);
		index.update(paths);
		for (const query of queries) {
			const rows = query.run(config, '', paths);
			assert.equal(rows.length, 5000);
			assert.deepEqual(rows.slice(0, 3).map(row => row.frontmatter.rank), [12345, 11111, 9998]);
			assert.deepEqual(query.run(config, 'data/n1111').map(row => row.path), []);
			assert.equal(query.run({ ...config, sortDesc: false })[0].frontmatter.rank, 0);
		}
		assert.equal(index.recent(10)[0].file, notes[3]);
		assert.deepEqual([scans, reads], [1, 10103]);
	});
	await test('folder suffixes and sorted results stay correct through rename, deletion, hidden files and replacement', () => {
		const paths = ['中文.md', 'X/中文.md', 'A/X/中文.md', 'B/X/中文.md', 'C/中文.md', '.hidden/中文.md', 'Y/唯一.md'];
		const app = new core.App(paths.map(path => file(path)));
		const index = new core.MarkdownIndex(app);
		const query = new core.LibraryQuery(index);
		const config = { filters: [], sortBy: 'name', sortDesc: false };
		const refresh = (...changed) => {
			index.update(new Set(changed));
			const rows = query.run(config, '', new Set(changed));
			return Object.fromEntries(rows.map(row => [row.path, query.folder(row)]));
		};
		assert.deepEqual(refresh(), { '中文.md': '/', 'X/中文.md': '/X', 'A/X/中文.md': 'A/X', 'B/X/中文.md': 'B/X', 'C/中文.md': 'C', 'Y/唯一.md': '' });
		app.files[2].path = 'A/Y/不同.md';
		app.files.splice(3, 1);
		const names = refresh('A/X/中文.md', 'A/Y/不同.md', 'B/X/中文.md');
		assert.equal(names['X/中文.md'], 'X');
		assert.equal(names['A/Y/不同.md'], '');
		assert.equal(Object.keys(names).length, 5);
		app.files[0] = file('中文.md');
		refresh('中文.md');
		assert.equal(query.run(config).find(row => row.path === '中文.md').file, app.files[0]);
	});
	await test('a large batch preserves order, eligibility and recent results after moves, additions and removals', () => {
		const files = Array.from({ length: 150 }, (_, i) => file('F/' + i + '.md', '', { score: i }));
		const app = new core.App(files);
		const index = new core.MarkdownIndex(app);
		const query = new core.LibraryQuery(index);
		const config = { filters: [{ property: 'path', values: ['F/'] }], sortBy: 'score', sortDesc: true };
		index.recent(10);
		query.run(config);
		const removed = files.splice(0, 10);
		const changes = new Set(removed.map(note => note.path));
		for (let i = 0; i < 60; i++) {
			const note = files[i];
			changes.add(note.path);
			if (i % 2) note.path = 'G/' + note.name;
			note.stat.mtime += (i + 1) * 100000;
			note.frontmatter.score += 200;
			changes.add(note.path);
		}
		files.push(file('F/new.md', '', { score: 310 }));
		changes.add('F/new.md');
		index.update(changes);
		const actual = query.run(config, '', changes).map(row => row.path);
		const full = new core.LibraryQuery(new core.MarkdownIndex(app)).run(config).map(row => row.path);
		assert.deepEqual(actual, full);
		assert.equal(index.recent(1)[0].file, files[59]);
	});
	await test('column config ignores temporary dates and reuses candidate data while typing', () => {
		const app = new core.App([file('A.md', '', { custom: 'one' }), file('B.md', '', { other: 'two' })]);
		let reads = 0;
		const read = app.metadataCache.getFileCache;
		app.metadataCache.getFileCache = note => { reads++; return read(note); };
		const config = { filters: [], viewMode: 'table', sortBy: 'modified', sortDesc: true, tableColumns: ['custom'],
			quickDateFilter: { property: 'created', start: '1900-01-01', end: '1900-01-02' } };
		let saved;
		const modal = new core.LibraryConfigModal(app, config, value => { saved = value; });
		modal.open();
		const search = modal.contentEl.querySelector('.dashboard-library-table-column-search');
		for (const term of ['c', 'cu', '']) {
			search.value = term;
			search.dispatchEvent(new Event('input'));
		}
		assert.equal(reads, 2);
		modal.contentEl.querySelector('.mod-cta').click();
		assert.deepEqual(saved.tableColumns, ['custom']);
	});
	await test('date and datetime properties validate calendar days and local time without converting text', () => {
		const parse = core.propertyInput;
		for (const before of [undefined, null, '2024-02-29']) {
			assert.equal(parse('2000-02-29', before, 'date'), '2000-02-29');
			for (const invalid of ['0000-01-01', '1900-02-29', '2026-02-29', '2024-04-31', '24-3-1', '2024-12-01T12:00']) {
				assert.equal(parse(invalid, before, 'date'), undefined);
			}
			for (const time of ['00:00', '09:30:00', '23:59:59']) {
				const value = '2028-02-29T' + time;
				assert.equal(parse(value, before, 'datetime'), value);
			}
			for (const invalid of ['2026-02-29T00:00', '2026-01-02', ...['24:00', '17:60', '00:00:60', '12:34Z', '02:00+08:00'].map(time => '2026-01-02T' + time)]) {
				assert.equal(parse(invalid, before, 'datetime'), undefined);
			}
			assert.equal(parse('', before, 'datetime'), null);
		}
		assert.equal(parse('2025-02-29', '2024-02-29', 'text'), '2025-02-29');
		assert.equal(parse('2025-01-01', [1], 'date'), undefined);
	});
	await test('database config offers explicit frontmatter properties and preserves filters', () => {
		const app = new core.App([file('Learning/Course.md', '', { tags: ['Course'], type: 'Control', completed: 2, total: 5 })]);
		let saved; const config = core.parse(fixture).columns[2].libraryConfig;
		const modal = new core.LibraryConfigModal(app, config, value => { saved = value; }); modal.open();
		const filterSelect = modal.contentEl.querySelector('.dashboard-library-filter-config select'); assert.ok([...filterSelect.options].some(option => option.value === 'completed')); assert.ok(![...filterSelect.options].some(option => option.value === 'modified'));
		[...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === '保存').click(); assert.deepEqual(saved.filters, JSON.parse(JSON.stringify(config.filters)));
		assert.equal(Object.hasOwn(saved, 'tableColumns'), false);
	});

	await test('database filter editor stays collapsed, searches values and preserves selections', () => {
		const app = new core.App([
			file('A.md', '', { type: 'Control' }),
			file('B.md', '', { type: 'Planning' }),
			file('C.md', '', { type: 'Reference' }),
		]);
		let saved;
		const config = { filters: [{ property: 'type', values: ['Control'] }], viewMode: 'grid', sortBy: 'modified', sortDesc: true };
		const modal = new core.LibraryConfigModal(app, config, value => { saved = value; }); modal.open();
		assert.equal(modal.contentEl.querySelector('.dashboard-library-filter-config-body'), null);
		modal.contentEl.querySelector('.dashboard-library-filter-config-summary').click();
		const search = modal.contentEl.querySelector('.dashboard-library-filter-config-search');
		search.value = 'plan'; search.dispatchEvent(new Event('input'));
		const labels = [...modal.contentEl.querySelectorAll('.dashboard-library-filter-config-value')];
		assert.deepEqual(labels.map(label => label.textContent), ['Planning']);
		labels[0].querySelector('input').click();
		[...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === '保存').click();
		assert.deepEqual(saved.filters[0].values.sort(), ['Control', 'Planning']);
	});

	await test('table column editor uses matching properties and persists selection order only after interaction', () => {
		const app = new core.App([
			file('Control.md', '', { type: 'Control', status: 'active' }),
			file('Planning.md', '', { type: 'Planning', priority: 2 }),
			file('Outside.md', '', { kind: 'Other', secret: 'hidden' }),
		]);
		let saved;
		const config = { filters: [{ property: 'type', values: ['Control'] }], viewMode: 'table', sortBy: 'modified', sortDesc: true };
		const modal = new core.LibraryConfigModal(app, config, value => { saved = value; }); modal.open();
		const editor = modal.contentEl.querySelector('.dashboard-library-table-column-editor');
		assert.equal(editor.open, false);
		assert.ok(modal.contentEl.querySelector('.dashboard-library-filter-editor').compareDocumentPosition(editor) & 4);
		editor.querySelector('summary').click(); assert.equal(editor.open, true);
		assert.equal(modal.contentEl.querySelector('.dashboard-library-table-column-fixed'), null);
		const listed = () => [...modal.contentEl.querySelectorAll('.dashboard-library-table-column-row')].map(row => row.dataset.tableColumn);
		assert.deepEqual(listed(), ['modified', 'type', 'status']);
		assert.ok(!listed().includes('secret')); assert.ok(!listed().includes('priority'));

		modal.contentEl.querySelector('.dashboard-library-filter-config-summary').click();
		const planning = [...modal.contentEl.querySelectorAll('.dashboard-library-filter-config-value')].find(label => label.textContent === 'Planning');
		planning.querySelector('input').click();
		assert.ok(listed().includes('priority')); assert.ok(!listed().includes('secret'));

		const search = modal.contentEl.querySelector('.dashboard-library-table-column-search');
		search.value = 'sta'; search.dispatchEvent(new Event('input'));
		assert.deepEqual(listed(), ['status']);
		search.value = ''; search.dispatchEvent(new Event('input'));
		modal.contentEl.querySelector('[data-table-column="modified"] input').click();
		modal.contentEl.querySelector('[data-table-column="priority"] [data-direction="up"]').click();
		modal.contentEl.querySelector('[data-table-column="priority"] [data-direction="up"]').click();
		const control = [...modal.contentEl.querySelectorAll('.dashboard-library-filter-config-value')].find(label => label.textContent === 'Control');
		control.querySelector('input').click();
		assert.ok(!listed().includes('status'));
		[...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === '保存').click();
		assert.deepEqual(saved.tableColumns, ['priority', 'type']);
	});

	await test('table column editor removes configured properties that no longer match any note', () => {
		const app = new core.App([file('Control.md', '', { type: 'Control', status: 'active' })]);
		let saved;
		const config = { filters: [{ property: 'type', values: ['Control'] }], viewMode: 'table', sortBy: 'modified', sortDesc: true, tableColumns: ['legacy', 'status'] };
		const modal = new core.LibraryConfigModal(app, config, value => { saved = value; }); modal.open();
		assert.equal(modal.contentEl.querySelector('[data-table-column="legacy"]'), null);
		[...modal.contentEl.querySelectorAll('button')].find(button => button.textContent === '保存').click();
		assert.deepEqual(saved.tableColumns, ['status']);
	});
}
