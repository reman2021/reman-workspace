import type { TaskItem } from '../../core/types';
import { markdownRegions } from '../../core/markdown-regions';
import { reminderPattern, taskPattern } from './blocks';

type Layout = NonNullable<TaskItem['markdown']>;
const width = (s: string) => s.replace(/\t/g, '    ').length;
const padding = (s: string) => /^\s*/.exec(s)![0];

function parseTask(line: string, depth: number): TaskItem {
	const match = line.trim().match(taskPattern)!;
	let text = match[2]!;
	const suffix = reminderPattern.exec(text);
	let reminder: string | undefined;
	let reminderGap: string | undefined;
	if (suffix && !text.slice(0, suffix.index).endsWith('\\')) {
		reminder = suffix[1];
		const label = text.slice(0, suffix.index).trimEnd();
		reminderGap = text.slice(label.length, -reminder!.length);
		text = label;
	}
	text = text.replace(/\\(⏰\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})$/, '$1');
	const markdown: Layout = {
		depth, reminderGap, indent: padding(line), upper: match[1] === 'X',
		gap: padding(line.trimStart().slice(5)), trailing: line.slice(line.trimEnd().length),
		notes: [], tail: [],
	};
	return { text, checked: match[1] !== ' ', reminder, markdown };
}

// 保留扁平的界面索引。每个根任务占一个原文位置，空行只在后续仍有缩进内容时归入该块。
export function taskBlocks(lines: string[]) {
	const regions = markdownRegions();
	const continued = new Set<number>();
	const hidden = lines.map((line, i) => {
		if (regions.incomplete()) continued.add(i);
		return regions.skip(line);
	});
	const blocks = new Map<number, { end: number; tasks: TaskItem[] }>();
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!;
		if (hidden[i] || !taskPattern.test(line.trim())) continue;
		const tasks = [parseTask(line, 0)];
		const stack = [tasks[0]!.markdown!];
		const base = width(stack[0]!.indent);
		let end = i + 1;
		for (let j = end; j < lines.length; j++) {
			const row = lines[j]!;
			if (!row.trim()) continue;
			const indent = width(padding(row));
			if (!continued.has(j)) {
				if (indent <= base) break;
				while (stack.length > 1 && width(stack[stack.length - 1]!.indent) >= indent) stack.pop();
			}
			const owner = stack[stack.length - 1]!;
			const notes = owner === tasks[tasks.length - 1]!.markdown ? owner.notes : owner.tail;
			notes.push(...lines.slice(end, j));
			if (!hidden[j] && taskPattern.test(row.trim())) {
				const child = parseTask(row, stack.length);
				// 两个子任务之间与子任务等深的说明属于父任务，不能移到列表末尾。
				if (owner.tail.length) child.markdown!.leading = owner.tail.splice(0);
				tasks.push(child);
				stack.push(child.markdown!);
			} else notes.push(row);
			end = j + 1;
		}
		for (const task of tasks) {
			const m = task.markdown!;
			if (tasks.length === 1 && !m.indent && !m.upper && (!m.reminderGap || m.reminderGap === ' ⏰ ') && m.gap === ' ' && !m.trailing && !m.notes.length && !m.tail.length) delete task.markdown;
		}
		blocks.set(i, { end, tasks });
		i = end - 1;
	}
	return { blocks, hidden, incomplete: regions.incomplete() };
}

export function taskEnd(tasks: TaskItem[], start: number): number {
	const depth = tasks[start]?.markdown?.depth ?? 0;
	let end = start + 1;
	while (end < tasks.length && (tasks[end]!.markdown?.depth ?? 0) > depth) end++;
	return end;
}

export function withoutTask(tasks: TaskItem[], index: number): TaskItem[] {
	const end = taskEnd(tasks, index);
	const result = [...tasks.slice(0, index), ...tasks.slice(end)];
	const layout = tasks[index]?.markdown;
	if (layout?.leading?.length) {
		// 删除子树后，父级说明留给下一个同级项或父级的结尾。
		let at = index;
		const sibling = result[at]?.markdown?.depth === layout.depth;
		if (!sibling) {
			do { at--; } while (at >= 0 && (result[at]?.markdown?.depth ?? 0) >= layout.depth);
		}
		const owner = result[at]!;
		const key = sibling ? 'leading' : 'tail';
		const markdown = owner.markdown!;
		result[at] = { ...owner, markdown: { ...markdown, [key]: [...layout.leading, ...(markdown[key] ?? [])] } };
	}
	return result;
}

export function formatTasks(tasks: TaskItem[]): string[][] {
	const groups: string[][] = [];
	const tails: string[][] = [];
	let lines: string[] = [];
	for (const task of tasks) {
		const m = task.markdown;
		const depth = m?.depth ?? 0;
		while (tails.length > depth) lines.push(...tails.pop()!);
		if (!depth) {
			lines = [];
			groups.push(lines);
		}
		if (depth !== tails.length) throw new Error('Missing task parent');
		const mark = task.checked ? (m?.upper ? 'X' : 'x') : ' ';
		const text = task.text.replace(reminderPattern, match => '\\' + match);
		const reminder = task.reminder ? (m?.reminderGap ?? ' ⏰ ') + task.reminder : '';
		if (m?.leading) lines.push(...m.leading);
		lines.push((m?.indent ?? '') + '- [' + mark + ']' + (m?.gap ?? ' ') + text + reminder + (m?.trailing ?? ''));
		if (m) lines.push(...m.notes);
		tails.push(m?.tail ?? []);
	}
	while (tails.length) lines.push(...tails.pop()!);
	return groups;
}
