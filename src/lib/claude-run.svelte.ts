// One Claude run (the claude CLI), streamed: text as it arrives, then the final result.
import { claude, errorText, type ClaudeEvent } from './api';
import { settings } from './settings.svelte';

export class ClaudeRun {
	text = $state('');
	error = $state('');
	cost = $state<number | null>(null);
	/** The run's id while it runs. */
	running = $state<string | null>(null);

	private onEvent = (e: ClaudeEvent) => {
		if (e.type === 'stream_event') {
			const ev = e.event as { type?: string; delta?: { type?: string; text?: string } };
			if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') this.text += ev.delta.text ?? '';
		} else if (e.type === 'result') {
			if (e.is_error) this.error = `Claude: ${String(e.result ?? 'reported an error')}${/\b5\d\d\b/.test(String(e.result)) ? ' (a temporary API error: try again)' : ''}`;
			else if (typeof e.result === 'string' && e.result) this.text = e.result;
			if (typeof e.total_cost_usd === 'number') this.cost = e.total_cost_usd;
		}
	};

	async start(prompt: string, system: string) {
		if (this.running) return;
		const id = crypto.randomUUID();
		this.running = id;
		this.text = '';
		this.error = '';
		this.cost = null;
		try {
			await claude.review({ id, prompt, system, model: settings.claudeModel, path: settings.claudePath, onEvent: this.onEvent });
		} catch (e) {
			this.error = `Claude: ${errorText(e)}`;
		} finally {
			this.running = null;
		}
	}

	cancel() {
		if (this.running) void claude.cancel(this.running);
	}
}
