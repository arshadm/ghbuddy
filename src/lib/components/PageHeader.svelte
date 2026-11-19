<script lang="ts">
	import type { Snippet } from 'svelte';
	import { requestRefresh } from '#lib/refresh.svelte.js';
	import { ago } from '#lib/time.js';

	let {
		title,
		loading = false,
		updated = null,
		children,
	}: {
		title: string;
		loading?: boolean;
		/** When the page's data was last fetched. */
		updated?: Date | null;
		children?: Snippet;
	} = $props();
	const shortcut = navigator.userAgent.includes('Mac') ? '⌘R' : 'Ctrl+R';

	// Re-render "updated … ago" as time passes.
	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(t);
	});
</script>

<header class="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-bg/95 px-6 py-3 backdrop-blur">
	<h1 class="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
	{@render children?.()}
	<button
		class="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-sm text-muted hover:text-fg disabled:opacity-60"
		title="Fetch the latest from GitHub ({shortcut}){updated ? ` · updated ${ago(updated.toISOString(), now)}` : ''}"
		disabled={loading}
		onclick={requestRefresh}
	>
		<span class="icon-[lucide--refresh-cw] size-4 {loading ? 'animate-spin' : ''}"></span>
		{loading ? 'Refreshing…' : 'Refresh'}
	</button>
</header>
