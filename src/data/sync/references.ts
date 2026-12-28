import type { TFile, Vault } from 'obsidian';
import { mapDocPaths } from '../../core/project-links';
import { remapOrder } from '../../core/quick-actions';
import type { DashboardData } from '../../core/types';
import { movedPath } from '../vault-paths';

export interface VaultMove {
	old: string;
	next: string;
	file?: TFile;
}

// 只跟踪 Vault 给出的精确路径。连续移动按事件顺序合并，最后再核对文件身份。
export function updateReferences(vault: Vault, data: DashboardData, moves: VaultMove[]): DashboardData {
	let changed = false;
	const resolve = (value: string, note = false, wiki = false): string => {
		if (!value || /^(?:[a-z][\w+.-]*:|\/)/i.test(value)) return value;
		const raw = value.trim().replace(/\\/g, '/');
		if (!raw || raw.split('/').some(part => !part || part === '..' || part === '.')) return value;
		let path = raw;
		let expected: TFile | undefined;
		let implicit = false;
		for (const { old, next, file } of moves) {
			if (note && file && /\.md$/i.test(old) && old.slice(0, -3) === path && !vault.getFileByPath(path)) {
				path = old;
				implicit = true;
			}
			const moved = movedPath(path, old, next, !file);
			if (path === moved) continue;
			if (file && expected && expected !== file) return value;
			if (file) expected = file;
			path = moved;
		}
		if (path === raw) return value;
		let target = vault.getFileByPath(path);
		if (!target && note && !/\.md$/i.test(path)) {
			target = vault.getFileByPath(path + '.md');
			implicit = true;
		}
		if (!target || (expected && target !== expected)) return value;
		const occupied = vault.getFileByPath(raw) ?? (implicit && vault.getFileByPath(raw + '.md'));
		if (occupied && occupied !== target) return value;
		if (wiki && !raw.includes('/') && vault.getFiles().some(f => f !== target && (f.name === raw || f.name === raw + '.md'))) return value;
		if (wiki && /[#|[\]]/.test(target.path)) return value;
		const result = wiki && implicit ? target.path.replace(/\.md$/i, '') : target.path;
		if (result !== value) changed = true;
		return result;
	};
	const link = (value: string) => {
		const base = value.split(/[#|]/, 1)[0]!;
		return resolve(base, true, true) + value.slice(base.length);
	};
	const banner = { ...data.banner, image: resolve(data.banner.image),
		images: data.banner.images?.map(path => resolve(path)),
		quoteLibraryPath: data.banner.quoteLibraryPath && resolve(data.banner.quoteLibraryPath, true) };
	const quickActions = data.quickActions.map(action => {
		if (action.type !== 'file') return action;
		const target = resolve(action.target, true);
		if (target === action.target) return action;
		const basename = (path: string) => path.split('/').pop()!.replace(/\.[^.]+$/, '');
		const name = action.name === basename(action.target) ? basename(target) : action.name;
		return { ...action, target, name };
	});
	const columns = data.columns.map(column => ({
		...column,
		cards: column.cards.map(card => {
			if (card.legacyMarkdown) return card;
			const coverImage = resolve(card.coverImage);
			const wikiLink = link(card.wikiLink);
			const body = column.sectionType === 'projects' || card.type === 'project'
				? mapDocPaths(card.body, link) : card.body;
			return coverImage === card.coverImage && wikiLink === card.wikiLink && body === card.body
				? card : { ...card, coverImage, wikiLink, body };
		}),
	}));
	if (!changed) return data;
	const quickActionOrder = remapOrder(data.quickActionOrder, data.quickActions, quickActions);
	return { ...data, banner, quickActions, quickActionOrder, columns };
}
