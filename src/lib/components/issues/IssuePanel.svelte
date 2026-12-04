<!-- Issue detail panel (spec §4.3): the selected issue's planning, labels, people,
     hierarchy, linked PRs, description and comments, all editable. Planning and
     hierarchy changes go through plans (undoable, like drags); the rest are direct
     edits that patch the loaded project when GitHub accepts them. -->
<script lang="ts">
	import { errorText, issues, type IssueComment, type IssueDetail, type RepoMeta } from '#lib/api.js';
	import { markdown } from '#lib/markdown.js';
	import { labelStyle, prIcon } from '#lib/project/look.js';
	import { isInvalid, planBoardMove, planSectionMove, planSetParent, planState, planSubOrder, type Plan } from '#lib/project/plan.js';
	import type { Resolved } from '#lib/project/roles.js';
	import type { ProjectSession } from '#lib/project/session.svelte.js';
	import { classifySprints } from '#lib/project/sprints.js';
	import { sectionOf, type SectionKey } from '#lib/project/tree.js';
	import type { Issue, ProjectData } from '#lib/project/types.js';
	import { session as auth } from '#lib/session.svelte.js';
	import { ago } from '#lib/time.js';
	import { parentSection, repoMeta } from '#lib/project/create.js';
	import QuickCreate from './QuickCreate.svelte';
	import TypeMark from './TypeMark.svelte';

	let {
		issueId,
		data,
		r,
		today,
		project,
		onselect,
		onclose,
	}: {
		issueId: string;
		data: ProjectData;
		r: Resolved;
		today: string;
		project: ProjectSession;
		onselect: (issueId: string) => void;
		onclose: () => void;
	} = $props();

	const ctx = $derived({ data, r });
	const item = $derived(data.items.find((i) => i.issue.id === issueId) ?? null);
	const issue = $derived(item?.issue ?? null);
	const run = (p: Plan | { invalid: string }) => (isInvalid(p) ? project.notify(p.invalid, true) : void project.run(p));

	// ---- Loading the full detail (spec §7.3) and the repository's pickers.
	let detail = $state<IssueDetail | null>(null);
	let comments = $state<IssueComment[]>([]);
	let loadError = $state('');
	let meta = $state<RepoMeta | null>(null);
	let loadedFor = '';

	async function loadDetail(id: string) {
		loadedFor = id;
		loadError = '';
		try {
			const d = await issues.detail(id);
			if (loadedFor !== id) return;
			detail = d;
			comments = d.comments.nodes;
		} catch (e) {
			if (loadedFor === id) loadError = errorText(e);
		}
	}
	$effect(() => {
		const id = issueId;
		detail = null;
		comments = [];
		editingTitle = false;
		editingBody = false;
		picker = null;
		subDraft = false;
		void loadDetail(id);
	});
	$effect(() => {
		const repo = issue?.repo;
		if (!repo) return;
		repoMeta(repo)
			.then((m) => {
				if (issue?.repo === repo) meta = m;
			})
			.catch(() => {});
	});

	async function earlier() {
		if (!detail?.comments.pageInfo.hasPreviousPage) return;
		try {
			const d = await issues.detail(issueId, detail.comments.pageInfo.startCursor);
			comments = [...d.comments.nodes, ...comments];
			detail = { ...detail, comments: { ...detail.comments, pageInfo: d.comments.pageInfo } };
		} catch (e) {
			project.notify(errorText(e), true);
		}
	}

	/** A direct edit: change the panel and the row/card now, put it back if GitHub refuses. */
	async function edit(label: string, apply: (i: Issue) => Issue, call: () => Promise<unknown>) {
		const before = issue;
		if (!before) return;
		project.patchIssue(issueId, apply);
		try {
			await call();
		} catch (e) {
			project.patchIssue(issueId, () => before);
			project.notify(`Couldn't ${label}: ${errorText(e)}`, true);
		}
	}

	// ---- Header: type and state.
	function setType(typeId: string) {
		const t = meta?.issueTypes.nodes.find((x) => x.id === typeId) ?? null;
		void edit('change the type', (i) => ({ ...i, issueType: t && { id: t.id, name: t.name, color: t.color } }), () => issues.setType(issueId, typeId || null));
	}
	let closeMenu = $state(false);
	const typeChoices = $derived(meta?.issueTypes.nodes ?? (issue?.issueType?.id ? [{ ...issue.issueType, id: issue.issueType.id }] : []));

	// ---- Title.
	let editingTitle = $state(false);
	let titleDraft = $state('');
	function saveTitle() {
		const t = titleDraft.trim();
		editingTitle = false;
		if (!t || t === issue?.title) return;
		void edit('rename it', (i) => ({ ...i, title: t }), () => issues.update(issueId, { title: t }));
	}

	// ---- Planning.
	const iterations = $derived(r.sprint?.iterations ?? []);
	const sprintChoices = $derived.by(() => {
		const g = classifySprints(iterations, today);
		return [...(g.current ? [g.current] : []), ...g.upcoming, ...g.past];
	});
	const section = $derived(item && r.sprint ? sectionOf(item, r.sprint.id, new Set(iterations.map((i) => i.id))) : 'backlog');
	const statusId = $derived(item && r.status ? (item.values[r.status.id] ?? '') : '');
	const pastSprint = (id: string) => classifySprints(iterations, today).past.some((p) => p.id === id);

	// ---- Labels (one priority at a time) and assignees.
	type Picker = 'labels' | 'assignees' | 'parent' | 'existing';
	let picker = $state<Picker | null>(null);
	let pickFilter = $state('');
	function openPicker(p: Picker) {
		picker = picker === p ? null : p;
		pickFilter = '';
	}
	const match = (s: string) => s.toLowerCase().includes(pickFilter.trim().toLowerCase());
	const labelGroups = $derived.by(() => {
		const groups = new Map<string, RepoMeta['labels']['nodes']>();
		for (const l of meta?.labels.nodes ?? []) {
			if (!match(l.name)) continue;
			const k = l.name.includes('/') ? l.name.split('/')[0] + '/' : 'Other';
			groups.set(k, [...(groups.get(k) ?? []), l]);
		}
		return [...groups].sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)));
	});
	function toggleLabel(l: { id: string; name: string; color: string }) {
		if (!issue) return;
		const has = issue.labels.some((x) => x.id === l.id);
		const prefix = r.priorityPrefix.toLowerCase();
		const isPriority = !!prefix && l.name.toLowerCase().startsWith(prefix);
		const drop = has ? [l.id] : isPriority ? issue.labels.filter((x) => x.name.toLowerCase().startsWith(prefix)).map((x) => x.id) : [];
		const add = has ? [] : [l.id];
		void edit(
			has ? `remove ${l.name}` : `add ${l.name}`,
			(i) => ({ ...i, labels: [...i.labels.filter((x) => !drop.includes(x.id)), ...(add.length ? [{ id: l.id, name: l.name, color: l.color }] : [])] }),
			() => issues.labels(issueId, add, drop),
		);
	}
	/** Assignees by login; the API wants node ids, which the repository's users give. */
	function toggleAssignee(login: string) {
		if (!issue) return;
		const user = meta?.assignableUsers.nodes.find((u) => u.login === login) ?? detail?.assignees.nodes.find((u) => u.login === login);
		if (!user) return project.notify(`${login} can't be assigned in ${issue.repo}.`, true);
		const has = issue.assignees.some((a) => a.login === login);
		void edit(
			has ? `unassign ${login}` : `assign ${login}`,
			(i) => ({ ...i, assignees: has ? i.assignees.filter((a) => a.login !== login) : [...i.assignees, { login, avatarUrl: user.avatarUrl }] }),
			() => (has ? issues.assignees(issueId, [], [user.id]) : issues.assignees(issueId, [user.id], [])),
		);
	}
	const me = $derived(auth.viewer?.login ?? null);

	// ---- Parent and sub-issues (plans, so undoable).
	const candidates = $derived.by(() => {
		if (!issue) return [];
		const own = new Set<string>();
		const walk = (id: string) => {
			if (own.has(id)) return;
			own.add(id);
			data.items.find((i) => i.issue.id === id)?.issue.subIssues.forEach(walk);
		};
		walk(issue.id);
		return data.items.filter((i) => i.issue.state === 'OPEN' && !own.has(i.issue.id) && i.issue.id !== issue.parent?.id && match(`#${i.issue.number} ${i.issue.title}`)).slice(0, 50);
	});
	const existingChoices = $derived.by(() => {
		if (!issue) return [];
		const ancestors = new Set<string>();
		for (let p = issue.parent; p && !ancestors.has(p.id); p = data.items.find((i) => i.issue.id === p!.id)?.issue.parent ?? null) ancestors.add(p.id);
		return data.items
			.filter((i) => i.issue.id !== issue.id && !ancestors.has(i.issue.id) && i.issue.parent?.id !== issue.id && i.issue.state === 'OPEN' && match(`#${i.issue.number} ${i.issue.title}`))
			.slice(0, 50);
	});
	const subs = $derived(
		(issue?.subIssues ?? []).map((id) => {
			const it = data.items.find((i) => i.issue.id === id);
			const d = detail?.subIssues.nodes.find((n) => n.id === id);
			return { id, item: it ?? null, number: it?.issue.number ?? d?.number ?? 0, title: it?.issue.title ?? d?.title ?? '…', url: it?.issue.url ?? d?.url ?? '', state: it?.issue.state ?? d?.state ?? 'OPEN', type: it?.issue.issueType ?? d?.issueType ?? null };
		}),
	);
	const sprintName = (id: string | undefined) => iterations.find((i) => i.id === id)?.title ?? 'Backlog';
	const optionName = (id: string | undefined) => r.status?.options.find((o) => o.id === id)?.name ?? '';

	// Reorder sub-issues by drag (within this list only).
	let subDrag = $state<string | null>(null);
	let subOver = $state<{ id: string; below: boolean } | null>(null);
	function subDragOver(e: DragEvent, id: string) {
		if (!subDrag) return;
		e.preventDefault();
		const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
		subOver = id === subDrag ? null : { id, below: e.clientY > b.top + b.height / 2 };
	}
	function subDrop(e: DragEvent) {
		e.preventDefault();
		const o = subOver;
		const child = subDrag;
		subDrag = null;
		subOver = null;
		if (!o || !child || !issue) return;
		run(planSubOrder(ctx, issue.id, child, o.below ? { afterId: o.id } : { beforeId: o.id }));
	}

	// Add sub-issue: created in this issue's repository and section (spec §4.4).
	let subDraft = $state(false);
	async function createSub(title: string, typeId: string | null, open: boolean) {
		if (!issue) return;
		const parentId = issue.id;
		if (open) subDraft = false;
		const id = await project.create({ repoId: issue.repoId, title, typeId, parentId, section: parentSection(ctx, parentId) }, r);
		if (open && id) onselect(id);
	}
	const subPending = $derived(project.pending.filter((p) => p.parentId === issueId));

	// ---- Description.
	let editingBody = $state(false);
	let bodyDraft = $state('');
	let savingBody = $state(false);
	async function saveBody() {
		if (!detail) return;
		savingBody = true;
		try {
			await issues.update(issueId, { body: bodyDraft });
			detail = { ...detail, body: bodyDraft };
			editingBody = false;
		} catch (e) {
			project.notify(`Couldn't save the description: ${errorText(e)}`, true);
		} finally {
			savingBody = false;
		}
	}

	// ---- Comments.
	let commentDraft = $state('');
	let posting = $state(false);
	async function postComment() {
		const body = commentDraft.trim();
		if (!body || posting) return;
		posting = true;
		try {
			const c = await issues.comment(issueId, body);
			comments = [...comments, c];
			commentDraft = '';
		} catch (e) {
			project.notify(`Couldn't comment: ${errorText(e)}`, true);
		} finally {
			posting = false;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && !editingTitle && !editingBody && !picker && !(e.target as HTMLElement).closest('textarea, input')) onclose();
	}
	const stateLabel = (i: Issue) => (i.state === 'OPEN' ? 'Open' : i.stateReason === 'NOT_PLANNED' ? 'Closed · not planned' : 'Closed · completed');
</script>

{#snippet heading(title: string, extra?: import('svelte').Snippet)}
	<div class="mt-5 mb-1.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted uppercase">
		{title}
		{#if extra}<span class="ml-auto flex items-center gap-2 font-normal tracking-normal normal-case">{@render extra()}</span>{/if}
	</div>
{/snippet}

{#snippet pickerBox(placeholder: string, body: import('svelte').Snippet)}
	<div class="mt-1.5 rounded-md border border-line bg-bg shadow-lg">
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="w-full border-b border-line bg-transparent px-2 py-1.5 text-sm outline-none"
			{placeholder}
			autofocus
			bind:value={pickFilter}
			onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), (picker = null))}
		/>
		<div class="max-h-60 overflow-y-auto py-1 text-sm">{@render body()}</div>
	</div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside class="flex h-full min-w-0 flex-col border-l border-line bg-panel" aria-label="Issue detail" {onkeydown}>
	{#if !issue}
		<div class="flex items-center justify-between px-4 py-3 text-sm text-muted">
			This issue is no longer in the project.
			<button class="icon-[lucide--x] size-4 hover:text-fg" onclick={onclose} aria-label="Close panel"></button>
		</div>
	{:else}
		<!-- 1. Header -->
		<header class="flex items-center gap-2 border-b border-line px-4 py-2 text-sm">
			<TypeMark type={issue.issueType} epicType={r.epicType} />
			<select
				class="max-w-32 rounded border border-transparent bg-transparent py-0.5 text-sm hover:border-line"
				value={issue.issueType?.id ?? ''}
				onchange={(e) => setType(e.currentTarget.value)}
				aria-label="Type"
				disabled={!meta}
			>
				<option value="">No type</option>
				{#each typeChoices as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
			</select>
			<a href={issue.url} class="font-mono text-muted hover:text-accent" title="Open on GitHub">{issue.repo.split('/')[1]}#{issue.number}</a>
			<span class="rounded-full px-2 text-xs font-medium {issue.state === 'OPEN' ? 'bg-ok/15 text-ok' : 'bg-[#ab7df8]/15 text-[#ab7df8]'}">{stateLabel(issue)}</span>
			<span class="relative ml-auto">
				{#if issue.state === 'OPEN'}
					<button class="flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-xs hover:bg-bg" onclick={() => (closeMenu = !closeMenu)} aria-expanded={closeMenu}>
						Close<span class="icon-[lucide--chevron-down] size-3"></span>
					</button>
					{#if closeMenu}
						<div class="absolute top-7 right-0 z-30 w-48 rounded-md border border-line bg-bg py-1 text-sm shadow-lg" role="menu">
							{#each [['close', 'Close as completed', 'icon-[lucide--circle-check] text-[#ab7df8]'], ['closeNotPlanned', 'Close as not planned', 'icon-[lucide--circle-slash] text-muted']] as [a, label, icon] (a)}
								<button
									class="flex w-full items-center gap-2 px-3 py-1 text-left hover:bg-panel"
									role="menuitem"
									onclick={() => {
										closeMenu = false;
										run(planState(ctx, issue.id, a as 'close' | 'closeNotPlanned'));
									}}><span class="{icon} size-4"></span>{label}</button
								>
							{/each}
						</div>
					{/if}
				{:else}
					<button class="rounded-md border border-line px-2 py-0.5 text-xs hover:bg-bg" onclick={() => run(planState(ctx, issue.id, 'reopen'))}>Reopen</button>
				{/if}
			</span>
			<button class="icon-[lucide--x] size-4 text-muted hover:text-fg" onclick={onclose} aria-label="Close panel" title="Close (Esc)"></button>
		</header>

		<div class="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
			<!-- 2. Title -->
			{#if editingTitle}
				<!-- svelte-ignore a11y_autofocus -->
				<textarea
					class="mt-3 w-full resize-none rounded-md border border-accent bg-bg px-2 py-1 text-lg font-semibold"
					rows="2"
					autofocus
					bind:value={titleDraft}
					onkeydown={(e) => {
						if (e.key === 'Enter') (e.preventDefault(), saveTitle());
						if (e.key === 'Escape') (e.stopPropagation(), (editingTitle = false));
					}}
					onblur={saveTitle}
					aria-label="Title"
				></textarea>
			{:else}
				<button
					class="mt-3 w-full rounded-md px-2 py-1 -mx-2 text-left text-lg leading-snug font-semibold hover:bg-bg"
					title="Click to edit"
					onclick={() => ((titleDraft = issue.title), (editingTitle = true))}>{issue.title}</button
				>
			{/if}
			{#if detail}
				<p class="text-xs text-muted">Opened {ago(detail.createdAt)}{detail.author ? ` by ${detail.author.login}` : ''}</p>
			{/if}

			<!-- 3. Planning -->
			<div class="mt-4 grid grid-cols-[5rem_1fr] items-center gap-x-3 gap-y-2 text-sm">
				{#if r.sprint}
					<span class="text-muted">Sprint</span>
					<select
						class="rounded-md border border-line bg-bg px-2 py-1"
						value={section}
						aria-label="Sprint"
						onchange={(e) => {
							const to = e.currentTarget.value as SectionKey;
							e.currentTarget.value = section;
							run(planSectionMove(ctx, issue.id, to));
						}}
					>
						<option value="backlog">Backlog</option>
						{#each sprintChoices as it (it.id)}
							<option value="sprint:{it.id}" disabled={pastSprint(it.id) && section !== `sprint:${it.id}`}>{it.title}{pastSprint(it.id) ? ' (past)' : ''}</option>
						{/each}
					</select>
				{/if}
				{#if r.status}
					<span class="text-muted">Status</span>
					<select
						class="rounded-md border border-line bg-bg px-2 py-1"
						value={statusId}
						aria-label="Status"
						onchange={(e) => {
							const to = e.currentTarget.value;
							e.currentTarget.value = statusId;
							run(planBoardMove(ctx, issue.id, to));
						}}
					>
						{#if !statusId}<option value="">No status</option>{/if}
						{#each r.status.options as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
					</select>
				{/if}
			</div>

			<!-- 4. Labels -->
			{#snippet addLabel()}<button class="text-accent hover:underline" onclick={() => openPicker('labels')} disabled={!meta}>{picker === 'labels' ? 'Done' : '+ Add'}</button>{/snippet}
			{@render heading('Labels', addLabel)}
			<div class="flex flex-wrap gap-1.5">
				{#each issue.labels as l (l.id)}
					<span class="flex items-center gap-1 rounded-full border px-2 text-xs leading-5" style={labelStyle(l.color)}>
						{l.name}<button class="icon-[lucide--x] size-3 opacity-70 hover:opacity-100" onclick={() => toggleLabel(l)} aria-label="Remove {l.name}"></button>
					</span>
				{:else}
					<span class="text-sm text-muted">None</span>
				{/each}
			</div>
			{#if picker === 'labels'}
				{#snippet labelList()}
					{#each labelGroups as [group, list] (group)}
						<div class="px-2 pt-1.5 pb-0.5 text-[11px] font-semibold text-muted">{group}</div>
						{#each list as l (l.id)}
							{@const on = issue.labels.some((x) => x.id === l.id)}
							<button class="flex w-full items-center gap-2 px-2 py-0.5 text-left hover:bg-panel" onclick={() => toggleLabel(l)} title={l.description ?? ''}>
								<span class="{on ? 'icon-[lucide--check]' : ''} size-3.5 shrink-0 text-accent"></span>
								<span class="size-2.5 shrink-0 rounded-full" style="background: #{l.color}"></span>
								<span class="truncate">{l.name}</span>
							</button>
						{/each}
					{:else}<p class="px-2 py-1 text-muted">No labels match.</p>{/each}
				{/snippet}
				{@render pickerBox('Filter labels', labelList)}
			{/if}

			<!-- 5. Assignees -->
			{#snippet addPerson()}
				{#if me && !issue.assignees.some((a) => a.login === me)}<button class="text-accent hover:underline" onclick={() => toggleAssignee(me)} disabled={!meta}>Assign me</button>{/if}
				<button class="text-accent hover:underline" onclick={() => openPicker('assignees')} disabled={!meta}>{picker === 'assignees' ? 'Done' : '+ Add'}</button>
			{/snippet}
			{@render heading('Assignees', addPerson)}
			<div class="flex flex-wrap gap-2">
				{#each issue.assignees as a (a.login)}
					<span class="flex items-center gap-1.5 rounded-full border border-line py-0.5 pr-2 pl-0.5 text-xs">
						<img src={a.avatarUrl} alt="" class="size-5 rounded-full" />{a.login}
						<button class="icon-[lucide--x] size-3 text-muted hover:text-fg" onclick={() => toggleAssignee(a.login)} aria-label="Unassign {a.login}"></button>
					</span>
				{:else}
					<span class="text-sm text-muted">No one</span>
				{/each}
			</div>
			{#if picker === 'assignees'}
				{#snippet userList()}
					{#each (meta?.assignableUsers.nodes ?? []).filter((u) => match(`${u.login} ${u.name ?? ''}`)) as u (u.id)}
						{@const on = issue.assignees.some((a) => a.login === u.login)}
						<button class="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-panel" onclick={() => toggleAssignee(u.login)}>
							<span class="{on ? 'icon-[lucide--check]' : ''} size-3.5 shrink-0 text-accent"></span>
							<img src={u.avatarUrl} alt="" class="size-5 rounded-full" />
							<span>{u.login}</span>{#if u.name}<span class="truncate text-muted">{u.name}</span>{/if}
						</button>
					{:else}<p class="px-2 py-1 text-muted">No one matches.</p>{/each}
				{/snippet}
				{@render pickerBox('Filter people', userList)}
			{/if}

			<!-- 6. Parent -->
			{#snippet parentActions()}
				<button class="text-accent hover:underline" onclick={() => openPicker('parent')}>{picker === 'parent' ? 'Cancel' : 'Change…'}</button>
				{#if issue.parent}<button class="text-accent hover:underline" onclick={() => run(planSetParent(ctx, issue.id, null))}>Remove</button>{/if}
			{/snippet}
			{@render heading('Parent', parentActions)}
			{#if issue.parent}
				{@const p = issue.parent}
				{@const inProject = data.items.some((i) => i.issue.id === p.id)}
				<button class="flex w-full items-center gap-1.5 text-left text-sm hover:text-accent" onclick={() => (inProject ? onselect(p.id) : window.open(p.url))} title={inProject ? 'Show it' : 'Not in this project: open on GitHub'}>
					<span class="text-muted">⤷</span><TypeMark type={p.issueType} closed={p.state === 'CLOSED'} epicType={r.epicType} />
					<span class="font-mono text-xs text-muted">#{p.number}</span><span class="truncate">{p.title}</span>
				</button>
			{:else}
				<p class="text-sm text-muted">Top level</p>
			{/if}
			{#if picker === 'parent'}
				{#snippet parentList()}
					{#each candidates as c (c.id)}
						<button class="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-panel" onclick={() => ((picker = null), run(planSetParent(ctx, issue.id, c.issue.id)))}>
							<TypeMark type={c.issue.issueType} epicType={r.epicType} />
							<span class="font-mono text-xs text-muted">#{c.issue.number}</span><span class="truncate">{c.issue.title}</span>
						</button>
					{:else}<p class="px-2 py-1 text-muted">No open issues match.</p>{/each}
				{/snippet}
				{@render pickerBox('Find an open issue in the project', parentList)}
			{/if}

			<!-- 7. Sub-issues -->
			{#snippet subActions()}
				{#if issue.subTotal}<span class="text-muted">{issue.subCompleted} of {issue.subTotal} done</span>{/if}
				{#if issue.state === 'OPEN'}<button class="text-accent hover:underline" onclick={() => (subDraft = !subDraft)}>{subDraft ? 'Cancel' : 'Add sub-issue'}</button>{/if}
				<button class="text-accent hover:underline" onclick={() => openPicker('existing')}>{picker === 'existing' ? 'Cancel' : 'Add existing…'}</button>
			{/snippet}
			{@render heading('Sub-issues', subActions)}
			{#if issue.subTotal}
				<div class="mb-1.5 h-1 overflow-hidden rounded-full bg-line"><div class="h-full bg-ok" style="width: {(issue.subCompleted / issue.subTotal) * 100}%"></div></div>
			{/if}
			{#if picker === 'existing'}
				{#snippet existingList()}
					{#each existingChoices as c (c.id)}
						<button class="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-panel" onclick={() => ((picker = null), run(planSetParent(ctx, c.issue.id, issue.id)))}>
							<TypeMark type={c.issue.issueType} epicType={r.epicType} />
							<span class="font-mono text-xs text-muted">#{c.issue.number}</span><span class="truncate">{c.issue.title}</span>
							{#if c.issue.parent}<span class="ml-auto shrink-0 text-xs text-muted">from #{c.issue.parent.number}</span>{/if}
						</button>
					{:else}<p class="px-2 py-1 text-muted">No open issues match.</p>{/each}
				{/snippet}
				{@render pickerBox('Find an open issue to make a sub-issue', existingList)}
			{/if}
			<ul class="text-sm" role="list" ondragleave={(e) => !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node) && (subOver = null)}>
				{#each subs as s (s.id)}
					<li
						class="group flex items-center gap-1.5 rounded py-0.5 {subDrag === s.id ? 'opacity-40' : ''}
							{subOver?.id === s.id ? (subOver.below ? 'shadow-[0_2px_0_0_var(--color-accent)]' : 'shadow-[0_-2px_0_0_var(--color-accent)]') : ''}"
						draggable={!!s.item}
						ondragstart={(e) => {
							e.dataTransfer!.effectAllowed = 'move';
							e.dataTransfer!.setData('text/plain', s.url);
							subDrag = s.id;
						}}
						ondragend={() => ((subDrag = null), (subOver = null))}
						ondragover={(e) => subDragOver(e, s.id)}
						ondrop={subDrop}
					>
						<span class="icon-[lucide--grip-vertical] size-3.5 shrink-0 cursor-grab text-muted opacity-0 group-hover:opacity-100"></span>
						<TypeMark type={s.type} closed={s.state === 'CLOSED'} epicType={r.epicType} />
						<span class="font-mono text-xs text-muted">#{s.number}</span>
						{#if s.item}
							<button class="min-w-0 flex-1 truncate text-left hover:text-accent {s.state === 'CLOSED' ? 'text-muted' : ''}" onclick={() => onselect(s.id)}>{s.title}</button>
							{@const sp = r.sprint ? s.item.values[r.sprint.id] : undefined}
							{@const st = r.status ? s.item.values[r.status.id] : undefined}
							<span class="shrink-0 text-xs text-muted">{sprintName(sp)}{sp && st ? ` · ${optionName(st)}` : ''}</span>
						{:else}
							<a href={s.url} class="min-w-0 flex-1 truncate hover:text-accent {s.state === 'CLOSED' ? 'text-muted' : ''}" title="Not in this project">{s.title}</a>
							<span class="shrink-0 text-xs text-muted">not in project</span>
						{/if}
					</li>
				{:else}
					{#if !subPending.length && !subDraft}<li class="text-muted">None</li>{/if}
				{/each}
				{#each subPending as p (p.key)}
					<li class="flex items-center gap-1.5 py-0.5 pl-5 text-muted" aria-busy="true">
						<span class="icon-[lucide--loader-circle] size-3.5 animate-spin"></span><span class="truncate">{p.title}</span>
					</li>
				{/each}
			</ul>
			{#if subDraft}
				<div class="-mx-1"><QuickCreate repo={issue.repo} sub={true} oncreate={createSub} oncancel={() => (subDraft = false)} /></div>
			{/if}

			<!-- 8. Linked pull requests -->
			{#if issue.pullRequests.length || detail?.closedByPullRequestsReferences.nodes.length}
				{@render heading('Linked pull requests')}
				<ul class="space-y-1 text-sm">
					{#each detail?.closedByPullRequestsReferences.nodes ?? [] as pr (pr.url)}
						{@const look = prIcon({ ...pr, repo: pr.repository.nameWithOwner })}
						<li class="flex items-center gap-1.5">
							<span class="{look.icon} {look.cls} size-4 shrink-0" title={look.label}></span>
							<a href="/pr?repo={encodeURIComponent(pr.repository.nameWithOwner)}&number={pr.number}" class="min-w-0 flex-1 truncate hover:text-accent" title="Open in GHBuddy">{pr.title}</a>
							<span class="shrink-0 font-mono text-xs text-muted">#{pr.number}</span>
						</li>
					{/each}
				</ul>
			{/if}

			<!-- 9. Description -->
			{#snippet bodyActions()}
				{#if detail && !editingBody}<button class="text-accent hover:underline" onclick={() => ((bodyDraft = detail!.body), (editingBody = true))}>Edit</button>{/if}
			{/snippet}
			{@render heading('Description', bodyActions)}
			{#if loadError}
				<p class="text-sm text-bad">{loadError} <button class="text-accent hover:underline" onclick={() => loadDetail(issueId)}>Retry</button></p>
			{:else if !detail}
				<p class="text-sm text-muted">Loading…</p>
			{:else if editingBody}
				<textarea
					class="h-64 w-full rounded-md border border-line bg-bg p-2 font-mono text-xs"
					bind:value={bodyDraft}
					aria-label="Description"
					onkeydown={(e) => {
						if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.preventDefault(), void saveBody());
						if (e.key === 'Escape') (e.stopPropagation(), (editingBody = false));
					}}
				></textarea>
				<div class="mt-1.5 flex justify-end gap-2 text-sm">
					<button class="rounded-md px-2 py-1 text-muted hover:text-fg" onclick={() => (editingBody = false)}>Cancel</button>
					<button class="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50" disabled={savingBody} onclick={saveBody}>{savingBody ? 'Saving…' : 'Save'}</button>
				</div>
			{:else if detail.body.trim()}
				<div class="prose-gh text-sm">{@html markdown(detail.body)}</div>
			{:else}
				<p class="text-sm text-muted">No description.</p>
			{/if}

			<!-- 10. Comments -->
			{#if detail}
				{@render heading(`Comments (${detail.comments.totalCount})`)}
				{#if detail.comments.pageInfo.hasPreviousPage}
					<button class="mb-2 text-xs text-accent hover:underline" onclick={earlier}>Show 20 earlier</button>
				{/if}
				<div class="space-y-3">
					{#each comments as c (c.id)}
						<article class="rounded-md border border-line bg-bg">
							<header class="flex items-center gap-1.5 border-b border-line px-2.5 py-1 text-xs text-muted">
								{#if c.author}<img src={c.author.avatarUrl} alt="" class="size-4 rounded-full" /><span class="font-medium text-fg">{c.author.login}</span>{/if}
								<a href={c.url} class="hover:underline">{ago(c.createdAt)}</a>
							</header>
							<div class="prose-gh px-2.5 py-2 text-sm">{@html markdown(c.body)}</div>
						</article>
					{/each}
				</div>
				<textarea
					class="mt-3 h-20 w-full rounded-md border border-line bg-bg p-2 text-sm"
					placeholder="Add a comment (Markdown, ⌘Enter to post)"
					bind:value={commentDraft}
					aria-label="New comment"
					onkeydown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void postComment())}
				></textarea>
				<div class="flex justify-end">
					<button class="rounded-md bg-accent px-3 py-1 text-sm text-white disabled:opacity-50" disabled={!commentDraft.trim() || posting} onclick={postComment}>{posting ? 'Posting…' : 'Comment'}</button>
				</div>
			{/if}
		</div>
	{/if}
</aside>
