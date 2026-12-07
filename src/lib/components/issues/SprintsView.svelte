<!-- Sprints view (spec §4.1): the current and upcoming sprints, the backlog and
     past sprints, each listing its issues as sub-issue trees. Ancestors planned
     elsewhere show as faded ghosts. Issues are planned by dragging them between
     sections (spec §6.2, §6.3) or with the "Move to" menu. -->
<script lang="ts">
	import ContextMenu, { type MenuItem } from '#lib/components/ContextMenu.svelte';
	import { isInvalid, openDescendants, planDrop, planMakeTopLevel, planSectionMove, type DropTarget, type Plan } from '#lib/project/plan.js';
	import { defaultRepo, projectRepos } from '#lib/project/create.js';
	import type { Resolved } from '#lib/project/roles.js';
	import type { NewIssue, Pending } from '#lib/project/session.svelte.js';
	import { nextSprint, sprintRange, sprintWhen } from '#lib/project/sprints.js';
	import { buildSections, rowCollapseKey, type Row, type Section, type SectionKey } from '#lib/project/tree.js';
	import type { ProjectData, ProjectPrefs } from '#lib/project/types.js';
	import { session as auth } from '#lib/session.svelte.js';
	import { setProjectPrefs } from '#lib/settings.svelte.js';
	import { tick } from 'svelte';
	import IssueMeta from './IssueMeta.svelte';
	import NewIssueDialog from './NewIssueDialog.svelte';
	import QuickCreate from './QuickCreate.svelte';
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
		oncreate,
		onaddsprint,
		pending = [],
		match = null,
	}: {
		data: ProjectData;
		r: Resolved;
		prefs: ProjectPrefs;
		projectKey: string;
		today: string;
		selected: string | null;
		onselect: (issueId: string | null) => void;
		/** Carry out a planned change (optimistically, with Undo). */
		onplan: (plan: Plan) => void;
		/** Create an issue (spec §4.4); resolves to its id, or null. */
		oncreate: (n: NewIssue) => Promise<string | null>;
		/** Add the next sprint on GitHub (spec §6.7); resolves true if it worked. */
		onaddsprint?: () => Promise<boolean>;
		pending?: Pending[];
		/** The filter (spec §4.6): matching rows show, their ancestors as ghosts. */
		match?: ((item: import('#lib/project/types.js').Item) => boolean) | null;
	} = $props();

	// ---- Quick create: "+ New issue" in a header, or "Add sub-issue" (menu, s).
	let draft = $state<{ section: SectionKey; parentId: string | null } | null>(null);
	const repoDefault = $derived(defaultRepo(data, prefs.defaultRepo));
	const multiRepo = $derived(projectRepos(data).length > 1);
	function startDraft(section: SectionKey, parentId: string | null) {
		draft = { section, parentId };
		const s = sections.find((x) => x.key === section);
		if (s && !isOpen(s)) setOpen(s, true);
		if (parentId && collapsed.has(rowCollapseKey(parentId, section))) {
			const row = s?.rows.find((x) => x.id === parentId);
			if (row) toggleRow(row, section);
		}
	}
	/** The repository a draft creates in: the parent's for a sub-issue, else the default. */
	function draftRepo(parentId: string | null): { repo: string; repoId: string } | null {
		const p = parentId ? data.items.find((i) => i.issue.id === parentId)?.issue : null;
		return p ? { repo: p.repo, repoId: p.repoId } : repoDefault;
	}
	async function create(title: string, typeId: string | null, open: boolean) {
		const d = draft;
		const repo = d && draftRepo(d.parentId);
		if (!d || !repo) return;
		if (open) draft = null;
		const id = await oncreate({ repoId: repo.repoId, title, typeId, parentId: d.parentId, section: d.section });
		if (open && id) onselect(id);
	}
	/** Under a parent, drafts and pending rows go after its subtree. */
	function subtreeEnd(s: Section, parentId: string): string | null {
		const i = s.rows.findIndex((x) => x.id === parentId && !x.ghost);
		if (i < 0) return null;
		let j = i + 1;
		while (j < s.rows.length && s.rows[j].depth > s.rows[i].depth) j++;
		return s.rows[j - 1].key;
	}

	const collapsed = $derived(new Set(prefs.collapsed ?? []));
	const sections = $derived(
		buildSections({
			items: data.items,
			sprintFieldId: r.sprint?.id ?? null,
			iterations: r.sprint?.iterations ?? [],
			today,
			showClosed: prefs.showClosed ?? false,
			match: match ?? undefined,
			collapsed,
		}),
	);
	const upcoming = $derived(sections.filter((s) => s.group === 'upcoming'));
	const past = $derived(sections.filter((s) => s.group === 'past'));
	let showOlder = $state(false);

	// ---- New sprint: confirm, then add it after the last sprint on GitHub.
	const coming = $derived(r.sprint ? nextSprint(r.sprint.iterations, r.sprint.duration, today) : null);
	let confirmSprint = $state(false);
	let addingSprint = $state(false);
	async function addSprint() {
		if (!onaddsprint || addingSprint) return;
		addingSprint = true;
		try {
			if (await onaddsprint()) confirmSprint = false;
		} finally {
			addingSprint = false;
		}
	}

	// ---- The "+ New issue" row at the end of each section: the create dialog.
	let dialogFor = $state<SectionKey | null>(null);
	/** Where the dialog can plan an issue: the current and upcoming sprints, the backlog. */
	const dialogSections = $derived(
		sections
			.filter((s) => s.group !== 'past' || s.key === dialogFor)
			.map((s) => ({ key: s.key, label: s.group === 'backlog' ? 'Backlog' : `${s.iteration?.title ?? 'Sprint'}${s.group === 'current' ? ' (current)' : s.group === 'past' ? ' (past)' : ''}` })),
	);
	async function createFromDialog(n: { repoId: string; title: string; typeId: string | null; section: SectionKey; extra: NewIssue['extra'] }, open: boolean) {
		const s = sections.find((x) => x.key === n.section);
		if (s && !isOpen(s)) setOpen(s, true);
		const id = await oncreate({ ...n, parentId: null });
		if (open && id) onselect(id);
	}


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
		if ('hidden' in g) return g.hidden === 'closed' ? 'closed' : 'filtered out';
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

	// ---- Drag and drop (spec §6.2, §6.3; re-parenting comes later).
	const ctx = $derived({ data, r });
	let drag = $state<{ issueId: string; number: number; descendants: number } | null>(null);
	/** Where a drop would land, and what it would do: a line (indented to the level the
	 *  issue would take), a highlighted header, or a row outlined for "make sub-issue". */
	let over = $state<{ section: SectionKey; top: number; header: boolean; onto: string | null; indent: number; label: string; invalid: boolean } | null>(null);
	let pendingPlan: Plan | null = null;
	let openTimer: ReturnType<typeof setTimeout> | undefined;
	let openFor: SectionKey | null = null;

	function onDragStart(e: DragEvent, row: Row) {
		const item = row.item;
		if (!item || row.ghost) return;
		e.dataTransfer!.effectAllowed = 'move';
		e.dataTransfer!.setData('text/plain', item.issue.url);
		drag = { issueId: item.issue.id, number: item.issue.number, descendants: openDescendants(ctx, item).length };
	}

	function endDrag() {
		drag = null;
		over = null;
		pendingPlan = null;
		clearTimeout(openTimer);
		openFor = null;
	}

	/** The real top-level row the dragged issue would follow, from an insertion index in a section's rows. */
	function anchorBefore(s: Section, index: number): string | null {
		for (let i = index - 1; i >= 0; i--) {
			const row = s.rows[i];
			if (row.depth === 0 && !row.ghost && row.item && row.id !== drag?.issueId) return row.item.id;
		}
		return null;
	}

	function onDragOver(e: DragEvent) {
		if (!drag || !list) return;
		// Auto-scroll near the edges.
		const box = list.getBoundingClientRect();
		if (e.clientY < box.top + 40) list.scrollBy(0, -14);
		else if (e.clientY > box.bottom - 40) list.scrollBy(0, 14);

		const el = e.target as HTMLElement;
		const rowEl = el.closest<HTMLElement>('[data-row]');
		const headerEl = el.closest<HTMLElement>('[data-section-header]');
		// Elsewhere in a section (its "+ New issue…" row, the space under its rows): the end of it.
		const bodyEl = rowEl || headerEl ? null : el.closest<HTMLElement>('[data-section]');
		const top = (target: HTMLElement, bottom: boolean) => {
			const rb = target.getBoundingClientRect();
			return (bottom ? rb.bottom : rb.top) - box.top + list!.scrollTop;
		};
		let sectionKey: SectionKey;
		let target: DropTarget;
		let lineTop = 0;
		let header = false;
		let onto: string | null = null;
		let indent = 0;
		if (rowEl) {
			const [key, id] = rowEl.dataset.row!.split('|') as [SectionKey, string];
			const s = sections.find((x) => x.key === key)!;
			const index = s.rows.findIndex((row) => row.id === id);
			const row = s.rows[index];
			const rb = rowEl.getBoundingClientRect();
			const y = (e.clientY - rb.top) / rb.height;
			// Real rows: top quarter before, bottom quarter after, middle = make sub-issue.
			// Ghosts aren't "onto" targets (their real row is elsewhere).
			const zone = row.ghost ? (y < 0.5 ? 'before' : 'after') : y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'onto';
			sectionKey = key;
			if (zone === 'onto') {
				target = { kind: 'onto', rowIssueId: id, section: key };
				onto = rowEl.dataset.row!;
				lineTop = top(rowEl, true);
			} else {
				const parentId = row.item ? (row.item.issue.parent?.id ?? null) : null;
				target = { kind: 'sibling', rowIssueId: id, parentId, zone, section: key, afterItemId: anchorBefore(s, zone === 'after' ? index + 1 : index) };
				lineTop = top(rowEl, zone === 'after');
				indent = row.depth;
			}
		} else if (headerEl || bodyEl) {
			sectionKey = (headerEl ? headerEl.dataset.sectionHeader : bodyEl!.dataset.section) as SectionKey;
			const s = sections.find((x) => x.key === sectionKey)!;
			const roots = s.rows.filter((row) => row.depth === 0 && !row.ghost && row.item && row.id !== drag!.issueId);
			target = { kind: 'header', section: sectionKey, afterItemId: roots.length ? roots.at(-1)!.item!.id : undefined };
			if (headerEl) {
				lineTop = top(headerEl, true);
				header = true;
			} else {
				// A line where the issue will go: above the "+ New issue…" row, else under the header.
				const at = bodyEl!.querySelector<HTMLElement>('[data-new-issue]');
				lineTop = at ? top(at, false) : top(bodyEl!.querySelector<HTMLElement>('[data-section-header]')!, true);
			}
			// Hovering a closed section opens it.
			if (!isOpen(s) && openFor !== sectionKey) {
				clearTimeout(openTimer);
				openFor = sectionKey;
				openTimer = setTimeout(() => setOpen(s, true), 600);
			}
		} else return;
		if (!header) {
			clearTimeout(openTimer);
			openFor = null;
		}

		const plan = planDrop(ctx, drag.issueId, target, e.altKey);
		e.preventDefault();
		if (isInvalid(plan)) {
			pendingPlan = null;
			const quiet = plan.invalid === 'Already here.' || plan.invalid === 'Nothing to change.';
			e.dataTransfer!.dropEffect = 'none';
			over = quiet ? null : { section: sectionKey, top: lineTop, header, onto, indent, label: plan.invalid, invalid: true };
			return;
		}
		e.dataTransfer!.dropEffect = 'move';
		pendingPlan = plan;
		let label = plan.summary.replace(/^Moved/, 'Move').replace(/^Made/, 'Make').replace(/ · moved/, ' and move');
		const movesSection = plan.steps.some((st) => st.op.op === 'setSprint' || st.op.op === 'clearField');
		if (drag.descendants && !e.altKey && movesSection) label += ` · ⌥ for #${drag.number} only`;
		over = { section: sectionKey, top: lineTop, header, onto, indent, label, invalid: false };
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		const plan = pendingPlan;
		endDrag();
		if (plan) onplan(plan);
	}

	function onDragLeave(e: DragEvent) {
		// Leaving the list entirely (not just moving between rows).
		if (!list?.contains(e.relatedTarget as Node | null)) over = null;
	}

	// ---- "Move to" menu (right-click, or m on the selected row).
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);
	function targets(): { key: SectionKey; name: string }[] {
		const g = sections.filter((s) => s.group === 'current' || s.group === 'upcoming');
		return [...g.map((s) => ({ key: s.key, name: s.iteration!.title + (s.group === 'current' ? ' (current)' : '') })), { key: 'backlog' as SectionKey, name: 'Backlog' }];
	}
	function openMenu(x: number, y: number, row: Row) {
		const item = row.item;
		if (!item) return;
		const n = item.issue.number;
		const subs = openDescendants(ctx, item).length;
		const move = (onlyParent: boolean): MenuItem[] =>
			targets().flatMap((t) => {
				const plan = planSectionMove(ctx, item.issue.id, t.key, { onlyParent });
				return isInvalid(plan) ? [] : [{ label: t.name, icon: t.key === 'backlog' ? 'icon-[lucide--inbox]' : 'icon-[lucide--calendar-range]', run: () => onplan(plan) }];
			});
		const items: MenuItem[] = [
			{ label: 'Open on GitHub', icon: 'icon-[lucide--external-link]', run: () => list?.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(item.issue.url)}"]`)?.click() },
			{ label: 'Copy link', icon: 'icon-[lucide--link]', run: () => void navigator.clipboard.writeText(item.issue.url) },
		];
		if (item.issue.state === 'OPEN') items.push({ label: 'Add sub-issue', icon: 'icon-[lucide--list-plus]', run: () => startDraft(sectionOfRow(row), item.issue.id) });
		const top = planMakeTopLevel(ctx, item.issue.id);
		if (!isInvalid(top)) items.push({ label: 'Make top level', icon: 'icon-[lucide--arrow-up-left]', run: () => onplan(top) });
		const withSubs = move(false);
		if (withSubs.length) items.push({ heading: subs ? `Move #${n} and sub-issues to` : `Move #${n} to` }, ...withSubs);
		if (subs) {
			const only = move(true);
			if (only.length) items.push({ heading: `Move only #${n} to` }, ...only);
		}
		menu = { x, y, items };
	}

	function sectionOfRow(row: Row): SectionKey {
		return sections.find((x) => x.rows.includes(row))?.key ?? 'backlog';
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
		} else if (cur && e.key === 'm' && !e.metaKey && !e.ctrlKey && cur.row.item && !cur.row.ghost) {
			e.preventDefault();
			const el = list?.querySelector<HTMLElement>(`[data-row="${CSS.escape(`${cur.section}|${cur.row.id}`)}"]`);
			const b = el?.getBoundingClientRect();
			if (b) openMenu(b.left + 48, b.bottom, cur.row);
		} else if (cur && e.key === 's' && !e.metaKey && !e.ctrlKey && cur.row.item && !cur.row.ghost && cur.row.item.issue.state === 'OPEN') {
			e.preventDefault();
			startDraft(cur.section, cur.row.id);
		} else if (cur && e.key === 'Enter') {
			e.preventDefault();
			const url = cur.row.item?.issue.url ?? cur.row.ref?.url;
			if (url) list?.querySelector<HTMLAnchorElement>(`a[href="${CSS.escape(url)}"]`)?.click();
		}
	}
</script>

{#snippet header(s: Section)}
	{@const open = isOpen(s)}
	{@const count = s.group === 'backlog' && !prefs.showClosed ? s.planned - s.closed : s.planned}
	{@const it = s.iteration}
	<div class="group/header flex items-center">
	<button
		class="flex min-w-0 flex-1 items-center gap-2 py-2 pl-4 text-left {over?.header && over.section === s.key ? (over.invalid ? 'bg-bad/10' : 'bg-accent/10') : 'hover:bg-panel'}"
		aria-expanded={open}
		data-section-header={s.key}
		onclick={() => setOpen(s, !open)}
	>
		<span class="{open ? 'icon-[lucide--chevron-down]' : 'icon-[lucide--chevron-right]'} size-4 shrink-0 text-muted"></span>
		<span class="font-semibold">{it ? it.title : 'Backlog'}</span>
		{#if s.group === 'current'}
			<span class="rounded-full bg-accent/15 px-2 text-xs font-medium text-accent">Current</span>
		{/if}
		{#if it}
			<span class="text-sm text-muted">{sprintRange(it)}{s.group === 'current' || s.group === 'upcoming' ? ` · ${sprintWhen(it, today)}` : ''}</span>
		{/if}
		<span class="ml-auto flex items-center gap-3 text-xs text-muted">
			<span>{match ? `${s.shown} of ${count}` : count} issue{count === 1 ? '' : 's'}{s.group !== 'backlog' && s.closed ? ` · ${s.closed} done` : ''}</span>
			{#if s.group !== 'backlog' && s.planned}
				<span class="h-1.5 w-20 overflow-hidden rounded-full bg-line" title="{s.closed} of {s.planned} closed">
					<span class="block h-full bg-ok" style="width: {(s.closed / s.planned) * 100}%"></span>
				</span>
			{/if}
		</span>
	</button>
	{#if (s.group === 'past' || s.group === 'current') && it}<span class="mr-2 ml-3 shrink-0"><RolloverPrompt {data} {r} {today} iterationId={it.id} {onplan} /></span>{/if}
	<button
		class="mr-2 flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs text-muted opacity-0 group-hover/header:opacity-100 hover:bg-panel hover:text-fg focus:opacity-100"
		onclick={() => startDraft(s.key, null)}
		title="New issue in {s.iteration?.title ?? 'the backlog'}"><span class="icon-[lucide--plus] size-3.5"></span>New issue</button
	>
	</div>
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
		class="group/row flex min-w-0 items-center gap-2 py-1 pr-4 text-sm {drag?.issueId === row.id && !row.ghost ? 'opacity-40' : ''} {over?.onto === `${s.key}|${row.id}` ? (over.invalid ? 'outline-2 -outline-offset-2 outline-bad' : 'bg-accent/10 outline-2 -outline-offset-2 outline-accent') : ''} {isSel ? 'bg-accent/15' : cursor?.id === row.id && cursor.section === s.key ? 'bg-panel' : 'hover:bg-panel'} {row.ghost ? 'opacity-50' : ''}"
		style="padding-left: {16 + row.depth * 16}px"
		title={row.ghost ? `Planned ${ghostNote(row)}` : undefined}
		draggable={!row.ghost && !!row.item}
		ondragstart={(e) => onDragStart(e, row)}
		ondragend={endDrag}
		onclick={() => select(row, s.key)}
		oncontextmenu={(e) => {
			if (!row.item || row.ghost) return;
			e.preventDefault();
			select(row, s.key);
			openMenu(e.clientX, e.clientY, row);
		}}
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

{#snippet pendingRow(title: string, indent: number)}
	<div class="flex items-center gap-2 py-1 pr-4 text-sm text-muted" style="padding-left: {indent}px" aria-busy="true">
		<span class="icon-[lucide--loader-circle] size-4 shrink-0 animate-spin"></span>
		<span class="truncate">{title}</span>
	</div>
{/snippet}

{#snippet newRow(s: Section)}
	{#if s.group !== 'past'}
		<button
			class="flex w-full items-center gap-2 py-1 pr-4 pl-9 text-left text-sm text-muted hover:bg-panel hover:text-accent"
			onclick={() => (dialogFor = s.key)}
			title="Create an issue in {s.iteration?.title ?? 'the backlog'}"
			data-new-issue
		>
			<span class="icon-[lucide--plus] size-4 shrink-0"></span>New issue…
		</button>
	{/if}
{/snippet}

{#snippet section(s: Section)}
	<section class="border-b border-line" aria-label={s.iteration?.title ?? 'Backlog'} data-section={s.key}>
		{@render header(s)}
		{#if isOpen(s)}
			{@const topDraft = draft && draft.section === s.key && !draft.parentId}
			{@const subDraftAfter = draft && draft.section === s.key && draft.parentId ? subtreeEnd(s, draft.parentId) : null}
			{@const mine = pending.filter((p) => p.section === s.key)}
			{#if s.rows.length || topDraft || mine.length}
				<div role="group" class="pb-2">
					{#if topDraft}
						{@const repo = draftRepo(null)}
						{#if repo}<QuickCreate repo={repo.repo} sub={false} showRepo={multiRepo} indent={36} oncreate={create} oncancel={() => (draft = null)} />{/if}
					{/if}
					{#each mine.filter((p) => !p.parentId) as p (p.key)}{@render pendingRow(p.title, 36)}{/each}
					{#each s.rows as r_ (r_.key)}
						{@render row(r_, s)}
						{#each mine.filter((p) => p.parentId && subtreeEnd(s, p.parentId) === r_.key) as p (p.key)}{@render pendingRow(p.title, 52 + r_.depth * 16)}{/each}
						{#if subDraftAfter === r_.key}
							{@const parentRow = s.rows.find((x) => x.id === draft!.parentId && !x.ghost)}
							{@const repo = draftRepo(draft!.parentId)}
							{#if repo}<QuickCreate repo={repo.repo} sub={true} showRepo={multiRepo} indent={52 + (parentRow?.depth ?? 0) * 16} oncreate={create} oncancel={() => (draft = null)} />{/if}
						{/if}
					{/each}
					{@render newRow(s)}
				</div>
			{:else}
				<!-- Empty: just the "+ New issue…" row (a past sprint says so instead); closed issues or a filter hiding everything say so. -->
				{#if !prefs.showClosed && s.closed && (!match || s.closed === s.planned)}
					<p class="px-11 pb-1 text-sm text-muted">
						{s.closed === s.planned ? (s.closed === 1 ? 'Its 1 issue is closed' : `All ${s.closed} issues are closed`) : `${s.closed} closed hidden`} ·
						<button class="text-accent hover:underline" onclick={() => setProjectPrefs(projectKey, { showClosed: true })}>Show closed</button>
					</p>
				{:else if match && s.planned}
					<p class="px-11 pb-1 text-sm text-muted">No issues here match the filter.</p>
				{:else if s.group === 'past'}
					<p class="px-11 pb-3 text-sm text-muted">Nothing was planned.</p>
				{/if}
				<div class="pb-2">{@render newRow(s)}</div>
			{/if}
		{/if}
	</section>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={list}
	class="relative min-h-0 flex-1 overflow-y-auto focus:outline-none"
	role="tree"
	aria-label="Sprints and backlog"
	tabindex="0"
	{onkeydown}
	ondragover={onDragOver}
	ondrop={onDrop}
	ondragleave={onDragLeave}
>
	{#if over && !over.header && !over.onto}
		<div class="pointer-events-none absolute right-4 z-10 h-0.5 rounded {over.invalid ? 'bg-bad' : 'bg-accent'}" style="top: {over.top - 1}px; left: {36 + over.indent * 16}px">
			<span class="absolute -top-[3px] -left-1 size-2 rounded-full {over.invalid ? 'bg-bad' : 'bg-accent'}"></span>
		</div>
	{/if}
	{#if over}
		<div
			class="pointer-events-none absolute right-4 z-10 rounded px-2 py-0.5 text-xs text-white shadow {over.invalid ? 'bg-bad' : 'bg-accent'}"
			style="top: {Math.max(0, over.top - 24)}px"
		>
			{over.label}
		</div>
	{/if}
	{#if !r.sprint}
		<p class="m-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
			This project has no iteration field, so there are no sprints: everything is in the backlog. Add one (e.g. "Sprint") in the project's settings on GitHub.
		</p>
	{/if}
	{#each sections.filter((s) => s.group === 'current' || s.group === 'upcoming') as s (s.key)}{@render section(s)}{/each}
	{#if r.sprint && coming}
		<div class="flex items-center gap-2 border-b border-line px-4 py-1.5 text-sm" data-new-sprint>
			{#if confirmSprint}
				<span class="icon-[lucide--calendar-plus] size-4 shrink-0 text-accent"></span>
				<span>Add <b>{coming.title}</b> · {sprintRange({ ...coming, id: '', completed: false })} to the project on GitHub?</span>
				<button class="rounded-md bg-accent px-2 py-0.5 text-xs font-medium text-white disabled:opacity-60" disabled={addingSprint} onclick={addSprint}>{addingSprint ? 'Adding…' : 'Add sprint'}</button>
				<button class="rounded-md border border-line px-2 py-0.5 text-xs hover:bg-panel" disabled={addingSprint} onclick={() => (confirmSprint = false)}>Cancel</button>
			{:else}
				<button
					class="flex items-center gap-1.5 rounded px-1 py-0.5 text-muted hover:text-accent disabled:opacity-50"
					onclick={() => (confirmSprint = true)}
					disabled={!onaddsprint}
					title="Add {coming.title} ({sprintRange({ ...coming, id: '', completed: false })}) after the last sprint"
				>
					<span class="icon-[lucide--calendar-plus] size-4"></span>New sprint
				</button>
				{#if upcoming.length < 2}<span class="text-xs text-warn">Only {upcoming.length} sprint{upcoming.length === 1 ? '' : 's'} ahead</span>{/if}
			{/if}
		</div>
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

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

{#if dialogFor && repoDefault}
	<NewIssueDialog
		repos={projectRepos(data)}
		repo={repoDefault.repo}
		sections={dialogSections}
		section={dialogFor}
		priorityPrefix={r.priorityPrefix}
		me={auth.viewer?.login ?? null}
		oncreate={createFromDialog}
		onclose={() => (dialogFor = null)}
	/>
{/if}
