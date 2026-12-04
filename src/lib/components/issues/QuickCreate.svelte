<!-- Quick create (spec §4.4): a title input with the issue type, in a section or
     under a parent. Enter creates and stays for the next one; ⌘Enter creates and
     opens it; Esc cancels. -->
<script lang="ts">
	import { defaultType, repoMeta } from '#lib/project/create.js';
	import type { RepoMeta } from '#lib/api.js';
	import { onMount } from 'svelte';

	let {
		repo,
		sub,
		showRepo = false,
		indent = 0,
		oncreate,
		oncancel,
	}: {
		repo: string;
		/** A sub-issue (defaults to Task) or top level (Feature). */
		sub: boolean;
		showRepo?: boolean;
		indent?: number;
		oncreate: (title: string, typeId: string | null, open: boolean) => void;
		oncancel: () => void;
	} = $props();

	let title = $state('');
	let types = $state<RepoMeta['issueTypes']['nodes']>([]);
	let typeId = $state<string | null>(null);
	let input = $state<HTMLInputElement>();
	let error = $state('');

	onMount(() => {
		input?.focus();
		repoMeta(repo)
			.then((m) => {
				types = m.issueTypes.nodes;
				typeId ??= defaultType(types, sub);
			})
			.catch((e) => (error = String(e)));
	});

	function onkeydown(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Escape') {
			e.preventDefault();
			oncancel();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const t = title.trim();
			if (!t) return;
			const open = e.metaKey || e.ctrlKey;
			oncreate(t, typeId, open);
			title = '';
		}
	}
</script>

<div class="flex items-center gap-2 py-1 pr-4 text-sm" style="padding-left: {indent}px" data-quick-create>
	<span class="icon-[lucide--plus] size-4 shrink-0 text-accent"></span>
	<input
		bind:this={input}
		bind:value={title}
		{onkeydown}
		class="min-w-0 flex-1 rounded border border-accent bg-bg px-2 py-0.5"
		placeholder={sub ? 'New sub-issue title' : 'New issue title'}
		aria-label={sub ? 'New sub-issue title' : 'New issue title'}
	/>
	<select class="rounded border border-line bg-bg px-1 py-0.5 text-xs" bind:value={typeId} aria-label="Type" disabled={!types.length}>
		{#if !types.length}<option value={null}>{error ? 'No types' : '…'}</option>{/if}
		{#each types as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
	</select>
	{#if showRepo}<span class="shrink-0 text-xs text-muted" title="Repository">{repo}</span>{/if}
	<span class="shrink-0 text-[11px] text-muted">↵ create · ⌘↵ open · esc</span>
	<button class="icon-[lucide--x] size-4 shrink-0 text-muted hover:text-fg" onclick={oncancel} aria-label="Cancel"></button>
</div>
