<!-- One inbox section. Rows are dragged to reorder or to move between sections
     (to and from "Review in progress"); Alt+↑/↓ reorders a focused row. The page
     decides what a drop does. -->
<script lang="ts">
	import type { PrSummary } from '#lib/api.js';
	import { drag } from '#lib/drag.svelte.js';
	import type { Section } from '#lib/inbox.js';
	import type { Grouped } from '#lib/stacks.js';
	import { ago } from '#lib/time.js';
	import type { Snippet } from 'svelte';
	import StatusIcon from './StatusIcon.svelte';

	let {
		title,
		section,
		prs,
		grouped,
		parents,
		empty,
		accent = false,
		accepts,
		onmove,
		action,
		header,
	}: {
		title: string;
		section: Section;
		prs: PrSummary[];
		/** Repo groups and stack depths for `prs` (same order). */
		grouped: Grouped;
		/** The PR each stacked PR builds on (may be in another section). */
		parents: Map<string, PrSummary>;
		empty: string;
		accent?: boolean;
		/** Whether the PR being dragged (from `from`) may drop here. */
		accepts: (url: string, from: Section) => boolean;
		/** Drop `url` (from section `from`) at gap `gap` of this section. */
		onmove: (url: string, from: Section, gap: number) => void;
		/** Hover button per row (start or finish reviewing it). */
		action?: { icon: string; label: string; run: (pr: PrSummary) => void };
		header?: Snippet;
	} = $props();

	/** The gap a drop would land in (0: before the first row). */
	let gap = $state<number | null>(null);

	const dragged = $derived(drag.current);
	const draggingHere = $derived(dragged?.from === section ? prs.findIndex((p) => p.url === dragged.url) : -1);
	const droppable = $derived(dragged !== null && accepts(dragged.url, dragged.from));

	function href(pr: PrSummary) {
		return `/pr?repo=${encodeURIComponent(pr.repository.nameWithOwner)}&number=${pr.number}`;
	}

	function onDragStart(e: DragEvent, pr: PrSummary) {
		drag.current = { url: pr.url, from: section };
		e.dataTransfer!.effectAllowed = 'move';
		e.dataTransfer!.setData('text/plain', pr.url);
	}

	function over(e: DragEvent, at: number) {
		if (!droppable) return;
		e.preventDefault();
		e.dataTransfer!.dropEffect = 'move';
		gap = at;
	}

	function overRow(e: DragEvent, i: number) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		over(e, e.clientY < r.top + r.height / 2 ? i : i + 1);
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		const d = drag.current;
		if (d && gap !== null && droppable) onmove(d.url, d.from, gap);
		end();
	}

	function end() {
		drag.current = null;
		gap = null;
	}

	function leave(e: DragEvent) {
		if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) gap = null;
	}

	function onKeydown(e: KeyboardEvent, pr: PrSummary, i: number) {
		if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
		e.preventDefault();
		const to = e.key === 'ArrowUp' ? i - 1 : i + 2;
		if (to < 0 || to > prs.length) return;
		onmove(pr.url, section, to);
		const target = e.key === 'ArrowUp' ? i - 1 : i + 1;
		requestAnimationFrame(() => document.getElementById(`pr-${section}-${target}`)?.focus());
	}

	const groupAt = $derived(new Map(grouped.groups.map((g) => [g.start, g])));

	/** No line where the dragged row already is. */
	const shows = (g: number) => gap === g && droppable && !(draggingHere >= 0 && (g === draggingHere || g === draggingHere + 1));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
	class="mb-8 rounded-lg transition-colors {droppable && dragged?.from !== section ? 'bg-accent/5 outline-2 outline-offset-4 outline-accent/40 outline-dashed' : ''}"
	ondragover={(e) => prs.length === 0 && over(e, 0)}
	ondrop={onDrop}
	ondragleave={leave}
>
	<h2 class="mb-2 flex items-center gap-2 text-sm font-semibold tracking-wide uppercase {accent ? 'text-accent' : 'text-muted'}">
		{title}
		<span class="rounded-full bg-panel px-2 text-xs font-normal">{prs.length}</span>
		<span class="ml-auto flex items-center gap-3 text-xs font-normal tracking-normal normal-case">{@render header?.()}</span>
	</h2>
	{#if prs.length === 0}
		<p class="rounded-md border border-dashed border-line p-4 text-muted {shows(0) ? 'border-accent text-accent' : ''}">{empty}</p>
	{:else}
		<ul class="divide-y divide-line overflow-hidden rounded-md border {accent ? 'border-accent/50' : 'border-line'}">
			{#each prs as pr, i (pr.url)}
				{@const g = groupAt.get(i)}
				{@const depth = grouped.depth.get(pr.url) ?? 0}
				{@const parent = parents.get(pr.url)}
				{#if g}
					<li class="flex items-center gap-2 bg-panel/60 px-3 py-1 text-xs text-muted" data-repo={g.repo}>
						<span class="icon-[lucide--book-marked] size-3.5" aria-hidden="true"></span>
						<span class="font-medium text-fg/80">{g.repo}</span>
						<span>{g.count}</span>
					</li>
				{/if}
				<li
					draggable="true"
					class="group relative {draggingHere === i ? 'opacity-40' : ''}"
					ondragstart={(e) => onDragStart(e, pr)}
					ondragover={(e) => overRow(e, i)}
					ondragend={end}
				>
					{#if shows(i)}<div class="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-accent"></div>{/if}
					{#if i === prs.length - 1 && shows(prs.length)}<div class="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-0.5 bg-accent"></div>{/if}
					<a
						id={`pr-${section}-${i}`}
						href={href(pr)}
						draggable="false"
						title="Drag to reorder or move, or Alt+↑/↓"
						style:padding-left="{0.25 + depth * 1.5}rem"
						class="flex items-center gap-3 py-2.5 pr-3 hover:bg-panel focus-visible:bg-panel focus-visible:outline-none"
						onkeydown={(e) => onKeydown(e, pr, i)}
					>
						<span class="icon-[lucide--grip-vertical] size-4 shrink-0 cursor-grab text-muted opacity-0 group-hover:opacity-100" aria-hidden="true"></span>
						{#if depth > 0}<span class="icon-[lucide--corner-down-right] -ml-2 size-4 shrink-0 text-muted" aria-hidden="true"></span>{/if}
						<StatusIcon state={pr.commits.nodes[0]?.commit.statusCheckRollup?.state} />
						<div class="min-w-0 flex-1">
							<div class="flex items-center gap-2">
								<span class="truncate font-medium">{pr.title}</span>
								{#if pr.isDraft}<span class="rounded border border-line px-1.5 text-xs text-muted">Draft</span>{/if}
							</div>
							<div class="mt-0.5 truncate text-xs text-muted">
								#{pr.number} · {pr.author?.login ?? 'ghost'} · updated {ago(pr.updatedAt)}{#if parent}{' · '}<span title="Stacked: based on {parent.headRefName}">on #{parent.number}</span>{/if}
							</div>
						</div>
						{#if pr.reviewDecision}
							<StatusIcon state={pr.reviewDecision} />
						{/if}
						<span class="w-24 shrink-0 text-right font-mono text-xs">
							<span class="text-ok">+{pr.additions}</span>
							<span class="text-bad">−{pr.deletions}</span>
						</span>
						{#if action}
							<button
								class="flex size-6 shrink-0 items-center justify-center rounded text-muted opacity-0 group-hover:opacity-100 hover:bg-bg hover:text-accent focus-visible:opacity-100"
								title={action.label}
								aria-label={action.label}
								onclick={(e) => {
									e.preventDefault();
									e.stopPropagation();
									action.run(pr);
								}}
							>
								<span class="{action.icon} size-4"></span>
							</button>
						{/if}
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</section>
