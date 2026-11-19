<!-- Ask Claude to review one file: its diff, the reviewer's context, optionally the whole
     new file and the PR description; Claude's answer streams in below. -->
<script lang="ts">
	import { errorText, gh, type PrDetail, type Repo } from '#lib/api.js';
	import { ClaudeRun } from '#lib/claude-run.svelte.js';
	import { markdown } from '#lib/markdown.js';
	import { saveSetting, settings } from '#lib/settings.svelte.js';
	import { fileReviewPrompt, fileReviewSystemPrompt } from '#lib/review-prompt.js';
	import { onDestroy, onMount, untrack } from 'svelte';

	let {
		repo,
		pr,
		path,
		status,
		patch,
		onclose,
		onuse,
	}: {
		repo: Repo;
		pr: PrDetail;
		path: string;
		status: string;
		/** Undefined while it's still being diffed (large files). */
		patch: string | undefined;
		onclose: () => void;
		onuse: (text: string) => void;
	} = $props();

	let dialog = $state<HTMLDialogElement | null>(null);
	let context = $state('');
	// A deleted file has no new version to include.
	let includeFile = $state(untrack(() => status !== 'removed'));
	let includePr = $state(true);
	let showDiff = $state(true);
	let preparing = $state(false);
	let error = $state('');
	let copied = $state(false);
	const run = new ClaudeRun();

	onMount(() => {
		dialog?.showModal();
		// Remember the size the user drags it to (the corner handle), for next time.
		let timer: ReturnType<typeof setTimeout>;
		let first = true;
		const watch = new ResizeObserver(([entry]) => {
			if (first) return void (first = false);
			clearTimeout(timer);
			const { width, height } = entry.target.getBoundingClientRect();
			timer = setTimeout(() => saveSetting('reviewDialogSize', { width: Math.round(width), height: Math.round(height) }), 300);
		});
		if (dialog) watch.observe(dialog);
		return () => {
			watch.disconnect();
			clearTimeout(timer);
		};
	});

	/** Starts large; the user's own size once they've resized it (kept inside the window). */
	const size = $derived(
		settings.reviewDialogSize
			? `width: min(${settings.reviewDialogSize.width}px, 98vw); height: min(${settings.reviewDialogSize.height}px, 96vh)`
			: 'width: min(80rem, 94vw); height: 85vh',
	);
	onDestroy(() => run.cancel());

	async function review() {
		if (!patch) return;
		error = '';
		let content: string | null = null;
		if (includeFile) {
			preparing = true;
			try {
				content = await gh.fileContent(repo, path, pr.headRefOid);
			} catch (e) {
				error = `Couldn't fetch the file: ${errorText(e)}`;
				return;
			} finally {
				preparing = false;
			}
		}
		showDiff = false;
		await run.start(fileReviewPrompt({ pr, path, patch, content, context, includePr }), fileReviewSystemPrompt);
	}

	async function copy() {
		await navigator.clipboard.writeText(run.text);
		copied = true;
		setTimeout(() => (copied = false), 1500);
	}

	const lineClass = (l: string) => (l.startsWith('+') ? 'bg-add-bg' : l.startsWith('-') ? 'bg-del-bg' : l.startsWith('@@') ? 'bg-hunk-bg text-muted' : '');
</script>

<dialog
	bind:this={dialog}
	class="m-auto flex max-h-[96vh] max-w-[98vw] min-h-80 min-w-[32rem] resize flex-col overflow-hidden rounded-lg border border-line bg-bg p-0 text-fg shadow-2xl backdrop:bg-black/40"
	style={size}
	onclose={onclose}
	oncancel={(e) => {
		if (run.running) {
			e.preventDefault();
			run.cancel();
		}
	}}
>
	<header class="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
		<span class="icon-[lucide--sparkles] text-accent"></span>
		<h2 class="min-w-0 flex-1 truncate font-semibold">Review with Claude · <span class="font-mono text-sm">{path}</span></h2>
		<button class="rounded p-1 text-muted hover:bg-panel hover:text-fg" aria-label="Close" onclick={() => dialog?.close()}><span class="icon-[lucide--x] size-4"></span></button>
	</header>

	<div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
		<details bind:open={showDiff} class="rounded-md border border-line">
			<summary class="cursor-pointer px-3 py-1.5 text-sm text-muted">Diff of this file</summary>
			{#if patch === undefined}
				<p class="p-3 text-sm text-muted">Diffing this file…</p>
			{:else}
				<pre class="max-h-[45vh] overflow-auto border-t border-line font-mono text-xs leading-5">{#each patch.split('\n') as l, i (i)}<div class="px-3 {lineClass(l)}">{l || ' '}</div>{/each}</pre>
			{/if}
		</details>

		<label class="block text-sm font-medium" for="claude-context">Context for Claude <span class="font-normal text-muted">(optional)</span></label>
		<textarea
			id="claude-context"
			class="h-28 w-full rounded-md border border-line bg-bg p-2 text-sm"
			placeholder="What this change is meant to do, what to look at, what you're unsure about…"
			bind:value={context}
			onkeydown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && review()}
		></textarea>
		<div class="flex flex-wrap gap-x-5 gap-y-1 text-sm">
			<label class="flex items-center gap-1.5" title="Claude sees all of the new file, not just the changed lines">
				<input type="checkbox" bind:checked={includeFile} disabled={status === 'removed'} /> Include the whole file (new version)
			</label>
			<label class="flex items-center gap-1.5"><input type="checkbox" bind:checked={includePr} /> Include the PR description</label>
		</div>

		{#if error}<p class="text-sm text-bad">{error}</p>{/if}
		{#if run.error}<p class="text-sm text-bad">{run.error}</p>{/if}
		{#if run.running && !run.text}<p class="text-sm text-muted">Claude is reading the file…</p>{/if}
		{#if run.text}
			<div class="prose-gh rounded-md border border-line p-3 text-sm">{@html markdown(run.text)}</div>
			{#if run.cost !== null}<p class="text-xs text-muted">Cost: ${run.cost.toFixed(4)}</p>{/if}
		{/if}
	</div>

	<footer class="flex shrink-0 items-center gap-2 border-t border-line py-3 pr-6 pl-4">
		<span class="mr-auto text-xs text-muted">Claude gets only what's listed above, with no tools. Drag the corner to resize.</span>
		{#if run.text && !run.running}
			<button class="rounded-md border border-line px-3 py-1.5 text-sm" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
			<button class="rounded-md border border-line px-3 py-1.5 text-sm" title="Append to your review summary" onclick={() => onuse(`**${path}**\n\n${run.text}`)}>Add to review summary</button>
		{/if}
		{#if run.running}
			<button class="rounded-md border border-line px-3 py-1.5 text-sm" onclick={() => run.cancel()}>Stop</button>
		{:else}
			<button class="rounded-md bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-50" disabled={!patch || preparing} onclick={review}>
				{preparing ? 'Fetching file…' : run.text ? 'Review again' : 'Review'}
			</button>
		{/if}
	</footer>
</dialog>
