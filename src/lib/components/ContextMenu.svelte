<!-- A right-click menu at the pointer. Closes on a choice, Escape, a click elsewhere or scrolling. -->
<script lang="ts">
	/** An action, or a heading over the actions after it. */
	export type MenuItem = { label: string; icon?: string; run: () => void } | { heading: string };

	let { x, y, items, onclose }: { x: number; y: number; items: MenuItem[]; onclose: () => void } = $props();

	let menu = $state<HTMLElement | null>(null);
	// Kept inside the window.
	const left = $derived(Math.min(x, window.innerWidth - (menu?.offsetWidth ?? 200) - 8));
	const top = $derived(Math.min(y, window.innerHeight - (menu?.offsetHeight ?? 100) - 8));

	$effect(() => {
		menu?.querySelector('button')?.focus();
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const buttons = [...(menu?.querySelectorAll('button') ?? [])];
			const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
			buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
		}
	}
</script>

<svelte:window {onkeydown} onpointerdown={(e) => !menu?.contains(e.target as Node) && onclose()} onblur={onclose} onwheel={onclose} />

<div bind:this={menu} role="menu" class="fixed z-50 min-w-48 rounded-md border border-line bg-bg p-1 text-sm shadow-lg" style="left: {left}px; top: {top}px">
	{#each items as item, i ('heading' in item ? `h${i}:${item.heading}` : item.label)}
		{#if 'heading' in item}
			<div class="px-2 pt-2 pb-1 text-xs font-medium text-muted {i ? 'mt-1 border-t border-line' : ''}">{item.heading}</div>
		{:else}
		<button
			role="menuitem"
			class="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-panel focus:bg-panel focus:outline-none"
			onclick={() => {
				// Take the action before closing: closing unmounts this menu and its items.
				const run = item.run;
				onclose();
				run();
			}}
		>
			{#if item.icon}<span class="{item.icon} size-4 text-muted"></span>{/if}{item.label}
		</button>
		{/if}
	{/each}
</div>
