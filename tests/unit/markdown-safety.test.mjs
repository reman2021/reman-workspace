import assert from 'node:assert/strict';
import { parse as yaml } from 'yaml';

export async function runMarkdownSafetyTests({ test, core, fixture, settings, file }) {
	const setup = async (raw = fixture) => {
		const home = file('Home.md', raw);
		const app = new core.App([home]);
		const sync = new core.SyncEngine(app, settings, 'backups');
		await sync.init();
		core.Notice.messages.length = 0;
		return { home, app, sync, adapter: app.vault.adapter };
	};
	const custom = fixture.replace('dashboard: true', 'dashboard: true\ntags: [keep] # 自定义\nextra: {status: active, externalId: 9876543210123456789}')
		.replace('  quote:', '  customFlag: true\n  quote:')
		.replace('    type: memo', '    type: memo\n    other: 34')
		.replace('      viewMode:', '      userOption: [one, two]\n      viewMode:')
		.replace('## Memo', '# 主页说明  \n\n~~~md\n## Example\n### Not a card\n~~~\n\n## Memo\n\n分区说明\n<!-- hello -->')
		.replace('See [[Learning/Learning.md]]', 'See [[Learning/Learning.md]]  \n\n  缩进\n\nid: literal\n- [ ] example')
		.replace('- [x] Finished', '自己的注释\n\n- [x] Finished\n\n~~~~\n## fake\n### fake\n- [ ] code\nid: x\n~~~~');

	await test('a task toggle updates only task lines, preserving custom YAML, introductions, fences, spacing, BOM and EOL', async () => {
		for (const raw of [custom, '\uFEFF' + custom.replace(/\r?\n/g, '\r\n')]) {
			const { home, sync, app } = await setup(raw);
			const data = sync.getData();
			assert.equal(data.columns.length, 5);
			assert.equal(data.columns[0].cards.length, 1);
			assert.equal(data.columns[0].cards[0].id, 'memo-1');
			assert.equal(data.columns[0].cards[0].tasks.length, 0);
			assert.equal(data.columns[1].cards[0].tasks.length, 2);
			assert.equal(core.serialize(data), raw);
			assert.equal(await sync.toggleTask('todo-1', 0, true), true);
			assert.equal(home.text, raw.replace('- [x] Finished', '- [x] Read [[Learning/Learning.md]]')
				.replace('- [ ] Read [[Learning/Learning.md]]', '- [x] Finished'));
			assert.ok([...app.backups.values()].includes(raw));
			sync.destroy();
		}
	});

	await test('old headings with blank lines and unrelated task formatting survive a single task edit', async () => {
		const raw = fixture.replace('### Current\nid: todo-1', '### Current\n\nid:  todo-1')
			.replace('- [x] Finished', '  - [X]   Finished  ');
		const { sync, home } = await setup(raw);
		assert.equal(await sync.editTask('todo-1', 0, 'Changed'), true);
		assert.equal(home.text, raw.replace('Read [[Learning/Learning.md]]', 'Changed'));
		assert.equal(await sync.toggleTask('todo-1', 1, false), true);
		assert.ok(home.text.includes('  - [ ]   Finished  '));
		sync.destroy();
	});

	await test('editing nested YAML keeps unknown fields, comments, section notes and quoted characters', async () => {
		const { home, sync } = await setup(custom.replace(/\r?\n/g, '\r\n'));
		const special = 'A: # "中文" \\folder\t\r\n---\nnext';
		assert.equal(await sync.updateBanner({ image: special, quote: special, quoteColor: special }), true);
		const config = sync.getData().columns[2].libraryConfig;
		assert.equal(await sync.updateLibraryConfig('Database', { ...config, sortBy: special, filters: [
			{ property: special, values: [special, 'a, b', 'true'] },
		] }), true);
		assert.equal(await sync.renameColumn('Memo', '记录: "A" # \\'), true);
		const fm = yaml(home.text.split(/\r?\n---\r?\n/)[0].slice(3));
		assert.deepEqual(fm.tags, ['keep']);
		assert.equal(fm.extra.status, 'active');
		assert.ok(home.text.includes('9876543210123456789'));
		assert.equal(fm.columns[0].other, 34);
		assert.equal(fm.banner.customFlag, true);
		for (const key of ['image', 'quote', 'quoteColor']) assert.equal(fm.banner[key], special);
		assert.deepEqual(fm.columns[2].library.userOption, ['one', 'two']);
		assert.equal(fm.columns[2].library.sortBy, special);
		assert.equal(fm.columns[2].library.filters[0].property, special);
		assert.deepEqual(fm.columns[2].library.filters[0].values, [special, 'a, b', 'true']);
		assert.ok(home.text.includes('# 自定义'));
		assert.ok(home.text.includes('分区说明'));
		assert.doesNotMatch(home.text, /(?<!\r)\n/);
		sync.destroy();
	});

	await test('memo structural text, literal escapes, multiline quotes and code fences roundtrip without creating cards', async () => {
		const { home, sync } = await setup();
		for (const body of ['id: todo-1', '### Extra\nid: memo-1', '- [ ] 示例', '## 新分区\n### 标题\n> 普通文字',
			'缩进  \n\n    代码\n\\### 原文\n\\id: test\ncolor: red\n- [x] done',
			['首行', '\x60\x60\x60md', '### heading', '## section', '> text', 'id: fake', '- [ ] todo', '\x60\x60\x60', '尾行'].join('\n')]) {
			const blockquote = '引言\n第二行';
			assert.equal(await sync.updateMemoCard('memo-1', { body, blockquote }), true, body);
			const data = core.parse(home.text);
			const card = data.columns[0].cards[0];
			assert.equal(data.columns.length, 5);
			assert.equal(data.columns[0].cards.length, 1);
			assert.equal(card.id, 'memo-1');
			assert.equal(card.body, body);
			assert.equal(card.blockquote, blockquote);
			assert.deepEqual(card.tasks, []);
			assert.equal(core.serialize(data), home.text);
		}
		const previous = home.text;
		assert.equal(await sync.updateMemoCard('memo-1', { body: '~~~md\n### open', blockquote: '' }), false);
		assert.equal(await sync.updateCard('memo-1', { coverImage: 'file\narchived: true' }), false);
		assert.equal(home.text, previous);
		sync.destroy();
	});

	await test('literal alarm suffix survives real reminder changes and external merges ignore fenced headings', async () => {
		const { sync, home } = await setup(custom);
		home.text = home.text.replace('### Ideas', '### Changed outside');
		const text = '例子 ⏰ 2026-12-25 10:00';
		assert.equal(await sync.editTask('todo-1', 0, text), true);
		assert.match(home.text, /### Changed outside/);
		for (const reminder of [undefined, '2026-12-26 18:10', undefined]) {
			assert.equal(await sync.editTaskReminder('todo-1', 0, reminder), true);
			assert.deepEqual(core.parse(home.text).columns[1].cards[0].tasks[0], { checked: false, text, reminder });
		}
		sync.destroy();
	});

	await test('backup rotation keeps exactly five recent originals even in one millisecond and ignores other files', async () => {
		const { sync, app, home } = await setup();
		const originals = [];
		const unrelated = ['backups/dashboard-manual.md', 'old/dashboard-2021-01-01T00-00-00-000Z.md', 'backups/dashboard-x/note.md'];
		for (const path of unrelated) app.backups.set(path, 'keep');
		const now = Date.now;
		try {
			Date.now = () => 1750000000000;
			for (let i = 0; i < 9; i++) {
				originals.push(home.text);
				assert.equal(await sync.editTask('todo-1', 0, 'v' + i), true);
			}
		} finally { Date.now = now; }
		const paths = [...app.backups.keys()].filter(path => path !== 'backups' && !unrelated.includes(path)).sort();
		assert.deepEqual(paths.map(path => app.backups.get(path)), originals.slice(-5));
		for (const path of unrelated) assert.equal(app.backups.get(path), 'keep');
		sync.destroy();
	});

	await test('failed backups warn once for ordinary edits, block destructive and structural writes, and recover', async () => {
		const { sync, home, adapter } = await setup();
		const write = adapter.write;
		adapter.write = async () => { throw new Error('full'); };
		assert.equal(await sync.editTask('todo-1', 0, 'keep me'), true);
		assert.equal(await sync.toggleTask('todo-1', 1, false), true);
		assert.equal(core.Notice.messages.length, 1);
		assert.match(core.Notice.messages[0], /备份.*仍尝试保存/);
		const before = home.text;
		assert.equal(await sync.deleteCard('memo-1'), false);
		assert.equal(await sync.deleteTask('todo-1', 0), false);
		assert.equal(await sync.renameColumn('Memo', 'Renamed'), false);
		assert.equal(await sync.replaceData(core.parse(fixture)), false);
		assert.match(core.Notice.messages.at(-1), /操作已停止/);
		adapter.write = async path => write(path, 'truncated');
		assert.equal(await sync.deleteCard('memo-1'), false);
		assert.equal(home.text, before);
		adapter.write = write;
		assert.equal(await sync.deleteCard('memo-1'), true);
		assert.doesNotMatch(home.text, /id: memo-1/);
		sync.destroy();
	});

	await test('cleanup failure is distinguishable from backup failure and leaves a verified original', async () => {
		const { sync, app, adapter } = await setup();
		adapter.list = async () => { throw new Error('cleanup'); };
		assert.equal(await sync.deleteCard('memo-1'), true);
		assert.ok([...app.backups.values()].includes(fixture));
		assert.match(core.Notice.messages.at(-1), /旧备份清理失败/);
		sync.destroy();
	});
}
