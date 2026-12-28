import { frontmatterRange, heading, splitBlocks } from '../markdown/blocks';

function split(text: string): string[] {
	const { raw, body } = frontmatterRange(text);
	const parts = splitBlocks(body, 2);
	parts[0] = raw + parts[0];
	return parts;
}

// 只合并分区内容。保留磁盘上的前言、换行和未参与本次保存的分区原文。
export function mergeSections(base: string, disk: string, local: string): string | null {
	const before = split(base);
	const incoming = split(disk);
	const edited = split(local);
	const count = before.length;
	if ([before, incoming, edited].some(parts => parts.length !== count)
		|| before[0] !== incoming[0] || before[0] !== edited[0]) return null;
	for (let i = 1; i < count; i++) {
		const name = heading(before[i]!);
		if (heading(incoming[i]!) !== name || heading(edited[i]!) !== name) return null;
		if (edited[i] === before[i]) continue;
		if (incoming[i] !== before[i]) return null;
		incoming[i] = edited[i]!;
	}
	return incoming.join('');
}
