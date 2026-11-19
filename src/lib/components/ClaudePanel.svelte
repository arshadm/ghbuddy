<!-- Ask Claude (the claude CLI, the user's own login) to review the PR. -->
<script lang="ts">
	import { claude, errorText, type ClaudeEvent, type PrDetail } from '#lib/api.js';
	import { markdown } from '#lib/markdown.js';
	import { reviewPrompt, reviewSystemPrompt } from '#lib/review-prompt.js';
	import { settings } from '#lib/settings.svelte.js';

	let { pr, diff, onuse }: { pr: PrDetail; diff: string; onuse: (text: string) => void } = $props();

	let focus = $state('');
	let text = $state('');
	let running = $state<string | null>(null);
	let error = $state('');
	let cost = $state<number | null>(null);

	function onEvent(e: ClaudeEvent) {
		if (e.type === 'stream_event') {
			const ev = e.event as { type?: string; delta?: { type?: string; text?: string } };
			if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') text += ev.delta.text ?? '';
		} else if (e.type === 'result') {
			if (e.is_error) error = String(e.result ?? 'Claude reported an error');
			else if (typeof e.result === 'string' && e.result) text = e.result;
			if (typeof e.total_cost_usd === 'number') cost = e.total_cost_usd;
		}
	}

	async function run() {
		const id = crypto.randomUUID();
		running = id;
		text = '';
		error = '';
		cost = null;
		try {
			await claude.review({
				id,
				prompt: reviewPrompt(pr, diff, focus),
				system: reviewSystemPrompt,
				model: settings.claudeModel,
				path: settings.claudePath,
				onEvent,
			});
		} catch (e) {
			error = errorText(e);
		} finally {
			running = null;
		}
	}

	function cancel() {
		if (running) void claude.cancel(running);
	}
</script>

<div class="rounded-md border border-line p-3">
	<h3 class="mb-2 flex items-center gap-2 font-semibold"><span class="icon-[lucide--sparkles] text-accent"></span>Claude review</h3>
	<input class="mb-2 w-full rounded-md border border-line bg-bg px-2 py-1" placeholder="Focus (optional): e.g. concurrency, API changes" bind:value={focus} />
	<div class="flex gap-2">
		{#if running}
			<button class="flex-1 rounded-md border border-line px-3 py-1.5" onclick={cancel}>Stop</button>
		{:else}
			<button class="flex-1 rounded-md bg-accent px-3 py-1.5 text-white disabled:opacity-50" disabled={!diff} onclick={run}>
				{text ? 'Review again' : 'Review with Claude'}
			</button>
		{/if}
		{#if text && !running}
			<button class="rounded-md border border-line px-3 py-1.5" title="Copy into your review summary" onclick={() => onuse(text)}>Use</button>
		{/if}
	</div>
	{#if error}<p class="mt-2 text-sm text-bad">{error}</p>{/if}
	{#if running && !text}<p class="mt-2 text-sm text-muted">Reading the diff…</p>{/if}
	{#if text}
		<div class="prose-gh mt-3 max-h-[60vh] overflow-y-auto text-sm">{@html markdown(text)}</div>
		{#if cost !== null}<p class="mt-2 text-xs text-muted">Cost: ${cost.toFixed(4)}</p>{/if}
	{/if}
</div>
