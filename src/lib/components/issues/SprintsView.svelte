<!-- Sprints view (spec §4.1): the current and upcoming sprints, the backlog and
     past sprints, each listing its issues as sub-issue trees. Ancestors planned
     elsewhere show as faded ghosts. Read-only for now (planning by drag comes next). -->
<script lang="ts">
	import type { Resolved } from '#lib/project/roles.js';
	import { sprintRange, sprintWhen } from '#lib/project/sprints.js';
	import { buildSections, rowCollapseKey, type Row, type Section, type SectionKey } from '#lib/project/tree.js';
	import type { ProjectData, ProjectPrefs } from '#lib/project/types.js';
	import { setProjectPrefs } from '#lib/settings.svelte.js';
	import { tick } from 'svelte';
	import IssueMeta from './IssueMeta.svelte';
	import TypeMark from './TypeMark.svelte';

	let {
		data,
		r,
		prefs,
		projectKey,
		today,
		selected,
		onselect,
	}: {
		data: ProjectData;
		r: Resolved;
		prefs: ProjectPrefs;
		projectKey: string;
		today: string;
		selected: string | null;
		onselect: (issueId: string | null) => void;
	} = $props();

	const collapsed = $derived(new Set(prefs.collapsed ?? []));
	const sections = $derived(
		buildSections({
			items: data.items,
			sprintFieldId: r.sprint?.id ?? null,
			iterations: r.sprint?.iterations ?? [],
			today,
			showClosed: prefs.showClosed ?? false,
			collapsed,
		}),
	);
	const upcoming = $derived(sections.filter((s) => s.group === 'upcoming'));
	const past = $derived(sections.filter((s) => s.group === 'past'));
	let showOlder = $state(false);

	/** Open by default: the current sprint, the first two upcoming, the backlog. */
	function isOpen(s: Section): boolean {
		const saved = prefs.sectionOpen?.[s.key];
		if (saved !== undefined) return saved;
		if (s.group === 'current' || s.group === 'backlog') return true;
		if (s.group === 'upcoming') return upcoming.indexOf(s) < 2;
		return false;
	}
	const setOpen = (s: Section, open: boolean) => setProjectPrefs(projectKey, { sectionOpen: { ...prefs.sectionOpen, [s.key]: open } });

	function toggleRow(row: Row, section: SectionKey) {
		const k = rowCollapseKey(row.id, section);
		const next = new Set(collapsed);
		if (next.has(k)) next.delete(k);
		else next.add(k);
		setProjectPrefs(projectKey, { collapsed: [...next] });
	}

	function sectionName(key: SectionKey): string {
		if (key === 'backlog') return 'Backlog';
		return r.sprint?.iterations.find((i) => `sprint:${i.id}` === key)?.title ?? 'another sprint';
	}
	function ghostNote(row: Row): string {
		const g = row.ghost!;
		if ('outside' in g) return 'not in this project';
		if ('hidden' in g) return 'closed';
		return `in ${sectionName(g.section)}`;
	}
	const statusName = (row: Row) => {
		const id = r.status && row.item ? row.item.values[r.status.id] : undefined;
		return r.status?.options.find((o) => o.id === id)?.name ?? null;
	};

	// Keyboard: the visible rows in order, across open sections.
	const shownSections = $derived([...sections.filter((s) => s.group !== 'past'), ...past.slice(0, showOlder ? past.length : 3)]);
	const flat = $derived(shownSections.filter(isOpen).flatMap((s) => s.rows.map((row) => ({ row, section: s.key }))));
	let cursor = $state<{ id: string; section: SectionKey } | null>(null);
	let list = $state<HTMLElement | null>(null);

	function select(row: Row, section: SectionKey) {
		cursor = { id: row.id, section };
		onselect(row.id);
	}

	async function onkeydown(e: KeyboardEvent) {
		if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
		const i = cursor ? flat.findIndex((f) => f.row.id === cursor!.id && f.section === cursor!.section) : -1;
		const cur = i >= 0 ? flat[i] : null;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const next = flat[e.key === 'ArrowDown' ? Math.min(flat.length - 1, i + 1) : Math.max(0, i - 1)];
			if (!next) return;
			select(next.row, next.section);
			await tick();
			list?.querySelector(`[data-row="${CSS.escape(`${next.section}|${next.row.id}`)}"]`)?.scrollIntoView({ block: 'nearest' });
		} else if (cur && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && cur.row.hasChildren) {
			e.preventDefault();
			if ((e.key === 'ArrowLeft') !== cur.row.collapsed) toggleRow(cur.row, cur.section);
		} else if (cur && e.key === 'Enter') {
			e.preventDefault();
			const url = cur.row.item?.issue.url ?? cur.row.ref?.url;
			if (url) list?.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(url)}"]`)?.click();
		}
	}
</script>

{#snippet header(s: Section)}
	{@const open = isOpen(s)}
	{@const it = s.iteration}
	<button class="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-panel" aria-expanded={open} onclick={() => setOpen(s, !open)}>
		<span class="{open ? 'icon-[lucide--chevron-down]' : 'icon-[lucide--chevron-right]'} size-4 shrink-0 text-muted"></span>
		<span class="font-semibold">{it ? it.title : 'Backlog'}</span>
		{#if s.group === 'current'}
			<span class="rounded-full bg-accent/15 px-2 text-xs font-medium text-accent">Current</span>
		{/if}
		{#if it}
			<span class="text-sm text-muted">{sprintRange(it)}{s.group === 'current' || s.group === 'upcoming' ? ` · ${sprintWhen(it, today)}` : ''}</span>
		{/if}
		<span class="ml-auto flex items-center gap-3 text-xs text-muted">
			<span>{s.group === 'backlog' ? s.planned - s.closed : s.planned} issue{(s.group === 'backlog' ? s.planned - s.closed : s.planned) === 1 ? '' : 's'}{s.group !== 'backlog' && s.closed ? ` · ${s.closed} done` : ''}</span>
			{#if s.group !== 'backlog' && s.planned}
				<span class="h-1.5 w-20 overflow-hidden rounded-full bg-line" title="{s.closed} of {s.planned} closed">
					<span class="block h-full bg-ok" style="width: {(s.closed / s.planned) * 100}%"></span>
				</span>
			{/if}
		</span>
	</button>
{/snippet}

{#snippet row(row: Row, s: Section)}
	{@const issue = row.item?.issue}
	{@const isSel = selected === row.id && !row.ghost}
	{@const closed = issue?.state === 'CLOSED'}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		role="treeitem"
		tabindex="-1"
		aria-selected={isSel}
		aria-expanded={row.hasChildren ? !row.collapsed : undefined}
		data-row="{s.key}|{row.id}"
		class="group/row flex min-w-0 items-center gap-2 py-1 pr-4 text-sm {isSel ? 'bg-accent/15' : cursor?.id === row.id && cursor.section === s.key ? 'bg-panel' : 'hover:bg-panel'} {row.ghost ? 'opacity-50' : ''}"
		style="padding-left: {16 + row.depth * 16}px"
		title={row.ghost ? `Planned ${ghostNote(row)}` : undefined}
		onclick={() => select(row, s.key)}
	>
		{#if row.hasChildren}
			<button
				class="flex size-4 shrink-0 items-center justify-center text-muted hover:text-fg"
				aria-label={row.collapsed ? 'Expand' : 'Collapse'}
				onclick={(e) => {
					e.stopPropagation();
					toggleRow(row, s.key);
				}}
			>
				<span class="{row.collapsed ? 'icon-[lucide--chevron-right]' : 'icon-[lucide--chevron-down]'} size-3.5"></span>
			</button>
		{:else}
			<span class="w-4 shrink-0"></span>
		{/if}
		{#if issue}
			<TypeMark type={issue.issueType} {closed} epicType={r.epicType} />
			<a href={issue.url} class="shrink-0 font-mono text-xs text-muted hover:text-accent" onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()}>#{issue.number}</a>
			<span class="min-w-0 flex-1 truncate {closed ? 'text-muted line-through' : ''}" title={issue.title}>{issue.title}</span>
			{#if row.ghost}
				<span class="shrink-0 text-xs text-muted italic">{ghostNote(row)}</span>
			{:else}
				<span class="flex shrink-0 items-center gap-1.5">
					<IssueMeta {issue} prefix={r.priorityPrefix} />
					{#if s.group !== 'backlog' && statusName(row)}
						<span class="w-20 truncate text-right text-[11px] text-muted" title="Status">{statusName(row)}</span>
					{/if}
				</span>
			{/if}
		{:else if row.ref}
			<TypeMark type={row.ref.issueType} epicType={r.epicType} />
			<a href={row.ref.url} class="shrink-0 font-mono text-xs text-muted hover:text-accent" onclick={(e) => e.stopPropagation()}>#{row.ref.number}</a>
			<span class="min-w-0 flex-1 truncate">{row.ref.title}</span>
			<span class="shrink-0 text-xs text-muted italic">{ghostNote(row)}</span>
		{/if}
	</div>
{/snippet}

{#snippet section(s: Section)}
	<section class="border-b border-line" aria-label={s.iteration?.title ?? 'Backlog'}>
		{@render header(s)}
		{#if isOpen(s)}
			{#if s.rows.length}
				<div role="group" class="pb-2">
					{#each s.rows as r_ (r_.key)}{@render row(r_, s)}{/each}
				</div>
			{:else}
				<p class="px-11 pb-3 text-sm text-muted">{s.group === 'backlog' ? 'The backlog is empty.' : 'Nothing planned yet.'}</p>
			{/if}
		{/if}
	</section>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div bind:this={list} class="min-h-0 flex-1 overflow-y-auto focus:outline-none" role="tree" aria-label="Sprints and backlog" tabindex="0" {onkeydown}>
	{#if !r.sprint}
		<p class="m-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
			This project has no iteration field, so there are no sprints: everything is in the backlog. Add one (e.g. "Sprint") in the project's settings on GitHub.
		</p>
	{/if}
	{#each sections.filter((s) => s.group === 'current' || s.group === 'upcoming') as s (s.key)}{@render section(s)}{/each}
	{#if r.sprint && upcoming.length < 2}
		<p class="border-b border-line px-11 py-2 text-xs text-muted">
			Only {upcoming.length} sprint{upcoming.length === 1 ? '' : 's'} ahead ·
			<a href="{data.url}/settings" class="text-accent hover:underline">Add sprints on GitHub ↗</a>
		</p>
	{/if}
	{#each sections.filter((s) => s.group === 'backlog') as s (s.key)}{@render section(s)}{/each}
	{#if past.length}
		<div class="px-4 pt-3 pb-1 text-xs font-medium tracking-wide text-muted uppercase">Past sprints</div>
		{#each past.slice(0, showOlder ? past.length : 3) as s (s.key)}{@render section(s)}{/each}
		{#if past.length > 3}
			<button class="px-4 py-2 text-sm text-accent hover:underline" onclick={() => (showOlder = !showOlder)}>
				{showOlder ? 'Show fewer' : `Show ${past.length - 3} older`}
			</button>
		{/if}
	{/if}
	{#if data.pullRequests || data.drafts}
		<p class="px-4 py-3 text-xs text-muted">
			{[data.pullRequests && `${data.pullRequests} pull request${data.pullRequests === 1 ? '' : 's'}`, data.drafts && `${data.drafts} draft${data.drafts === 1 ? '' : 's'}`].filter(Boolean).join(' and ')} in this project aren't shown.
		</p>
	{/if}
</div>
