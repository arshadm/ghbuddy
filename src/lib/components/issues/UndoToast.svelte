<!-- The result of the last change, bottom right, with Undo (spec §6.8). -->
<script lang="ts">
	import type { ProjectSession } from '#lib/project/session.svelte.js';

	let { session }: { session: ProjectSession } = $props();

	// Disappears after a while (errors stay longer); a new toast restarts the clock.
	$effect(() => {
		const t = session.toast;
		if (!t) return;
		const timer = setTimeout(() => session.toast?.id === t.id && session.dismiss(), t.error ? 15_000 : 8_000);
		return () => clearTimeout(timer);
	});
</script>

{#if session.toast}
	{@const t = session.toast}
	<div
		role={t.error ? 'alert' : 'status'}
		class="fixed right-4 bottom-4 z-40 flex max-w-md items-center gap-3 rounded-md border px-3 py-2 text-sm shadow-lg {t.error ? 'border-bad/50 bg-bg text-bad' : 'border-line bg-bg'}"
	>
		<span class="min-w-0 flex-1">{t.message}</span>
		{#if t.undo}
			<button class="shrink-0 font-medium text-accent hover:underline" onclick={() => session.undo(t.undo!)}>{t.error ? 'Undo those' : 'Undo'}</button>
		{/if}
		<button class="shrink-0 text-muted hover:text-fg" aria-label="Dismiss" onclick={() => session.dismiss()}><span class="icon-[lucide--x] size-4"></span></button>
	</div>
{/if}
