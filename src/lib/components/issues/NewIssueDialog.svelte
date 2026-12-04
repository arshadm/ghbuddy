<!-- New issue dialog: the "+ New issue" row at the end of a sprint or the backlog.
     Title, description, repository, type, sprint, priority, labels and assignees;
     ⌘Enter creates. The issue is created in the background (a spinner row in its
     section), so the dialog closes straight away, or clears for the next with
     "Create more". -->
<script lang="ts">
	import type { NewIssueExtra, RepoMeta } from '#lib/api.js';
	import { defaultType, repoMeta } from '#lib/project/create.js';
	import type { SectionKey } from '#lib/project/tree.js';
	import { onMount } from 'svelte';

	let {
		repos,
		repo: initialRepo,
		sections,
		section: initialSection,
		priorityPrefix,
		me,
		oncreate,
		onclose,
	}: {
		/** Repositories the project's issues come from. */
		repos: { repo: string; repoId: string }[];
		repo: string;
		/** Where it can be planned: the open sprints and the backlog. */
		sections: { key: SectionKey; label: string }[];
		section: SectionKey;
		priorityPrefix: string;
		me: string | null;
		oncreate: (n: { repoId: string; title: string; typeId: string | null; section: SectionKey; extra: NewIssueExtra }, open: boolean) => void;
		onclose: () => void;
	} = $props();

	let dialog = $state<HTMLDialogElement>();
	let titleInput = $state<HTMLInputElement>();
	// svelte-ignore state_referenced_locally
	let repo = $state(initialRepo);
	// svelte-ignore state_referenced_locally
	let section = $state<SectionKey>(initialSection);
	let title = $state('');
	let body = $state('');
	let typeId = $state<string | null>(null);
	let labelIds = $state<string[]>([]);
	let assignees = $state<string[]>([]);
	let more = $state(false);
	let meta = $state<RepoMeta | null>(null);
	let metaError = $state('');
	let labelFilter = $state('');
	let peopleFilter = $state('');

	onMount(() => {
		dialog?.showModal();
		titleInput?.focus();
	});

	// The repository's types, labels and people; picks reset when it changes.
	$effect(() => {
		const r = repo;
		meta = null;
		metaError = '';
		labelIds = [];
		assignees = [];
		repoMeta(r)
			.then((m) => {
				if (r !== repo) return;
				meta = m;
				if (!typeId || !m.issueTypes.nodes.some((t) => t.id === typeId)) typeId = defaultType(m.issueTypes.nodes, false);
			})
			.catch((e) => r === repo && (metaError = `Couldn't load ${r}'s labels and people: ${e}`));
	});

	const prefix = $derived(priorityPrefix.toLowerCase());
	const isPriority = (name: string) => !!prefix && name.toLowerCase().startsWith(prefix);
	const priorities = $derived((meta?.labels.nodes ?? []).filter((l) => isPriority(l.name)));
	const priorityId = $derived(labelIds.find((id) => priorities.some((p) => p.id === id)) ?? '');
	function setPriority(id: string) {
		labelIds = [...labelIds.filter((x) => !priorities.some((p) => p.id === x)), ...(id ? [id] : [])];
	}
	const otherLabels = $derived((meta?.labels.nodes ?? []).filter((l) => !isPriority(l.name)));
	const shownLabels = $derived(otherLabels.filter((l) => l.name.toLowerCase().includes(labelFilter.trim().toLowerCase())));
	const toggleLabel = (id: string) => (labelIds = labelIds.includes(id) ? labelIds.filter((x) => x !== id) : [...labelIds, id]);
	const people = $derived(meta?.assignableUsers.nodes ?? []);
	const shownPeople = $derived(people.filter((u) => `${u.login} ${u.name ?? ''}`.toLowerCase().includes(peopleFilter.trim().toLowerCase())));
	const toggleAssignee = (login: string) => (assignees = assignees.includes(login) ? assignees.filter((x) => x !== login) : [...assignees, login]);
	const canAssignMe = $derived(!!me && people.some((u) => u.login === me));

	const repoId = $derived(repos.find((r) => r.repo === repo)?.repoId ?? '');
	const ready = $derived(!!title.trim() && !!repoId);

	function create(open = false) {
		if (!ready) return titleInput?.focus();
		const ids = people.filter((u) => assignees.includes(u.login)).map((u) => u.id);
		oncreate({ repoId, title: title.trim(), typeId, section, extra: { body: body.trim() || undefined, labelIds, assigneeIds: ids } }, open && !more);
		if (more && !open) {
			title = '';
			body = '';
			titleInput?.focus();
		} else dialog?.close();
	}

	function onkeydown(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			create(e.shiftKey);
		}
	}
	const field = 'rounded-md border border-line bg-bg px-2 py-1 text-sm';
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	class="m-auto flex max-h-[90vh] w-[min(46rem,94vw)] flex-col overflow-hidden rounded-lg border border-line bg-bg p-0 text-fg shadow-2xl backdrop:bg-black/40"
	aria-label="New issue"
	{onkeydown}
	onclose={onclose}
>
	<header class="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
		<span class="icon-[lucide--circle-plus] size-4 text-accent"></span>
		<h2 class="min-w-0 flex-1 truncate font-semibold">New issue</h2>
		<button class="rounded p-1 text-muted hover:bg-panel hover:text-fg" aria-label="Close" onclick={() => dialog?.close()}><span class="icon-[lucide--x] size-4"></span></button>
	</header>

	<div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm">
		<input bind:this={titleInput} bind:value={title} class="w-full {field} py-1.5 text-base" placeholder="Title" aria-label="Title" onkeydown={(e) => e.key === 'Enter' && !e.metaKey && !e.ctrlKey && (e.preventDefault(), create())} />
		<textarea bind:value={body} class="h-36 w-full {field} font-mono" placeholder="Description (Markdown, optional)" aria-label="Description"></textarea>

		<div class="grid grid-cols-[6rem_1fr] items-center gap-x-3 gap-y-2">
			{#if repos.length > 1}
				<label for="ni-repo" class="text-muted">Repository</label>
				<select id="ni-repo" class={field} bind:value={repo}>
					{#each repos as r (r.repo)}<option value={r.repo}>{r.repo}</option>{/each}
				</select>
			{/if}
			<label for="ni-type" class="text-muted">Type</label>
			<select id="ni-type" class={field} bind:value={typeId} disabled={!meta?.issueTypes.nodes.length}>
				{#if !meta?.issueTypes.nodes.length}<option value={null}>{meta ? 'No issue types' : 'Loading…'}</option>{/if}
				{#each meta?.issueTypes.nodes ?? [] as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
			</select>
			<label for="ni-sprint" class="text-muted">Sprint</label>
			<select id="ni-sprint" class={field} bind:value={section}>
				{#each sections as s (s.key)}<option value={s.key}>{s.label}</option>{/each}
			</select>
			{#if priorities.length}
				<label for="ni-priority" class="text-muted">Priority</label>
				<select id="ni-priority" class={field} value={priorityId} onchange={(e) => setPriority(e.currentTarget.value)}>
					<option value="">None</option>
					{#each priorities as p (p.id)}<option value={p.id}>{p.name.slice(priorityPrefix.length)}</option>{/each}
				</select>
			{/if}
		</div>

		{#if metaError}<p class="text-bad">{metaError}</p>{/if}

		<div class="grid grid-cols-2 gap-3">
			<fieldset class="flex min-h-0 flex-col rounded-md border border-line">
				<legend class="ml-2 px-1 text-muted">Labels{labelIds.length - (priorityId ? 1 : 0) ? ` · ${labelIds.length - (priorityId ? 1 : 0)}` : ''}</legend>
				<input bind:value={labelFilter} class="mx-2 mb-1 rounded border border-line bg-bg px-1.5 py-0.5 text-xs" placeholder="Filter labels" aria-label="Filter labels" />
				<ul class="h-40 overflow-y-auto px-1 pb-1">
					{#each shownLabels as l (l.id)}
						<li>
							<label class="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-panel">
								<input type="checkbox" checked={labelIds.includes(l.id)} onchange={() => toggleLabel(l.id)} />
								<span class="size-2.5 shrink-0 rounded-full" style="background: #{l.color}"></span>
								<span class="truncate">{l.name}</span>
							</label>
						</li>
					{:else}<li class="px-1 text-muted">{meta ? 'No labels match.' : 'Loading…'}</li>{/each}
				</ul>
			</fieldset>
			<fieldset class="flex min-h-0 flex-col rounded-md border border-line">
				<legend class="ml-2 px-1 text-muted">
					Assignees{assignees.length ? ` · ${assignees.length}` : ''}
					{#if canAssignMe && !assignees.includes(me!)}<button type="button" class="ml-1 text-accent hover:underline" onclick={() => toggleAssignee(me!)}>Assign me</button>{/if}
				</legend>
				<input bind:value={peopleFilter} class="mx-2 mb-1 rounded border border-line bg-bg px-1.5 py-0.5 text-xs" placeholder="Filter people" aria-label="Filter people" />
				<ul class="h-40 overflow-y-auto px-1 pb-1">
					{#each shownPeople as u (u.id)}
						<li>
							<label class="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-panel">
								<input type="checkbox" checked={assignees.includes(u.login)} onchange={() => toggleAssignee(u.login)} />
								<img src={u.avatarUrl} alt="" class="size-4 rounded-full" />
								<span class="truncate">{u.login}{#if u.name}<span class="ml-1 text-muted">· {u.name}</span>{/if}</span>
							</label>
						</li>
					{:else}<li class="px-1 text-muted">{meta ? 'No one matches.' : 'Loading…'}</li>{/each}
				</ul>
			</fieldset>
		</div>
	</div>

	<footer class="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3 text-sm">
		<label class="flex items-center gap-1.5 text-muted" title="Keep the dialog open to create another"><input type="checkbox" bind:checked={more} /> Create more</label>
		<span class="ml-auto text-xs text-muted">⌘↵ create · ⇧⌘↵ create and open</span>
		<button class="rounded-md border border-line px-3 py-1.5 hover:bg-panel" onclick={() => dialog?.close()}>Cancel</button>
		<button class="rounded-md bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50" disabled={!ready} onclick={() => create()}>Create issue</button>
	</footer>
</dialog>
