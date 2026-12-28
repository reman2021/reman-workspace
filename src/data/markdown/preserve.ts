import { mapDocPaths, parseDocPaths } from '../../core/project-links';
import { formatTasks, taskBlocks } from './task-blocks';
import type { DashboardCard, DashboardData } from '../../core/types';
import { afterHeading, cardLines, frontmatterRange, heading, metadataLine, splitBlocks } from './blocks';
import { updateHeader } from './frontmatter';

function cardParts(raw: string) {
	const { padding, lines } = cardLines(afterHeading(raw));
	const fields = new Map<string, string>();
	let i = 0;
	for (; i < lines.length; i++) {
		const pair = metadataLine(lines[i]!);
		if (!pair) break;
		fields.set(pair[0], lines[i]!);
	}
	return { padding, title: raw.split(/\r?\n/, 1)[0]!, fields, lines: lines.slice(i) };
}

function patchTasks(lines: string[], card: DashboardCard): string[] {
	const { blocks, incomplete } = taskBlocks(lines);
	if (incomplete) throw new Error('Unclosed task content');
	const groups = formatTasks(card.tasks);
	let index = 0;
	const result: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		const block = blocks.get(i);
		if (!block) {
			result.push(lines[i]!);
			continue;
		}
		result.push(...(groups[index++] ?? []));
		i = block.end - 1;
	}
	if (index < groups.length) {
		while (result.length && !result[result.length - 1]) result.pop();
		for (const group of groups.slice(index)) result.push(...group);
		result.push('');
	}
	return result;
}

// 仅替换关联目标时，直接在原文逐行应用映射，保留卡片其他位置的空行和转义。
function patchLinks(lines: string[], before: string, after: string): string[] | undefined {
	const paths = parseDocPaths(after);
	let position = 0;
	if (mapDocPaths(before, path => paths[position++] ?? path) !== after || position !== paths.length) return;
	const originals = parseDocPaths(before);
	position = 0;
	const patched = mapDocPaths(lines.join('\n'), path => {
		if (originals[position] !== path) throw new Error('Unexpected project link');
		return paths[position++]!;
	});
	if (position !== paths.length) throw new Error('Missing project link');
	return patched.split('\n');
}

function updateCard(raw: string, oldText: string, newText: string, old: DashboardCard, card: DashboardCard, eol: string): string {
	if (card.legacyMarkdown) return raw;
	const current = cardParts(raw);
	if (oldText.trimEnd() === newText.trimEnd() && current.fields.has('id')) return raw;
	const before = cardParts(oldText);
	const next = cardParts(newText);
	for (const key of before.fields.keys()) if (!next.fields.has(key)) current.fields.delete(key);
	for (const [key, line] of next.fields) {
		if ((key === 'id' && !current.fields.has(key)) || line !== before.fields.get(key)) current.fields.set(key, line);
	}
	let lines = current.lines;
	if (card.body !== old.body || card.blockquote !== old.blockquote) {
		const links = card.blockquote === old.blockquote && !card.tasks.length && !old.tasks.length
			? patchLinks(lines, old.body, card.body) : undefined;
		lines = links ?? next.lines;
	} else if (JSON.stringify(card.tasks) !== JSON.stringify(old.tasks)) {
		lines = patchTasks(lines, card);
	}
	const title = old.title === card.title ? current.title : next.title;
	return [title, ...current.padding, ...current.fields.values(), ...lines].join(eol);
}

function joinBlocks(blocks: string[], eol: string): string {
	let result = '';
	for (const block of blocks) {
		if (result && !result.endsWith('\n')) result += eol;
		result += block;
	}
	return result;
}

// 以原分区和卡片为单位复用原文。卡片按 ID 对应，分区改名时回退到原位置。
export function preserveMarkdown(source: string, previous: DashboardData, before: string, data: DashboardData, next: string, origins: number[]): string {
	const original = frontmatterRange(source);
	const old = frontmatterRange(before);
	const fresh = frontmatterRange(next);
	const eol = source.includes('\r\n') ? '\r\n' : '\n';
	const header = updateHeader(original.raw, old.raw, fresh.raw, eol, origins);
	const [intro, ...sections] = splitBlocks(original.body, 2);
	const oldSections = splitBlocks(old.body, 2).slice(1);
	const nextSections = splitBlocks(fresh.body, 2).slice(1);
	if (nextSections.length !== data.columns.length) throw new Error('Unexpected Markdown section');
	const body = data.columns.map((column, index) => {
		const block = nextSections[index]!;
		let pos = previous.columns.findIndex(col => col.name === column.name);
		if (pos < 0 && data.columns.length === previous.columns.length) pos = index;
		const section = sections[pos];
		if (!section) return block.replace(/\r?\n/g, eol);
		const [prefix, ...cards] = splitBlocks(section, 3);
		const oldCards = splitBlocks(oldSections[pos]!, 3).slice(1);
		const [title, ...newCards] = splitBlocks(block, 3);
		if (newCards.length !== column.cards.length) throw new Error('Unexpected Markdown card');
		const byId = new Map(previous.columns[pos]!.cards.map((card, i) => [card.id, { card, i }]));
		const parts = [heading(section) === column.name ? prefix! : prefix!.replace(/^## .*/, () => title!.split('\n', 1)[0]!)];
		for (const [i, card] of column.cards.entries()) {
			const entry = byId.get(card.id);
			const target = newCards[i]!;
			parts.push(entry
				? updateCard(cards[entry.i]!, oldCards[entry.i]!, target, entry.card, card, eol)
				: target.replace(/\r?\n/g, eol));
		}
		return joinBlocks(parts, eol);
	});
	return joinBlocks([header + intro!, ...body], eol);
}
