<!-- Board view (spec §4.2): one sprint as Status columns, optionally in Epic
     swimlanes. Cards move by drag and drop or the right-click menu; Done closes
     and reopens issues (spec §6.4). -->
<script lang="ts">
	import ContextMenu, { type MenuItem } from '#lib/components/ContextMenu.svelte';
	import { boardColumns, boardLanes, type Card, type Lane, type LaneEpic } from '#lib/project/board.js';
	import { typeColor } from '#lib/project/look.js';
	import { isInvalid, planBoardMove, planState, type Plan } from '#lib/project/plan.js';
	import { epicOf, indexByIssue, type Resolved } from '#lib/project/roles.js';
	import { boardSprint, classifySprints, sprintRange, sprintWhen } from '#lib/project/sprints.js';
	import type { Item, ProjectData, ProjectPrefs } from '#lib/project/types.js';
	import { setProjectPrefs } from '#lib/settings.svelte.js';
	import IssueMeta from './IssueMeta.svelte';
	import RolloverPrompt from './RolloverPrompt.svelte';
	import TypeMark from './TypeMark.svelte';

	let {
		data,
		r,
		prefs,
		projectKey,
		today,
		selected,
		onselect,
		onplan,
		match = null,
	}: {
		data: ProjectData;
		r: Resolved;
		prefs: ProjectPrefs;
		projectKey: string;
		today: string;
		selected: string | null;
		onselect: (issueId: string | null) => void;
		onplan: (plan: Plan) => void;
		/** The filter (spec §4.6): only matching cards show. */
		match?: ((item: Item) => boolean) | null;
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

	const allColumns = $derived(r.sprint && r.status && sprint ? boardColumns(data.items, r.sprint.id, sprint.id, r.status, r.roles) : []);
	/** Per column, how many cards there are before filtering ("2 of 5"). */
	const unfiltered = $derived(new Map(allColumns.map((c) => [c.optionId, c.cards.length])));
	const columns = $derived(match ? allColumns.map((c) => ({ ...c, cards: c.cards.filter((x) => match(x.item)) })) : allColumns);
	const colCount = (c: { optionId: string; cards: unknown[] }) => (match ? `${c.cards.length} of ${unfiltered.get(c.optionId) ?? 0}` : String(c.cards.length));
	const byIssue = $derived(indexByIssue(data.items));
	const position = $derived(new Map(data.items.map((i, n) => [i.issue.id, n])));
	const total = $derived(columns.reduce((n, c) => n + c.cards.length, 0));
	const swimlanes = $derived(prefs.swimlanes ?? 'none');

	/** The lane a card belongs to: its top-most Epic ancestor, or itself if it is an epic. */
	function laneEpic(item: Item): LaneEpic | null {
		const own = item.issue.issueType?.name === r.epicType ? item.issue : null;
		const e = epicOf(item.issue, byIssue, r.epicType);
		const epic = e ? ('issue' in e ? e.issue : e) : own;
		if (!epic) return null;
		return { id: epic.id, title: epic.title, number: epic.number, color: typeColor(epic.issueType), rank: position.get(epic.id) ?? Number.MAX_SAFE_INTEGER - 1 };
	}
	const lanes = $derived<Lane[]>(
		swimlanes === 'epic' ? boardLanes(columns, laneEpic, r.roles.done) : [{ id: null, title: '', number: null, color: null, columns, done: 0, total }],
	);
	const collapsed = $derived(new Set(prefs.collapsed ?? []));
	const laneKey = (l: Lane) => `lane:${l.id ?? 'none'}`;
	function toggleLane(l: Lane) {
		const next = new Set(collapsed);
		if (next.has(laneKey(l))) next.delete(laneKey(l));
		else next.add(laneKey(l));
		setProjectPrefs(projectKey, { collapsed: [...next] });
	}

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

	// ---- Drag and drop (spec §6.4). Lanes are fixed: moving between them would re-parent.
	const ctx = $derived({ data, r });
	let drag = $state<{ issueId: string; lane: string | null } | null>(null);
	let over = $state<{ lane: string | null; col: string; cardId: string | null; below: boolean; label: string; invalid: boolean } | null>(null);
	let pendingPlan: Plan | null = null;

	function onDragStart(e: DragEvent, item: Item, lane: Lane) {
		e.dataTransfer!.effectAllowed = 'move';
		e.dataTransfer!.setData('text/plain', item.issue.url);
		drag = { issueId: item.issue.id, lane: lane.id };
	}
	function endDrag() {
		drag = null;
		over = null;
		pendingPlan = null;
	}

	function onDragOver(e: DragEvent, lane: Lane, col: string) {
		if (!drag) return;
		e.preventDefault();
		const cardEl = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
		const cards = lane.columns.find((c) => c.optionId === col)!.cards;
		let index = cards.length;
		let cardId: string | null = null;
		let below = false;
		if (cardEl) {
			cardId = cardEl.dataset.card!;
			const b = cardEl.getBoundingClientRect();
			below = e.clientY > b.top + b.height / 2;
			index = cards.findIndex((c) => c.item.issue.id === cardId) + (below ? 1 : 0);
		}
		if (drag.lane !== lane.id) {
			e.dataTransfer!.dropEffect = 'none';
			pendingPlan = null;
			over = { lane: lane.id, col, cardId, below, label: "Cards stay in their epic's lane", invalid: true };
			return;
		}
		// The card above the drop point (not the dragged one) anchors the order.
		let after: string | null | undefined = null;
		for (let i = index - 1; i >= 0; i--) {
			if (cards[i].item.issue.id !== drag.issueId) {
				after = cards[i].item.id;
				break;
			}
		}
		if (after === null && cards.every((c) => c.item.issue.id === drag!.issueId)) after = undefined;
		const plan = planBoardMove(ctx, drag.issueId, col, after);
		if (isInvalid(plan)) {
			e.dataTransfer!.dropEffect = 'none';
			pendingPlan = null;
			over = plan.invalid === 'Already here.' ? null : { lane: lane.id, col, cardId, below, label: plan.invalid, invalid: true };
			return;
		}
		e.dataTransfer!.dropEffect = 'move';
		pendingPlan = plan;
		over = { lane: lane.id, col, cardId, below, label: plan.summary.replace(/^Moved/, 'Move').replace(/^Closed/, 'Close').replace(/^Reopened/, 'Reopen'), invalid: false };
	}
	function onDrop(e: DragEvent) {
		e.preventDefault();
		const plan = pendingPlan;
		endDrag();
		if (plan) onplan(plan);
	}

	// ---- Card menu: Status, close/reopen.
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);
	function openMenu(e: MouseEvent, item: Item) {
		e.preventDefault();
		onselect(item.issue.id);
		const cur = r.status ? item.values[r.status.id] : undefined;
		const items: MenuItem[] = [
			{ label: 'Open on GitHub', icon: 'icon-[lucide--external-link]', run: () => void document.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(item.issue.url)}"]`)?.click() },
			{ label: 'Copy link', icon: 'icon-[lucide--link]', run: () => void navigator.clipboard.writeText(item.issue.url) },
			{ heading: 'Status' },
		];
		for (const c of columns) {
			const plan = planBoardMove(ctx, item.issue.id, c.optionId);
			if (!isInvalid(plan)) items.push({ label: c.name, icon: c.optionId === r.roles.done ? 'icon-[lucide--circle-check]' : 'icon-[lucide--circle-dashed]', run: () => onplan(plan) });
			else if (c.optionId === cur) items.push({ label: `${c.name} ✓`, icon: 'icon-[lucide--circle-dot]', run: () => {} });
		}
		items.push({ heading: 'Issue' });
		const actions: [string, 'close' | 'closeNotPlanned' | 'reopen', string][] = [
			['Close as completed', 'close', 'icon-[lucide--circle-check]'],
			['Close as not planned', 'closeNotPlanned', 'icon-[lucide--circle-slash]'],
			['Reopen', 'reopen', 'icon-[lucide--circle-dot]'],
		];
		for (const [label, action, icon] of actions) {
			const plan = planState(ctx, item.issue.id, action);
			if (!isInvalid(plan)) items.push({ label, icon, run: () => onplan(plan) });
		}
		menu = { x: e.clientX, y: e.clientY, items };
	}
</script>

{#snippet card(c: Card, lane: Lane)}
	{@const issue = c.item.issue}
	{@const ctxt = context(c.item)}
	{@const closed = issue.state === 'CLOSED'}
	{@const target = over && over.cardId === issue.id && over.lane === lane.id ? (over.below ? 'below' : 'above') : null}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		role="button"
		tabindex="0"
		draggable="true"
		data-card={issue.id}
		class="cursor-grab rounded-md border bg-bg p-2.5 text-sm shadow-sm
			{selected === issue.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-muted'}
			{drag?.issueId === issue.id ? 'opacity-40' : ''}
			{target === 'above' ? (over?.invalid ? 'shadow-[0_-3px_0_0_var(--color-bad)]' : 'shadow-[0_-3px_0_0_var(--color-accent)]') : ''}
			{target === 'below' ? (over?.invalid ? 'shadow-[0_3px_0_0_var(--color-bad)]' : 'shadow-[0_3px_0_0_var(--color-accent)]') : ''}"
		aria-label="#{issue.number} {issue.title}"
		onclick={() => onselect(issue.id)}
		onkeydown={(e) => e.key === 'Enter' && onselect(issue.id)}
		oncontextmenu={(e) => openMenu(e, c.item)}
		ondragstart={(e) => onDragStart(e, c.item, lane)}
		ondragend={endDrag}
	>
		<div class="flex items-start gap-1.5">
			<span class="mt-1 flex shrink-0"><TypeMark type={issue.issueType} {closed} epicType={r.epicType} /></span>
			<a href={issue.url} class="mt-px shrink-0 font-mono text-xs text-muted hover:text-accent" draggable="false" onclick={(e) => e.stopPropagation()}>#{issue.number}</a>
			<span class="line-clamp-3 min-w-0 flex-1 {closed ? 'text-muted' : ''}">{issue.title}</span>
		</div>
		{#if ctxt.epic && swimlanes !== 'epic'}
			<div class="mt-1.5 flex items-center gap-1 truncate text-xs text-muted" title="Epic">
				<span class="size-2 shrink-0 rotate-45 rounded-[1px]" style="background: {ctxt.epic.color}"></span><span class="truncate">{ctxt.epic.title}</span>
			</div>
		{/if}
		{#if ctxt.parent}
			<div class="mt-0.5 truncate text-xs text-muted" title="Parent issue">⤷ {ctxt.parent}</div>
		{/if}
		<div class="mt-2 flex flex-wrap items-center gap-1.5">
			<IssueMeta {issue} prefix={r.priorityPrefix} maxLabels={2} />
		</div>
		{#if note(c)}
			<div class="mt-1.5 text-[11px] text-warn">{note(c)}</div>
		{/if}
	</div>
{/snippet}

{#snippet column(col: Lane['columns'][number], lane: Lane, fill: boolean)}
	{@const end = over && over.lane === lane.id && over.col === col.optionId && !over.cardId}
	<div
		role="list"
		class="w-72 shrink-0 space-y-2 rounded-lg p-2 {fill ? 'min-h-0 flex-1 overflow-y-auto' : 'min-h-16'} {end ? (over?.invalid ? 'bg-bad/10' : 'bg-accent/10') : ''}"
		aria-label={col.name}
		ondragover={(e) => onDragOver(e, lane, col.optionId)}
		ondrop={onDrop}
	>
		{#each col.cards as c (c.item.id)}{@render card(c, lane)}{:else}<p class="py-4 text-center text-xs text-muted">{fill ? (match && unfiltered.get(col.optionId) ? 'None match the filter' : 'Nothing here') : ''}</p>{/each}
	</div>
{/snippet}

<div class="relative flex min-h-0 flex-1 flex-col">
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
			{#if sprint.id === groups.current?.id || groups.past.some((p) => p.id === sprint.id)}<RolloverPrompt {data} {r} {today} iterationId={sprint.id} {onplan} />{/if}
			<span class="text-muted">{sprintRange(sprint)} · {sprintWhen(sprint, today)} · {match ? `${total} of ${allColumns.reduce((n, c) => n + c.cards.length, 0)}` : total} issue{total === 1 ? '' : 's'}</span>
			<div class="ml-auto flex items-center gap-1 text-xs" role="group" aria-label="Swimlanes">
				<span class="mr-1 text-muted">Swimlanes</span>
				{#each [['none', 'None'], ['epic', 'Epic']] as [v, label] (v)}
					<button
						class="rounded px-2 py-0.5 {swimlanes === v ? 'bg-accent/15 font-medium text-accent' : 'text-muted hover:text-fg'}"
						aria-pressed={swimlanes === v}
						onclick={() => setProjectPrefs(projectKey, { swimlanes: v === 'none' ? undefined : 'epic' })}>{label}</button
					>
				{/each}
			</div>
		</div>

		{#if over}
			<div class="pointer-events-none absolute top-12 left-1/2 z-20 -translate-x-1/2 rounded px-2 py-0.5 text-xs text-white shadow {over.invalid ? 'bg-bad' : 'bg-accent'}">{over.label}</div>
		{/if}

		{#if swimlanes === 'none'}
			<div class="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
				{#each lanes[0].columns as col (col.optionId)}
					<section class="flex w-72 shrink-0 flex-col rounded-lg border border-line bg-panel" aria-label={col.name}>
						<header class="flex items-center gap-2 px-3 pt-2 text-sm font-semibold">
							{col.name}
							<span class="rounded-full bg-bg px-1.5 text-xs font-normal text-muted">{colCount(col)}</span>
						</header>
						{@render column(col, lanes[0], true)}
					</section>
				{/each}
			</div>
		{:else}
			<div class="min-h-0 flex-1 overflow-auto px-4 pb-4">
				<div class="sticky top-0 z-10 flex gap-3 bg-bg pt-3 pb-1">
					{#each columns as col (col.optionId)}
						<div class="flex w-72 shrink-0 items-center gap-2 px-3 text-sm font-semibold">
							{col.name}<span class="rounded-full bg-panel px-1.5 text-xs font-normal text-muted">{colCount(col)}</span>
						</div>
					{/each}
				</div>
				{#each lanes as lane (laneKey(lane))}
					{@const shut = collapsed.has(laneKey(lane))}
					<section class="mt-2 rounded-lg border border-line bg-panel" aria-label={lane.title}>
						<button class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm" aria-expanded={!shut} onclick={() => toggleLane(lane)}>
							<span class="{shut ? 'icon-[lucide--chevron-right]' : 'icon-[lucide--chevron-down]'} size-4 text-muted"></span>
							{#if lane.color}<span class="size-2.5 rotate-45 rounded-[2px]" style="background: {lane.color}"></span>{/if}
							{#if lane.number}<span class="font-mono text-xs text-muted">#{lane.number}</span>{/if}
							<span class="font-medium">{lane.title}</span>
							<span class="text-xs text-muted">· {lane.done}/{lane.total} done</span>
						</button>
						{#if !shut}
							<div class="flex gap-3">
								{#each lane.columns as col (col.optionId)}{@render column(col, lane, false)}{/each}
							</div>
						{/if}
					</section>
				{/each}
			</div>
		{/if}
		{#if data.pullRequests || data.drafts}
			<p class="px-6 pb-2 text-xs text-muted">Pull requests and drafts in this project ({data.pullRequests + data.drafts}) aren't shown.</p>
		{/if}
	{/if}
</div>

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}
