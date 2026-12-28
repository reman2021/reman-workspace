import { markdownRegions } from './markdown-regions';

function isLink(line: string): boolean {
	const text = line.trim();
	return text.length > 4 && text.lastIndexOf('[[') === 0 && text.indexOf(']]') === text.length - 2;
}

export function parseDocPaths(body: string): string[] {
	const { skip } = markdownRegions();
	return body.split('\n').filter(line => !skip(line) && isLink(line)).map(line => line.trim().slice(2, -2));
}

export function mapDocPaths(body: string, replace: (path: string) => string): string {
	const { skip } = markdownRegions();
	return body.split('\n').map(line => {
		if (skip(line) || !isLink(line)) return line;
		const path = line.trim().slice(2, -2);
		return line.replace('[[' + path + ']]', () => '[[' + replace(path) + ']]');
	}).join('\n');
}

// 只改独占一行的关联链接。其他正文（包括行内双链）保持原有顺序。
export function withDocPaths(body: string, paths: string[]): string {
	const { skip } = markdownRegions();
	let next = 0;
	const lines: string[] = [];
	for (const line of body ? body.split('\n') : []) {
		if (skip(line) || !isLink(line)) lines.push(line);
		else if (next < paths.length) lines.push('[[' + paths[next++] + ']]');
	}
	for (const path of paths.slice(next)) lines.push('[[' + path + ']]');
	return lines.join('\n');
}
