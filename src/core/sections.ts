import type { DashboardData } from './types';

export function hasDuplicateSections(data: DashboardData): boolean {
	const names = data.columns.map(column => column.name.trim());
	return new Set(names).size !== names.length;
}

export function sectionNameTaken(data: DashboardData, name: string): boolean {
	return data.columns.some(column => column.name.trim() === name.trim());
}

export function hasDuplicateCardIds(data: DashboardData): boolean {
	const ids = data.columns.flatMap(column => column.cards.map(card => card.id));
	return new Set(ids).size !== ids.length;
}
