<!-- Board view (spec §4.2): one sprint as Status columns. Read-only for now
     (moving cards comes in a later step). -->
<script lang="ts">
	import { boardColumns, type Card } from '#lib/project/board.js';
	import { typeColor } from '#lib/project/look.js';
	import { epicOf, indexByIssue, type Resolved } from '#lib/project/roles.js';
	import { boardSprint, classifySprints, sprintRange, sprintWhen } from '#lib/project/sprints.js';
	import type { Item, ProjectData, ProjectPrefs } from '#lib/project/types.js';
	import { setProjectPrefs } from '#lib/settings.svelte.js';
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

	const iterations = $derived(r.sprint?.iterations ?? []);
	const groups = $derived(classifySprints(iterations, today));
	/** Picker: recent past (3), current, upcoming. */
	const choices = $derived([...groups.past.slice(0, 3).reverse(), ...(groups.current ? [groups.current] : []), ...groups.upcoming]);
	const sprint = $derived(boardSprint(iterations, today, prefs.boardSprint));
	const automatic = $derived(boardSprint(iterations, today));
	function pick(id: string) {
		setProjectPrefs(projectKey, { boardSprint: id === automatic?.id ? undefined : id });
	}

	const columns = $derived(r.sprint && r.status && sprint ? boardColumns(data.items, r.sprint.id, sprint.id, r.status, r.roles) : []);
	const byIssue = $derived(indexByIssue(data.items));
	const total = $derived(columns.reduce((n, c) => n + c.cards.length, 0));

	function context(item: Item): { epic: { title: string; color: string } | null; parent: string | null } {
		const e = epicOf(item.issue, byIssue, r.epicType);
		const epic = e ? ('issue' in e ? e.issue : e) : null;
		const p = item.issue.parent;
		return { epic: epic && { title: epic.title, color: typeColor(epic.issueType) }, parent: p && p.id !== epic?.id ? `#${p.number} ${p.title}` : null };
	}

	function note(c: Card): string | null {
		const n = c.note;
		if (!n) return null;
		if (n === 'noStatus') return 'No status';
		if (n === 'backlog') return 'Status: Backlog';
		if (n === 'openInDone') return 'Still open';
		return `Status on GitHub: ${n.closedWithStatus}`;
	}
</script>

<div class="flex min-h-0 flex-1 flex-col">
	{#if !r.sprint}
		<p class="m-6 text-sm text-muted">This project has no iteration field, so there's no sprint board. Add one (e.g. "Sprint") in the project's settings on GitHub.</p>
	{:else if !r.status}
		<p class="m-6 text-sm text-muted">This project has no single-select Status field to make columns from. Pick one in Settings → Projects.</p>
	{:else if !sprint}
		<p class="m-6 text-sm text-muted">No sprints yet. <a href="{data.url}/settings" class="text-accent hover:underline">Add sprints on GitHub ↗</a></p>
	{:else}
		<div class="flex items-center gap-3 border-b border-line px-6 py-2 text-sm">
			<select class="rounded-md border border-line bg-bg px-2 py-1 font-medium" value={sprint.id} onchange={(e) => pick(e.currentTarget.value)} aria-label="Sprint">
				{#each choices as it (it.id)}
					<option value={it.id}>{it.title}{it.id === groups.current?.id ? ' (current)' : ''}</option>
				{/each}
			</select>
			{#if sprint.id === groups.current?.id}<span class="rounded-full bg-accent/15 px-2 text-xs font-medium text-accent">Current</span>{/if}
			<span class="text-muted">{sprintRange(sprint)} · {sprintWhen(sprint, today)} · {total} issue{total === 1 ? '' : 's'}</span>
		</div>
		<div class="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
			{#each columns as col (col.optionId)}
				<section class="flex w-72 shrink-0 flex-col rounded-lg border border-line bg-panel" aria-label={col.name}>
					<header class="flex items-center gap-2 px-3 py-2 text-sm font-semibold">
						{col.name}
						<span class="rounded-full bg-bg px-1.5 text-xs font-normal text-muted">{col.cards.length}</span>
					</header>
					<div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
						{#each col.cards as card (card.item.id)}
							{@const issue = card.item.issue}
							{@const ctx = context(card.item)}
							{@const closed = issue.state === 'CLOSED'}
							<!-- svelte-ignore a11y_click_events_have_key_events -->
							<div
								role="button"
								tabindex="0"
								class="cursor-default rounded-md border bg-bg p-2.5 text-sm shadow-sm {selected === issue.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-muted'}"
								aria-label="#{issue.number} {issue.title}"
								onclick={() => onselect(issue.id)}
								onkeydown={(e) => e.key === 'Enter' && onselect(issue.id)}
							>
								<div class="flex items-start gap-1.5">
									<span class="mt-1 flex shrink-0"><TypeMark type={issue.issueType} {closed} epicType={r.epicType} /></span>
									<a href={issue.url} class="mt-px shrink-0 font-mono text-xs text-muted hover:text-accent" onclick={(e) => e.stopPropagation()}>#{issue.number}</a>
									<span class="line-clamp-3 min-w-0 flex-1 {closed ? 'text-muted' : ''}">{issue.title}</span>
								</div>
								{#if ctx.epic}
									<div class="mt-1.5 flex items-center gap-1 truncate text-xs text-muted" title="Epic">
										<span class="size-2 shrink-0 rotate-45 rounded-[1px]" style="background: {ctx.epic.color}"></span><span class="truncate">{ctx.epic.title}</span>
									</div>
								{/if}
								{#if ctx.parent}
									<div class="mt-0.5 truncate text-xs text-muted" title="Parent issue">⤷ {ctx.parent}</div>
								{/if}
								<div class="mt-2 flex flex-wrap items-center gap-1.5">
									<IssueMeta {issue} prefix={r.priorityPrefix} maxLabels={2} />
								</div>
								{#if note(card)}
									<div class="mt-1.5 text-[11px] text-warn">{note(card)}</div>
								{/if}
							</div>
						{:else}
							<p class="px-1 py-4 text-center text-xs text-muted">Nothing here</p>
						{/each}
					</div>
				</section>
			{/each}
		</div>
		{#if data.pullRequests || data.drafts}
			<p class="px-6 pb-2 text-xs text-muted">
				Pull requests and drafts in this project ({data.pullRequests + data.drafts}) aren't shown.
			</p>
		{/if}
	{/if}
</div>
