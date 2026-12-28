/** 只接受库内相对路径，保留笔记名的大小写和中间的空格。 */
export function markdownPath(value: string): string | undefined {
	const raw = value.trim().replace(/\\/g, '/');
	if (!raw || /[:*?"<>|\r\n]/.test(raw) || raw.split('/').some(part =>
		!part || part.startsWith('.') || part.endsWith('.') || part !== part.trim())) return;
	return /\.md$/i.test(raw) ? raw : raw + '.md';
}
