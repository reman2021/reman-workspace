import { Modal } from 'obsidian';
import { handleSaveKey } from './keyboard';
import { releaseSubmission, runSubmission } from './submission';
import { returnFocus } from './return-focus';

export class DashboardModal extends Modal {
	protected async saveSelection(submit: () => void | Promise<boolean>): Promise<void> {
		await runSubmission(this.contentEl, async () => {
			const pending = submit();
			if (!pending || await pending) this.close();
		});
	}

	private opener: Element | null = null;

	themeSource?: HTMLElement | null;

	open(source?: HTMLElement | null): void {
		this.opener = this.contentEl.ownerDocument.activeElement;
		this.themeSource = source ?? this.opener?.closest<HTMLElement>('.reman-workspace-root, .dashboard-modal');
		this.contentEl.addEventListener('keydown', this.handleKey);
		super.open();
	}

	close(): void {
		releaseSubmission(this.contentEl);
		this.contentEl.removeEventListener('keydown', this.handleKey);
		super.close();
		returnFocus(this.opener);
		this.opener = null;
		this.themeSource = null;
	}

	private handleKey = (event: KeyboardEvent) => handleSaveKey(event, this.contentEl);
}
