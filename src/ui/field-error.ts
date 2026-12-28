import { showFieldError as markError } from '@reman/obsidian-ui';

export { clearFieldError } from '@reman/obsidian-ui';

export function showFieldError(field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
	message: string, after: HTMLElement = field): void {
	markError(field, message, after, 'dashboard-field-error');
}
