import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { releaseNotes, checkCI, checkMetadata } from '../scripts/release.mjs';

const tag = '1.12.0';
const pkg = { name: 'reman-workspace', version: tag };
const data = {
	pkg, manifest: { id: pkg.name, name: '测试', author: '示例', description: '测试插件', isDesktopOnly: false, version: tag, minAppVersion: '1.8.7' },
	lock: { ...pkg, packages: { '': { ...pkg } } },
	versions: { '1.9.0': '1.7.0', '1.11.0': '1.8.7', '2.0.0': '2.0.0' },
	changelog: '# 变更\r\n## 未发布\r\n\r\n## 1.12.0（2024-02-29）\r\n- 改进\r\n## 1.2.0\r\n- 历史',
};

test('仅接受匹配的稳定标签、元数据和最低版本映射', () => {
	assert.equal(releaseNotes(tag, data), '- 改进');
	for (const wrong of [undefined, 'v1.12.0', '1.12.1', '01.12.0', '1.12.0-beta', '1.12.0+test']) {
		assert.throws(() => releaseNotes(wrong, data), /标签/);
	}
	for (const item of ['manifest', 'pkg', 'lock', 'root']) {
		const copy = structuredClone(data);
		(item === 'root' ? copy.lock.packages[''] : copy[item]).version = '1.1.0';
		assert.throws(() => releaseNotes(tag, copy));
	}
	for (const versions of [{}, { [tag]: '1.7.0' }]) {
		assert.throws(() => releaseNotes(tag, { ...data, versions }), /映射/);
	}
});

test('防止将未发布、历史、重复或空白说明用于草稿', () => {
	for (const changelog of ['', '## 未发布\n新内容\n## 1.12.0\n历史', '## 1.12.0\n',
		'## 1.12.00\n内容', '## 1.12.0\nA\n## 1.12.0\nB', '## 1.13.0\nB\n## 1.12.0\nA']) {
		assert.throws(() => releaseNotes(tag, { ...data, changelog }));
	}
});

test('只认同提交、同工作流、主分支的成功推送检查', () => {
	const run = { head_sha: 'abc', head_branch: 'main', event: 'push', path: '.github/workflows/lint.yml',
		status: 'completed', conclusion: 'success' };
	checkCI({ workflow_runs: [run] }, 'abc');
	assert.throws(() => checkCI({ workflow_runs: [] }, 'abc'));
	for (const patch of [{ head_sha: 'old' }, { event: 'workflow_dispatch' }, { head_branch: 'dev' },
		{ path: 'other.yml' }, { status: 'queued' }, { conclusion: 'failure' }]) {
		assert.throws(() => checkCI({ workflow_runs: [{ ...run, ...patch }, run] }, 'abc'));
	}
});

test('发布仅由数字标签触发，核对跟踪文件与差异后只创建草稿', () => {
	const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
	assert.deepEqual(workflow.on, { push: { tags: ['[0-9]+.[0-9]+.[0-9]+'] } });
	assert.equal(workflow.jobs.release.if, 'github.event.created && !github.event.deleted');
	const steps = workflow.jobs.release.steps;
	const commands = steps.map(s => s.run ?? '').join('\n');
	let last = -1;
	for (const text of ['node scripts/release.mjs "$GITHUB_REF_NAME"', 'head_sha=$sha', 'node scripts/release.mjs --ci "$sha"',
		'npm ci', 'npm test', 'npm run build', 'git ls-files --error-unmatch -- main.js manifest.json styles.css',
		'git diff --exit-code HEAD -- main.js manifest.json styles.css', 'gh release create']) {
		assert.ok(commands.indexOf(text) > last, text);
		last = commands.indexOf(text);
	}
	assert.ok(steps.at(-1).run.includes('commits/$GITHUB_REF'));
	assert.ok(steps.at(-1).run.includes('test "$remote" = "$(git rev-parse HEAD)"'));
	assert.match(steps.at(-1).run, /--verify-tag --draft/);
	assert.match(steps.at(-1).run, /main\.js manifest\.json styles\.css/);
});

test('来源证明使用 v4，只覆盖三个发布文件且不增加权限', () => {
	const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
	assert.deepEqual(workflow.permissions, {
		actions: 'read', contents: 'write', 'id-token': 'write', attestations: 'write',
	});
	const { steps, permissions } = workflow.jobs.release;
	assert.equal(permissions, undefined);
	const proofs = steps.filter(step => step.uses?.startsWith('actions/attest-build-provenance@'));
	assert.equal(proofs.length, 1);
	const [attest] = proofs;
	assert.equal(attest.uses, 'actions/attest-build-provenance@v4');
	assert.equal(attest.with['create-storage-record'], false);
	assert.deepEqual(attest.with['subject-path'].trim().split('\n'), ['main.js', 'manifest.json', 'styles.css']);
	const check = steps.findIndex(step => step.run?.includes('git diff --exit-code HEAD'));
	const proof = steps.indexOf(attest);
	const draft = steps.findIndex(step => step.run?.includes('gh release create'));
	assert.ok(check >= 0 && check < proof && proof < draft);
});

test('日常检查核对实际清单、锁文件和兼容映射', () => {
	const json = name => JSON.parse(readFileSync(name + '.json', 'utf8'));
	checkMetadata({ manifest: json('manifest'), versions: json('versions'), pkg: json('package'), lock: json('package-lock') });
	for (const patch of [{ name: '' }, { author: null }, { description: ' ' }, { isDesktopOnly: 'false' }]) {
		assert.throws(() => checkMetadata({ ...data, manifest: { ...data.manifest, ...patch } }));
	}
});

test('拒绝草稿标题、无效日期、较新历史版本、错位的未发布节及空说明', () => {
	for (const changelog of ['## 1.12.0 草稿\n内容', '## 1.12.0（2026-02-29）\n内容',
		'## 1.12.0（未定）\n内容', '## 1.12.0\n说明\n## 未发布\n其他', '## 未发布\n## 未发布\n## 1.12.0\n内容',
		'## 1.12.0\n说明\n## 1.13.0\n其他', '## 1.12.0\n### 新增\n<!-- 待填 -->']) {
		assert.throws(() => releaseNotes(tag, { ...data, changelog }), undefined, changelog);
	}
	assert.equal(releaseNotes(tag, { ...data, changelog: '## 1.12.0\n### 修改\n- 条目' }), '### 修改\n- 条目');
});

test('切回历史宿主时新增生效映射，要求不变时沿用最近映射，降版不写文件', t => {
	const cwd = mkdtempSync(join(tmpdir(), 'workspace-release-'));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const save = (name, data) => writeFileSync(join(cwd, name), JSON.stringify(data));
	const read = name => JSON.parse(readFileSync(join(cwd, name), 'utf8'));
	const bump = version => execFileSync(process.execPath, [resolve('scripts/version-bump.mjs')], {
		cwd, env: { ...process.env, npm_package_version: version }, stdio: 'pipe',
	});
	save('manifest.json', { version: '1.9.0', minAppVersion: '1.7.0' });
	save('versions.json', { '1.0.0': '1.7.0', '1.9.0': '1.8.7' });
	bump('1.10.0');
	bump('1.10.1');
	assert.throws(() => bump('1.9.0'));
	assert.throws(() => bump('bad'));
	assert.deepEqual(read('versions.json'), { '1.0.0': '1.7.0', '1.9.0': '1.8.7', '1.10.0': '1.7.0' });
	assert.equal(read('manifest.json').version, '1.10.1');
});
