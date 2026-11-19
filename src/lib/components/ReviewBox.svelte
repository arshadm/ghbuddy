<!-- Submit a review: approve, request changes or comment, with the pending line comments. -->
<script lang="ts">
	import { errorText, gh, type Repo, type ReviewComment, type ReviewEvent } from '#lib/api.js';

	let {
		repo,
		number,
		commitId,
		comments = $bindable([]),
		body = $bindable(''),
		onsubmitted,
	}: {
		repo: Repo;
		number: number;
		commitId: string | null;
		comments?: ReviewComment[];
		body?: string;
		onsubmitted: () => void;
	} = $props();

	let event = $state<ReviewEvent>('COMMENT');
	let busy = $state(false);
	let error = $state('');

	const choices: { value: ReviewEvent; label: string; hint: string }[] = [
		{ value: 'COMMENT', label: 'Comment', hint: 'General feedback without explicit approval.' },
		{ value: 'APPROVE', label: 'Approve', hint: 'Approve these changes for merging.' },
		{ value: 'REQUEST_CHANGES', label: 'Request changes', hint: 'Feedback that must be addressed before merging.' },
	];

	async function submit() {
		busy = true;
		error = '';
		try {
			await gh.prReview(repo, number, event, body, commitId, comments);
			comments = [];
			body = '';
			onsubmitted();
		} catch (e) {
			error = errorText(e);
		} finally {
			busy = false;
		}
	}

	const needsBody = $derived(event !== 'APPROVE' && !body.trim() && comments.length === 0);
</script>

<div class="rounded-md border border-line p-3">
	<h3 class="mb-2 font-semibold">Your review</h3>
	<textarea class="h-28 w-full rounded-md border border-line bg-bg p-2" placeholder="Summary (markdown)" bind:value={body}></textarea>
	<fieldset class="my-2 space-y-1">
		{#each choices as c (c.value)}
			<label class="flex items-start gap-2">
				<input type="radio" name="event" value={c.value} bind:group={event} class="mt-1" />
				<span><span class="font-medium">{c.label}</span> <span class="text-xs text-muted">{c.hint}</span></span>
			</label>
		{/each}
	</fieldset>
	{#if comments.length}
		<p class="mb-2 text-xs text-muted">{comments.length} pending line comment{comments.length === 1 ? '' : 's'} will be included.</p>
	{/if}
	{#if error}<p class="mb-2 text-sm text-bad">{error}</p>{/if}
	<button class="w-full rounded-md bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50" disabled={busy || needsBody} onclick={submit}>
		{busy ? 'Submitting…' : 'Submit review'}
	</button>
</div>
