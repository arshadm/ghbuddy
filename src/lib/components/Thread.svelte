<!-- A review comment thread on a diff line: comments (pending ones marked), reply, edit, delete, resolve. -->
<script lang="ts">
	import type { ReviewThread } from '#lib/api.js';
	import { markdown } from '#lib/markdown.js';
	import type { ReviewSession } from '#lib/review.svelte.js';
	import { ago } from '#lib/time.js';
	import { ask } from '@tauri-apps/plugin-dialog';
	import { untrack } from 'svelte';

	let { thread, review }: { thread: ReviewThread; review: ReviewSession } = $props();

	/** Resolved threads start folded (then it's the user's choice). */
	let open = $state(untrack(() => !thread.isResolved));
	let replying = $state(false);
	let reply = $state('');
	let editing = $state<string | null>(null);
	let editText = $state('');

	async function sendReply() {
		if (!reply.trim()) return;
		if (await review.reply(thread.id, reply.trim())) {
			reply = '';
			replying = false;
		}
	}

	async function saveEdit(id: string) {
		if (!editText.trim()) return;
		if (await review.edit(id, editText.trim())) editing = null;
	}

	function submitOnModEnter(e: KeyboardEvent, go: () => void, cancel: () => void) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go();
		if (e.key === 'Escape') cancel();
	}
</script>

<div class="rounded-md border font-sans {thread.isResolved ? 'border-line opacity-80' : 'border-line'} bg-bg">
	<button class="flex w-full items-center gap-2 border-b border-line px-3 py-1.5 text-left text-xs text-muted" onclick={() => (open = !open)}>
		<span class="{open ? 'icon-[lucide--chevron-down]' : 'icon-[lucide--chevron-right]'} size-3.5"></span>
		<span class="min-w-0 flex-1 truncate">
			{thread.comments.nodes.length} comment{thread.comments.nodes.length === 1 ? '' : 's'}
			{#if !open}· {thread.comments.nodes[0]?.author?.login}: {thread.comments.nodes[0]?.body}{/if}
		</span>
		{#if thread.isResolved}<span class="rounded bg-ok/15 px-1.5 text-ok">Resolved</span>{/if}
		{#if thread.isOutdated}<span class="rounded bg-panel px-1.5">Outdated</span>{/if}
	</button>
	{#if open}
		{#each thread.comments.nodes as c (c.id)}
			<div class="border-b border-line px-3 py-2 last:border-b-0">
				<div class="mb-1 flex items-center gap-2 text-xs">
					{#if c.author?.avatarUrl}<img src={c.author.avatarUrl} alt="" class="size-4 rounded-full" />{/if}
					<span class="font-medium">{c.author?.login ?? 'ghost'}</span>
					<span class="text-muted">{ago(c.createdAt)}</span>
					{#if c.state === 'PENDING'}<span class="rounded bg-warn/15 px-1.5 text-warn" title="Saved in your draft review on GitHub; published when you submit">Pending</span>{/if}
					<span class="ml-auto flex gap-1">
						{#if c.viewerCanUpdate && editing !== c.id}
							<button class="text-muted hover:text-fg" title="Edit" aria-label="Edit comment" onclick={() => ((editing = c.id), (editText = c.body))}><span class="icon-[lucide--pencil] size-3.5"></span></button>
						{/if}
						{#if c.viewerCanDelete}
							<button class="text-muted hover:text-bad" title="Delete" aria-label="Delete comment" disabled={review.busy} onclick={async () => (await ask('Delete this comment?', { title: 'Delete comment', kind: 'warning', okLabel: 'Delete' })) && review.remove(c.id)}><span class="icon-[lucide--trash-2] size-3.5"></span></button>
						{/if}
					</span>
				</div>
				{#if editing === c.id}
					<textarea class="h-20 w-full rounded-md border border-line bg-bg p-2 text-sm" bind:value={editText} onkeydown={(e) => submitOnModEnter(e, () => saveEdit(c.id), () => (editing = null))}></textarea>
					<div class="mt-1 flex justify-end gap-2 text-sm">
						<button class="rounded-md border border-line px-2 py-0.5" onclick={() => (editing = null)}>Cancel</button>
						<button class="rounded-md bg-accent px-2 py-0.5 text-white disabled:opacity-50" disabled={review.busy} onclick={() => saveEdit(c.id)}>Save</button>
					</div>
				{:else}
					<div class="prose-gh text-sm">{@html markdown(c.body)}</div>
				{/if}
			</div>
		{/each}
		<div class="flex items-center gap-2 px-3 py-2">
			{#if replying}
				<div class="flex-1">
					<!-- svelte-ignore a11y_autofocus -->
					<textarea
						class="h-20 w-full rounded-md border border-line bg-bg p-2 text-sm"
						placeholder="Reply (saved to your draft review; ⌘/Ctrl+Enter)"
						bind:value={reply}
						autofocus
						onkeydown={(e) => submitOnModEnter(e, sendReply, () => (replying = false))}
					></textarea>
					<div class="mt-1 flex justify-end gap-2 text-sm">
						<button class="rounded-md border border-line px-2 py-0.5" onclick={() => (replying = false)}>Cancel</button>
						<button class="rounded-md bg-accent px-2 py-0.5 text-white disabled:opacity-50" disabled={review.busy || !reply.trim()} onclick={sendReply}>Reply</button>
					</div>
				</div>
			{:else}
				{#if thread.viewerCanReply}
					<button class="flex-1 rounded-md border border-line px-2 py-1 text-left text-sm text-muted hover:text-fg" onclick={() => (replying = true)}>Reply…</button>
				{/if}
				{#if thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve}
					<button class="rounded-md border border-line px-2 py-1 text-sm disabled:opacity-50" disabled={review.busy} onclick={() => review.resolve(thread.id, !thread.isResolved)}>
						{thread.isResolved ? 'Unresolve' : 'Resolve'}
					</button>
				{/if}
			{/if}
		</div>
	{/if}
</div>
