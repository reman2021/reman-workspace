import { type App, TFile } from 'obsidian';

// 文件浏览器拖放没有公开的类型声明。只接受宿主提供的文件对象，不解析剪贴文本或本机路径。
export function draggedFiles(app: App): TFile[] | undefined {
	const drag = (app as App & { dragManager?: { draggable?: { type?: string; file?: unknown; files?: unknown } } }).dragManager?.draggable;
	const files = drag?.type === 'file' ? [drag.file] : drag?.type === 'files' ? drag.files : undefined;
	if (!Array.isArray(files) || !files.length || !files.every(file => file instanceof TFile)) return;
	return files;
}

interface CommandRegistry {
	commands: Record<string, { name?: string }>;
	executeCommandById(id: string): boolean;
}

/** Obsidian command enumeration is not exposed by the public typings. */
export function getCommands(app: App): CommandRegistry | undefined {
	return (app as App & { commands?: CommandRegistry }).commands;
}

export function searchCommands(app: App, query: string) {
	const q = query.toLowerCase().trim();
	if (!q) return [];
	return Object.entries(getCommands(app)?.commands ?? {})
		.map(([id, cmd]) => ({ id, name: cmd.name ?? id }))
		.filter(entry => entry.name.toLowerCase().includes(q) || entry.id.toLowerCase().includes(q))
		.sort((a, b) => a.name.localeCompare(b.name))
		.slice(0, 30);
}

// 日期在 frontmatter 中也是字符串，需由宿主区分日期、日期时间与普通文本。
export function propertyType(app: App, name: string): string | undefined {
	const manager = (app as App & { metadataTypeManager?: { getAssignedType?: (key: string) => string } }).metadataTypeManager;
	return manager?.getAssignedType?.(name);
}
