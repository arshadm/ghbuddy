<script lang="ts">
	import type { Snippet } from 'svelte';
	import { requestRefresh } from '#lib/refresh.svelte.js';

	let { title, loading = false, children }: { title: string; loading?: boolean; children?: Snippet } = $props();
	const shortcut = navigator.userAgent.includes('Mac') ? '⌘R' : 'Ctrl+R';
</script>

<header class="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-bg/95 px-6 py-3 backdrop-blur">
	<h1 class="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
	{@render children?.()}
	<button class="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-muted hover:text-fg" title="Refresh ({shortcut})" onclick={requestRefresh}>
		<span class="icon-[lucide--refresh-cw] size-4 {loading ? 'animate-spin' : ''}"></span>
	</button>
</header>
