import { markdownRegions } from '../../core/markdown-regions';

// 源文本保留换行及前导空白。解析、局部写入和冲突合并使用同一组结构边界。
export function frontmatterRange(text: string) {
	const trimmed = text.trimStart();
	const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(trimmed);
	const raw = header?.index === 0 ? text.slice(0, text.length - trimmed.length + header[0].length) : '';
	return { raw, yaml: raw ? header![1]! : '', body: text.slice(raw.length) };
}

export function fenceTracker(): (line: string) => boolean {
	return markdownRegions().skip;
}

export function splitBlocks(text: string, level: 2 | 3): string[] {
	const inside = fenceTracker();
	const prefix = '#'.repeat(level) + ' ';
	const blocks: string[] = [];
	let start = 0;
	for (const line of text.matchAll(/^(.+)$/gm)) {
		if (inside(line[0]) || !line[0].startsWith(prefix) || !line[0].slice(prefix.length).trim()) continue;
		blocks.push(text.slice(start, line.index));
		start = line.index;
	}
	blocks.push(text.slice(start));
	return blocks;
}

export function heading(block: string): string {
	return block.split('\n', 1)[0]!.replace(/^#{2,3} /, '').trim();
}

export function afterHeading(block: string): string {
	const end = block.indexOf('\n');
	return end < 0 ? '' : block.slice(end + 1);
}

export const metadataKeys = new Set(['id', 'link', 'progress', 'due', 'streak', 'type', 'color', 'cover', 'archived', 'archivedAt', 'width', 'size', 'lat', 'lon', 'city', 'track', 'days', 'cols', 'rows', 'gcol', 'grow', 'style']);

export function metadataLine(line: string): [string, string] | null {
	const match = /^(\w+):[ \t]*(.+)$/.exec(line.trim());
	return match && metadataKeys.has(match[1]!) ? [match[1]!, match[2]!] : null;
}

// 兼容旧卡片在标题和第一条元数据之间的空行，字段后的空行仍为正文边界。
export function cardLines(body: string) {
	const lines = body.split(/\r?\n/);
	const first = lines.findIndex(line => line.trim() !== '');
	const padding = first > 0 && metadataLine(lines[first]!) ? lines.splice(0, first) : [];
	return { padding, lines };
}

export const taskPattern = /^- \[([ xX])\]\s*(.+)$/;
export const reminderPattern = /⏰\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s*$/;

// 在正文里使用 Markdown 反斜线转义。代码围栏内无需转义。
function reserved(line: string): boolean {
	const plain = line.replace(/^\\+/, '');
	return /^#{2,3} |^> /.test(plain) || taskPattern.test(plain.trim()) || !!metadataLine(plain);
}

export function encodeBody(body: string): string {
	const inside = fenceTracker();
	return body.split('\n').map(line => !inside(line) && reserved(line) ? '\\' + line : line).join('\n');
}

export function decodeBodyLine(line: string): string {
	return line.startsWith('\\') && reserved(line) ? line.slice(1) : line;
}
