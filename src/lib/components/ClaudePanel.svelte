<!-- Ask Claude (the claude CLI, the user's own login) to review the PR. -->
<script lang="ts">
	import type { PrDetail } from '#lib/api.js';
	import { ClaudeRun } from '#lib/claude-run.svelte.js';
	import { markdown } from '#lib/markdown.js';
	import { reviewPrompt, reviewSystemPrompt } from '#lib/review-prompt.js';
	import { onDestroy } from 'svelte';

	/** `diff`: builds the PR's whole diff (called when a review starts). */
	let { pr, diff, onuse }: { pr: PrDetail; diff: () => string; onuse: (text: string) => void } = $props();

	let focus = $state('');
	const run = new ClaudeRun();
	onDestroy(() => run.cancel());
</script>

<div class="rounded-md border border-line p-3">
	<h3 class="mb-2 flex items-center gap-2 font-semibold"><span class="icon-[lucide--sparkles] text-accent"></span>Claude review</h3>
	<input class="mb-2 w-full rounded-md border border-line bg-bg px-2 py-1" placeholder="Focus (optional): e.g. concurrency, API changes" bind:value={focus} />
	<div class="flex gap-2">
		{#if run.running}
			<button class="flex-1 rounded-md border border-line px-3 py-1.5" onclick={() => run.cancel()}>Stop</button>
		{:else}
			<button class="flex-1 rounded-md bg-accent px-3 py-1.5 text-white disabled:opacity-50" onclick={() => run.start(reviewPrompt(pr, diff(), focus), reviewSystemPrompt)}>
				{run.text ? 'Review again' : 'Review with Claude'}
			</button>
		{/if}
		{#if run.text && !run.running}
			<button class="rounded-md border border-line px-3 py-1.5" title="Copy into your review summary" onclick={() => onuse(run.text)}>Use</button>
		{/if}
	</div>
	{#if run.error}<p class="mt-2 text-sm text-bad">{run.error}</p>{/if}
	{#if run.running && !run.text}<p class="mt-2 text-sm text-muted">Reading the diff…</p>{/if}
	{#if run.text}
		<div class="prose-gh mt-3 max-h-[60vh] overflow-y-auto text-sm">{@html markdown(run.text)}</div>
		{#if run.cost !== null}<p class="mt-2 text-xs text-muted">Cost: ${run.cost.toFixed(4)}</p>{/if}
	{/if}
</div>
