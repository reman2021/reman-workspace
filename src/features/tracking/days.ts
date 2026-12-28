// 每天都要查找笔记或创建热力图格子。保留跨年的自定义范围，限制单张图的同步工作量。
export const maxTrackingDays = 3660;

export function validTrackingDays(days: unknown): days is number {
	return typeof days === 'number' && Number.isInteger(days) && days > 0 && days <= maxTrackingDays;
}

export function trackingDays(raw: unknown, fallback: number): number {
	if (raw === undefined) return fallback;
	const days = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
	// 仅缺省字段使用默认值。无效配置留给对应图表提示，不能据此改写原笔记。
	return validTrackingDays(days) ? days : 0;
}
