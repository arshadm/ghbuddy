<!-- Your review: the draft (pending) review on GitHub, its summary, and submit or discard. -->
<script lang="ts">
	import type { ReviewEvent } from '#lib/api.js';
	import type { ReviewSession } from '#lib/review.svelte.js';
	import { ask } from '@tauri-apps/plugin-dialog';

	let { review, body = $bindable(''), onsubmitted }: { review: ReviewSession; body?: string; onsubmitted: () => void } = $props();

	let event = $state<ReviewEvent>('COMMENT');

	// The summary starts from the draft's (saved on GitHub), once per draft.
	let seeded: string | null = null;
	$effect(() => {
		const id = review.pendingId;
		if (id && seeded !== id) {
			seeded = id;
			if (!body) body = review.pendingBody;
		}
	});

	const choices: { value: ReviewEvent; label: string; hint: string }[] = [
		{ value: 'COMMENT', label: 'Comment', hint: 'General feedback without explicit approval.' },
		{ value: 'APPROVE', label: 'Approve', hint: 'Approve these changes for merging.' },
		{ value: 'REQUEST_CHANGES', label: 'Request changes', hint: 'Feedback that must be addressed before merging.' },
	];

	async function submit() {
		if (await review.submit(event, body)) {
			body = '';
			seeded = null;
			onsubmitted();
		}
	}

	async function discard() {
		const n = review.pendingCount;
		const what = `your draft review${n ? ` and its ${n} pending comment${n === 1 ? '' : 's'}` : ''}`;
		if (!(await ask(`Discard ${what}? This can't be undone.`, { title: 'Discard review', kind: 'warning', okLabel: 'Discard' }))) return;
		if (await review.discard()) {
			body = '';
			seeded = null;
		}
	}

	const needsBody = $derived(event !== 'APPROVE' && !body.trim() && review.pendingCount === 0);
</script>

<div class="rounded-md border border-line p-3">
	<h3 class="mb-2 flex items-center gap-2 font-semibold">
		Your review
		{#if review.pendingId}
			<span class="rounded bg-warn/15 px-1.5 text-xs font-normal text-warn" title="Saved on GitHub as a draft review; only you can see it until you submit">
				Draft · {review.pendingCount} pending
			</span>
		{/if}
	</h3>
	<textarea
		class="h-28 w-full rounded-md border border-line bg-bg p-2"
		placeholder="Summary (markdown)"
		bind:value={body}
		onblur={() => review.saveBody(body)}
	></textarea>
	<fieldset class="my-2 space-y-1">
		{#each choices as c (c.value)}
			<label class="flex items-start gap-2">
				<input type="radio" name="event" value={c.value} bind:group={event} class="mt-1" />
				<span><span class="font-medium">{c.label}</span> <span class="text-xs text-muted">{c.hint}</span></span>
			</label>
		{/each}
	</fieldset>
	{#if review.error}<p class="mb-2 text-sm text-bad">{review.error}</p>{/if}
	<div class="flex gap-2">
		<button class="flex-1 rounded-md bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50" disabled={review.busy || needsBody} onclick={submit}>
			{review.busy ? 'Working…' : 'Submit review'}
		</button>
		{#if review.pendingId}
			<button class="rounded-md border border-line px-3 py-1.5 text-bad disabled:opacity-50" disabled={review.busy} title="Delete the draft review and its pending comments" onclick={discard}>Discard</button>
		{/if}
	</div>
	<p class="mt-2 text-xs text-muted">Line comments are saved to GitHub as you add them, in a draft only you can see; submitting publishes them.</p>
</div>
