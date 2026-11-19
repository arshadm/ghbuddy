<!-- The box for a new line comment. Its text is local, so typing touches nothing else on the page. -->
<script lang="ts">
	let {
		label,
		busy,
		error,
		onsave,
		oncancel,
	}: { label: string; busy: boolean; error: string; onsave: (body: string) => void; oncancel: () => void } = $props();

	let body = $state('');
	const save = () => body.trim() && onsave(body.trim());
</script>

<div class="font-sans">
	<!-- svelte-ignore a11y_autofocus -->
	<textarea
		class="h-24 w-full rounded-md border border-line bg-bg p-2"
		placeholder="Comment on {label} (saved to your draft review on GitHub; ⌘/Ctrl+Enter)"
		bind:value={body}
		autofocus
		onkeydown={(e) => {
			if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
			if (e.key === 'Escape') oncancel();
		}}
	></textarea>
	{#if error}<p class="mt-1 text-sm text-bad">{error}</p>{/if}
	<div class="mt-2 flex items-center justify-end gap-2">
		<span class="mr-auto text-xs text-muted">Only you can see it until you submit your review.</span>
		<button class="rounded-md border border-line px-3 py-1" onclick={oncancel}>Cancel</button>
		<button class="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50" disabled={busy || !body.trim()} onclick={save}>
			{busy ? 'Saving…' : 'Add review comment'}
		</button>
	</div>
</div>
