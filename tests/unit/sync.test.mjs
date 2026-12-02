import assert from 'node:assert/strict';

export async function runSyncTests(context) {
	const { test, core, fixture, file, settings } = context;
	await test('save queue, Todo edit/reorder, archive/restore and backups preserve legacy data', async () => {
		const home = file('Home.md', fixture), app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups'); await sync.init();
		await sync.editTask('todo-1', 0, 'Edited'); await sync.reorderTask('todo-1', 0, 1); await sync.archiveCard('todo-1'); await sync.restoreCard('todo-1');
		await sync.writeQueue;
		const data = core.parse(home.text); assert.equal(data.columns[1].cards[0].tasks[1].text, 'Edited'); assert.equal(data.columns[1].cards[0].archived, false);
		assert.ok(home.text.includes('custom: keep this exact field')); assert.ok(app.backups.size > 0); assert.ok(app.backups.size <= 6);
		sync.destroy(); assert.equal(app.vault.count(), 0);
	});

	await test('sync emits scoped updates and silently persists local database controls', async () => {
		const home = file('Home.md', fixture), app = new core.App([home]);
		const updates = [];
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups');
		sync.onDataUpdate((_data, update) => updates.push(update)); await sync.init();
		const database = sync.getData().columns.find(column => column.name === 'Database');
		const writes = app.modifyCount;
		await sync.updateLibraryConfig('Database', { ...database.libraryConfig, viewMode: 'grid' }, false);
		assert.equal(updates.length, 1); assert.equal(app.modifyCount, writes + 1);
		await sync.addCard('Memo');
		assert.deepEqual(updates.at(-1), { scope: 'columns', columnNames: ['Memo'] });
		sync.destroy();
	});

	await test('Memo cards reorder within one section while hidden cards keep their slots', async () => {
		const markdown = `---
dashboard: true
columns:
  - name: Memos
    color: "#f59e0b"
    type: memo
  - name: Other Memos
    color: "#f59e0b"
    type: memo
---

## Memos

### First
id: memo-first
First body

### Legacy weather
id: legacy-weather
type: weather
lat: 31.23
lon: 121.47
city: "Nanjing"
Keep this exact block.

### Second
id: memo-second
Second body

### Third
id: memo-third
Third body

## Other Memos

### Other
id: memo-other
Other body
`;
		const weatherBlock = markdown.slice(markdown.indexOf('### Legacy weather'), markdown.indexOf('### Second')).trim();
		const home = file('Home.md', markdown), app = new core.App([home]);
		const updates = [];
		const sync = new core.SyncEngine(app, settings, '.obsidian/plugins/reman-workspace/backups');
		sync.onDataUpdate((_data, update) => updates.push(update));
		await sync.init(); updates.length = 0;
		const initialWrites = app.modifyCount;

		await sync.reorderCard('Memos', 'memo-first', 'memo-second', 'before');
		await sync.reorderCard('Other Memos', 'memo-first', 'memo-other', 'after');
		await sync.reorderCard('Memos', 'memo-first', 'memo-other', 'after');
		await sync.reorderCard('Memos', 'missing', 'memo-second', 'after');
		assert.equal(app.modifyCount, initialWrites);
		assert.deepEqual(updates, []);

		await sync.reorderCard('Memos', 'memo-first', 'memo-second', 'after');
		assert.deepEqual(sync.getData().columns[0].cards.map(card => card.id), ['memo-second', 'legacy-weather', 'memo-first', 'memo-third']);
		assert.equal(sync.getData().columns[0].cards[1].legacyMarkdown.trim(), weatherBlock);
		assert.deepEqual(sync.getData().columns[1].cards.map(card => card.id), ['memo-other']);

		await sync.reorderCard('Memos', 'memo-third', 'memo-second', 'before');
		await sync.writeQueue;
		assert.deepEqual(sync.getData().columns[0].cards.map(card => card.id), ['memo-third', 'legacy-weather', 'memo-second', 'memo-first']);
		assert.deepEqual(updates, [
			{ scope: 'columns', columnNames: ['Memos'] },
			{ scope: 'columns', columnNames: ['Memos'] },
		]);
		assert.equal(app.modifyCount, initialWrites + 2);
		assert.ok(home.text.includes(weatherBlock));
		assert.deepEqual(core.parse(home.text).columns[0].cards.map(card => card.id), ['memo-third', 'legacy-weather', 'memo-second', 'memo-first']);
		sync.destroy();
	});
}
