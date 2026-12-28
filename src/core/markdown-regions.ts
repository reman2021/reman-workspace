// 每次顺序扫描创建独立状态。保留原字符串和偏移，写回时与读取共用边界。
export function markdownRegions(frontmatter = false) {
	let first = true;
	let yaml = false;
	let fence = '';
	let comment = '';
	const list: number[] = [];
	function skip(raw: string): boolean {
		const line = first ? raw.replace(/^\uFEFF/, '') : raw;
		if (first) {
			first = false;
			if (frontmatter && /^---[ \t]*$/.test(line)) {
				yaml = true;
				return true;
			}
		}
		if (yaml) {
			if (/^(---|\.\.\.)[ \t]*$/.test(line)) yaml = false;
			return true;
		}
		const text = line.trimStart();
		const indent = line.slice(0, line.length - text.length).replace(/\t/g, '    ').length;
		if (fence) {
			if (text.startsWith(fence) && [...text.trimEnd()].every(ch => ch === fence[0])) fence = '';
			return true;
		}
		if (!comment && text) {
			while (list.length && indent < list[list.length - 1]!) list.pop();
			if (indent >= (list[list.length - 1] ?? 0) + 4) return true;
			const open = /^(\x60{3,}|~{3,})(.*)$/.exec(text);
			if (open && !(open[1]![0] === '\x60' && open[2]!.includes('\x60'))) {
				fence = open[1]!;
				return true;
			}
			const marker = /^(?:[-+*]|\d+[.)])\s/.exec(text);
			if (marker) list.push(indent + marker[0].length);
		}
		const hidden = !!comment || /^(?:<!--|%%)/.test(text);
		// 行内代码、反斜线转义中的标记不打开注释。
		const tokens = /\\.|(\x60+).*?\1|<!--|-->|%%/g;
		for (const token of line.matchAll(tokens)) {
			if (comment) {
				if (token[0] === comment) comment = '';
			} else if (token[0] === '<!--') comment = '-->';
			else if (token[0] === '%%') comment = '%%';
		}
		return hidden;
	}
	return { skip, incomplete: () => !!(yaml || fence || comment) };
}
