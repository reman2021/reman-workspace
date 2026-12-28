import { validDay } from '../../utils/calendar-day';

// 原值优先。没有类型信息时按文本处理，避免编号等被自动转成数字。
export function editableProperty(value: unknown): boolean {
	if (value == null || ['string', 'boolean', 'number'].includes(typeof value)) return true;
	if (!Array.isArray(value)) return false;
	return value.every((part: unknown) => typeof part === typeof value[0]
		&& (typeof part === 'number' || typeof part === 'boolean'
			|| (typeof part === 'string' && !!part && part.trim() === part && !part.includes(','))));
}

function scalar(raw: string, type: string): string | number | boolean | undefined {
	if (type === 'date') return validDay(raw) ? raw : undefined;
	if (type === 'datetime') {
		return validDay(raw.slice(0, 10)) && /^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(raw.slice(10)) ? raw : undefined;
	}
	if (type === 'boolean' || type === 'checkbox') {
		if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === 'true';
		return undefined;
	}
	if (type === 'number') {
		if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return undefined;
		const number = Number(raw);
		return Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number)) ? number : undefined;
	}
	return raw;
}

// null 表示显式清空，undefined 表示无法按原类型解析。
export function propertyInput(raw: string, before: unknown, assigned?: string): unknown {
	if (!raw) return null;
	if (assigned === 'date' || assigned === 'datetime') {
		return before == null || typeof before === 'string' ? scalar(raw, assigned) : undefined;
	}
	if (Array.isArray(before) || (before == null && ['multitext', 'tags', 'aliases'].includes(assigned ?? ''))) {
		const type = Array.isArray(before) ? typeof before[0] : 'string';
		const parts = raw.split(',').map(part => part.trim()).filter(Boolean);
		const values = parts.map(part => scalar(part, type));
		return !values.length || values.includes(undefined) ? undefined : values;
	}
	return scalar(raw, before == null ? assigned ?? 'string' : typeof before);
}
