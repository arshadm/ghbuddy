<!-- The filter bar (spec §4.6), shared by both tabs and remembered per project. -->
<script lang="ts">
	import { choices as choicesOf, isActive } from '#lib/project/filter.js';
	import type { Filters, ProjectData } from '#lib/project/types.js';

	let {
		data,
		filters,
		priorityPrefix,
		me,
		onchange,
		children,
	}: {
		data: ProjectData;
		filters: Filters;
		priorityPrefix: string;
		me: string | null;
		onchange: (f: Filters) => void;
		/** Extra controls at the end (e.g. "Show closed"). */
		children?: import('svelte').Snippet;
	} = $props();

	const c = $derived(choicesOf(data, priorityPrefix));
	const active = $derived(isActive(filters));
	let open = $state<'types' | 'labels' | 'assignee' | 'priorities' | null>(null);
	let labelFilter = $state('');

	// Search: typed locally, saved shortly after typing stops.
	let q = $state('');
	let lastSaved = '';
	$effect(() => {
		const v = filters.q ?? '';
		if (v !== lastSaved) q = lastSaved = v;
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	function typed() {
		clearTimeout(timer);
		timer = setTimeout(() => {
			lastSaved = q;
			set({ q: q || undefined });
		}, 200);
	}

	function set(patch: Partial<Filters>) {
		const next: Filters = { ...filters, ...patch };
		for (const k of Object.keys(next) as (keyof Filters)[]) {
			const v = next[k];
			if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete next[k];
		}
		onchange(next);
	}
	function toggle(key: 'types' | 'labels' | 'priorities', v: string) {
		const cur = filters[key] ?? [];
		set({ [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
	}
	function clear() {
		q = lastSaved = '';
		clearTimeout(timer);
		onchange({});
	}
	const count = (key: 'types' | 'labels' | 'priorities') => filters[key]?.length ?? 0;
	const assigneeLabel = $derived(filters.assignee === 'me' ? 'Me' : filters.assignee === 'none' ? 'Unassigned' : (filters.assignee ?? 'Anyone'));

	function onwindowclick(e: MouseEvent) {
		if (open && !(e.target as HTMLElement).closest('[data-filter-pop]')) open = null;
	}
</script>

<svelte:window onclick={onwindowclick} onkeydown={(e) => e.key === 'Escape' && open && (open = null)} />

{#snippet trigger(key: 'types' | 'labels' | 'assignee' | 'priorities', label: string, n: number)}
	<button
		class="flex items-center gap-1 rounded-md border px-2 py-0.5 {n ? 'border-accent/60 bg-accent/10 text-fg' : 'border-line text-muted hover:text-fg'}"
		aria-expanded={open === key}
		onclick={() => ((open = open === key ? null : key), (labelFilter = ''))}
	>
		{label}{#if n}<span class="rounded-full bg-accent px-1.5 text-[10px] leading-4 text-white">{n}</span>{/if}
		<span class="icon-[lucide--chevron-down] size-3"></span>
	</button>
{/snippet}

{#snippet check(on: boolean, label: string, run: () => void, extra?: import('svelte').Snippet)}
	<button class="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-panel" role="menuitemcheckbox" aria-checked={on} onclick={run}>
		<span class="{on ? 'icon-[lucide--check]' : ''} size-3.5 shrink-0 text-accent"></span>
		{#if extra}{@render extra()}{/if}<span class="truncate">{label}</span>
	</button>
{/snippet}

<div class="flex flex-wrap items-center gap-2 border-b border-line px-6 py-1.5 text-xs" role="search" aria-label="Filters">
	<span class="relative">
		<span class="pointer-events-none absolute top-1/2 left-2 icon-[lucide--search] size-3.5 -translate-y-1/2 text-muted"></span>
		<input
			class="w-56 rounded-md border border-line bg-bg py-0.5 pr-2 pl-7 text-sm"
			placeholder="Search #123 or title…"
			aria-label="Search issues"
			bind:value={q}
			oninput={typed}
			onkeydown={(e) => e.key === 'Escape' && q && (e.stopPropagation(), (q = ''), typed())}
		/>
	</span>

	<span class="relative" data-filter-pop>
		{@render trigger('types', 'Type', count('types'))}
		{#if open === 'types'}
			<div class="absolute top-7 left-0 z-30 w-48 rounded-md border border-line bg-bg py-1 text-sm shadow-lg" role="menu">
				{#each c.types as t (t)}{@render check(!!filters.types?.includes(t), t, () => toggle('types', t))}{/each}
				{@render check(!!filters.types?.includes(''), 'No type', () => toggle('types', ''))}
			</div>
		{/if}
	</span>

	<span class="relative" data-filter-pop>
		{@render trigger('labels', 'Labels', count('labels'))}
		{#if open === 'labels'}
			<div class="absolute top-7 left-0 z-30 w-64 rounded-md border border-line bg-bg text-sm shadow-lg" role="menu">
				<!-- svelte-ignore a11y_autofocus -->
				<input class="w-full border-b border-line bg-transparent px-3 py-1.5 outline-none" placeholder="Filter labels" autofocus bind:value={labelFilter} />
				<div class="max-h-72 overflow-y-auto py-1">
					{#each c.labels as [group, names] (group)}
						{@const shown = names.filter((l) => l.toLowerCase().includes(labelFilter.toLowerCase()))}
						{#if shown.length}
							<div class="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold text-muted">{group}</div>
							{#each shown as l (l)}{@render check(!!filters.labels?.includes(l), l, () => toggle('labels', l))}{/each}
						{/if}
					{/each}
				</div>
				<p class="border-t border-line px-3 py-1 text-[11px] text-muted">Issues with all the picked labels.</p>
			</div>
		{/if}
	</span>

	<span class="relative" data-filter-pop>
		{@render trigger('assignee', `Assignee: ${assigneeLabel}`, filters.assignee ? 1 : 0)}
		{#if open === 'assignee'}
			<div class="absolute top-7 left-0 z-30 max-h-80 w-52 overflow-y-auto rounded-md border border-line bg-bg py-1 text-sm shadow-lg" role="menu">
				{@render check(!filters.assignee, 'Anyone', () => ((open = null), set({ assignee: undefined })))}
				{#if me}{@render check(filters.assignee === 'me', 'Me', () => ((open = null), set({ assignee: 'me' })))}{/if}
				{@render check(filters.assignee === 'none', 'Unassigned', () => ((open = null), set({ assignee: 'none' })))}
				{#if c.people.length}<div class="my-1 border-t border-line"></div>{/if}
				{#each c.people as p (p.login)}
					{#snippet avatar()}<img src={p.avatarUrl} alt="" class="size-4 rounded-full" />{/snippet}
					{@render check(filters.assignee === p.login, p.login, () => ((open = null), set({ assignee: p.login })), avatar)}
				{/each}
			</div>
		{/if}
	</span>

	<span class="relative" data-filter-pop>
		{@render trigger('priorities', 'Priority', count('priorities'))}
		{#if open === 'priorities'}
			<div class="absolute top-7 left-0 z-30 w-40 rounded-md border border-line bg-bg py-1 text-sm shadow-lg" role="menu">
				{#each c.priorities as p (p)}{@render check(!!filters.priorities?.includes(p), p, () => toggle('priorities', p))}{/each}
				{@render check(!!filters.priorities?.includes(''), 'None', () => toggle('priorities', ''))}
			</div>
		{/if}
	</span>

	{#if children}{@render children()}{/if}

	{#if active}
		<span class="ml-auto flex items-center gap-1.5 rounded-full bg-accent/15 px-2 py-0.5 font-medium text-accent">
			<span class="icon-[lucide--filter] size-3"></span>Filtered
			<button class="hover:underline" onclick={clear}>· Clear</button>
		</span>
	{/if}
</div>
