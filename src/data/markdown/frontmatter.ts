import { isMap, isSeq, isScalar, parseDocument } from 'yaml';
import type { Node, YAMLMap } from 'yaml';
import { frontmatterRange } from './blocks';

// 只修改工作台实际变更的字段。未知键、注释和未修改的值继续使用原 YAML 节点。
function field(node: Node, key: string): string | undefined {
	const value: unknown = isMap(node) ? node.get(key) : undefined;
	return typeof value === 'string' && value ? value : undefined;
}

// 先锁定原对象和未变化的完整条目，再匹配唯一业务键。禁止用新下标猜测同名项。
function associate(previous: Node[], next: Node[], key: string, origins?: number[]): number[] {
	const matches = next.map(() => -1);
	const available = new Set(previous.keys());
	const bind = (i: number, old: number) => {
		if (!available.delete(old)) throw new Error('Ambiguous YAML identity');
		matches[i] = old;
	};
	origins?.forEach((old, i) => { if (old >= 0) bind(i, old); });
	const unique = (identify: (node: Node) => string | undefined) => {
		const index = new Map<string, number>();
		for (const i of available) {
			const value = identify(previous[i]!);
			if (value) index.set(value, index.has(value) ? -1 : i);
		}
		const keys = next.map((node, i) => matches[i] === -1 ? identify(node) : undefined);
		const seen = new Set<string>();
		const repeated = new Set<string>();
		for (const value of keys) {
			if (!value) continue;
			if (seen.has(value)) repeated.add(value);
			seen.add(value);
		}
		keys.forEach((value, i) => {
			if (!value || repeated.has(value)) return;
			const old = index.get(value);
			if (old !== undefined && old >= 0) bind(i, old);
		});
	};
	unique(node => field(node, 'id'));
	unique(node => JSON.stringify(node));
	if (key === 'quickActions') {
		unique(node => JSON.stringify(['type', 'target', 'name'].map(k => field(node, k))));
		unique(node => JSON.stringify(['type', 'target'].map(k => field(node, k))));
	} else if (key === 'filters') unique(node => field(node, 'property'));
	else if (key === 'columns') unique(node => field(node, 'name'));
	// 工作台的分区改名只改一个名称，不改变位置。
	const unresolved = matches.indexOf(-1);
	if (key === 'columns' && previous.length === next.length && available.size === 1 && available.has(unresolved)) {
		bind(unresolved, unresolved);
	}
	if (available.size && matches.includes(-1) && (key === 'quickActions' || key === 'filters')) {
		const identity = key === 'filters' ? 'property' : 'target';
		const remaining = new Set(Array.from(available, i => field(previous[i]!, identity)));
		if (next.some((node, i) => matches[i] === -1 && remaining.has(field(node, identity)))) {
			throw new Error('Ambiguous YAML entry');
		}
	}
	return matches;
}

function patch(current: Node | null | undefined, before: Node | undefined, next: Node, key: string, origins?: number[]): Node {
	if (current && before && JSON.stringify(before) === JSON.stringify(next)) return current;
	if (isMap(current) && isMap(next)) {
		patchMap(current, isMap(before) ? before : undefined, next);
		return current;
	}
	if (key === 'images' && isSeq<Node>(current) && isSeq<Node>(next) && isSeq<Node>(before)
		&& current.items.length === next.items.length && before.items.length === next.items.length
		&& current.items.every(item => isScalar(item))) {
		current.items = next.items.map((item, i) => patch(current.items[i], before.items[i], item, key));
		return current;
	}
	if (isSeq<Node>(current) && isSeq<Node>(next) && next.items.every(item => isMap(item))) {
		const previous = isSeq<Node>(before) ? before.items : [];
		if (current.items.length !== previous.length) throw new Error('Unexpected YAML entries');
		// 分区定义在 YAML 中的排列可以和 Markdown 标题顺序不同。
		const raw = key === 'columns' ? previous.map((node, i) =>
			current.items.find(item => field(item, 'name') === field(node, 'name')) ?? current.items[i]!) : current.items;
		if (new Set(raw).size !== raw.length) throw new Error('Ambiguous column');
		const indexes = associate(previous, next.items, key, origins);
		current.items = next.items.map((item, i) => {
			const old = indexes[i]!;
			return old < 0 ? item : patch(raw[old], previous[old], item, key);
		});
		return current;
	}
	if (current) {
		next.comment = current.comment;
		next.commentBefore = current.commentBefore;
		if (current.anchor) next.anchor = current.anchor;
	}
	return next;
}

function patchMap(current: YAMLMap, before: YAMLMap | undefined, next: YAMLMap, origins?: number[]): void {
	for (const pair of before?.items ?? []) {
		if (isScalar(pair.key) && !next.has(pair.key.value)) current.delete(pair.key.value);
	}
	for (const pair of next.items) {
		if (!isScalar(pair.key) || !pair.value) continue;
		const key: unknown = pair.key.value;
		const old = before?.get(key, true) as Node | undefined;
		const value = pair.value as Node;
		if (old && JSON.stringify(old) === JSON.stringify(value)) continue;
		current.set(key, patch(current.get(key, true) as Node | undefined, old, value, String(key), key === 'quickActions' ? origins : undefined));
	}
}

export function updateHeader(source: string, before: string, next: string, eol: string, origins: number[]): string {
	if (!source) return next.replace(/\n/g, eol);
	const raw = frontmatterRange(source);
	const doc = parseDocument(raw.yaml, { intAsBigInt: true });
	if (!isMap(doc.contents) || doc.errors.length) throw new Error('Invalid dashboard header');
	const columns = doc.get('columns', true);
	let changed = false;
	if (isSeq(columns)) {
		for (const item of columns.items) {
			if (isMap(item) && item.get('type') === 'notes') {
				item.set('type', 'projects');
				changed = true;
			}
		}
	}
	if (doc.get('dashboard') !== true) {
		doc.set('dashboard', true);
		changed = true;
	}
	if (before === next && !changed) return source;
	const old = parseDocument(frontmatterRange(before).yaml);
	const fresh = parseDocument(frontmatterRange(next).yaml);
	if (!isMap(old.contents) || !isMap(fresh.contents) || fresh.errors.length) throw new Error('Invalid dashboard settings');
	if (doc.has('quickLinks') && !doc.has('quickActions') && !fresh.has('quickActions') && old.has('quickActions')) {
		doc.set('quickActions', []);
	}
	patchMap(doc.contents, old.contents, fresh.contents, origins);
	const text = doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n/g, eol);
	return source.slice(0, source.indexOf('---')) + '---' + eol + text + '---' + (source.endsWith('\r') ? '\r' : '');
}
