<!-- Issues (spec docs/specs/issues-and-projects.md): plan sprints from a GitHub
     Project and follow the current sprint on a board. -->
<script lang="ts" module>
	/** The project shown; kept while the app runs, so it opens on the default project at launch. */
	const view = $state<{ project: string | null }>({ project: null });
</script>

<script lang="ts">
	import { errorText, gh, projects } from '#lib/api.js';
	import BoardView from '#lib/components/issues/BoardView.svelte';
	import FilterBar from '#lib/components/issues/FilterBar.svelte';
	import IssuePanel from '#lib/components/issues/IssuePanel.svelte';
	import { matcher, noteHidden } from '#lib/project/filter.js';
	import type { Plan } from '#lib/project/plan.js';
	import { session as auth } from '#lib/session.svelte.js';
	import SprintsView from '#lib/components/issues/SprintsView.svelte';
	import UndoToast from '#lib/components/issues/UndoToast.svelte';
	import { ProjectSession } from '#lib/project/session.svelte.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { isInvalid, planFixStale, staleClosed } from '#lib/project/plan.js';
	import { resolve } from '#lib/project/roles.js';
	import { localToday } from '#lib/project/sprints.js';
	import { parseProjectKey, projectLabels, startProject } from '#lib/project/types.js';
	import { refresh } from '#lib/refresh.svelte.js';
	import { rememberProjectTitles, saveSetting, setProjectPrefs, settings } from '#lib/settings.svelte.js';

	const defaultKey = $derived(startProject(settings.projects, settings.defaultProject));
	const key = $derived(view.project && settings.projects.includes(view.project) ? view.project : defaultKey);
	const labels = $derived(projectLabels(settings.projects, settings.projectTitles));

	// Titles for the project menu: fetch them once if any shown project lacks one.
	let titlesAsked = false;
	$effect(() => {
		if (!settings.loaded || titlesAsked || settings.projects.every((k) => settings.projectTitles[k])) return;
		titlesAsked = true;
		void (async () => {
			try {
				rememberProjectTitles(await projects.list(settings.owners.length ? settings.owners : await gh.owners()));
			} catch {
				// Labels fall back to "owner #n".
			}
		})();
	});
	const prefs = $derived(key ? (settings.projectPrefs[key] ?? {}) : {});
	const tab = $derived(prefs.tab ?? 'sprints');

	/** The loaded project and changes to it. */
	const project = new ProjectSession();
	const data = $derived(project.data);
	let loading = $state(false);
	let error = $state('');
	let updated = $state<Date | null>(null);
	let today = $state(localToday());
	let selected = $state<string | null>(null);
	/** The project a load is for: a late answer for another project is dropped. */
	let loadingFor = '';

	async function load(k: string) {
		const p = parseProjectKey(k);
		if (!p) return;
		loadingFor = k;
		loading = true;
		try {
			const d = await projects.load(p.owner, p.number);
			if (loadingFor !== k) return;
			project.data = d;
			rememberProjectTitles([{ ...p, title: d.title }]);
			error = '';
			updated = new Date();
			today = localToday();
			if (selected && !d.items.some((i) => i.issue.id === selected)) selected = null;
		} catch (e) {
			if (loadingFor === k) error = errorText(e);
		} finally {
			if (loadingFor === k) loading = false;
		}
	}

	$effect(() => {
		void refresh.tick;
		if (!settings.loaded || !key) return;
		void load(key);
	});

	// Switching project: drop the old data straight away.
	let shownKey = $state<string | null>(null);
	$effect(() => {
		if (key !== shownKey) {
			shownKey = key;
			project.data = null;
			project.dismiss();
			selected = null;
			error = '';
		}
	});

	const r = $derived(data ? resolve(data, prefs) : null);
	/** Closed issues whose Status on GitHub isn't done (spec §6.6). */
	const stale = $derived(data && r ? staleClosed({ data, r }).length : 0);
	function fixStale() {
		if (!data || !r) return;
		const plan = planFixStale({ data, r });
		if (!isInvalid(plan)) void project.run(plan);
	}
	const setTab = (t: 'sprints' | 'board') => key && setProjectPrefs(key, { tab: t });

	// Filters (spec §4.6): one matcher for both views; moves note issues it hides.
	const me = $derived(auth.viewer?.login ?? null);
	const match = $derived(r ? matcher(prefs.filters, { me, priorityPrefix: r.priorityPrefix }) : null);
	const plan = (p: Plan) => data && project.run(noteHidden(p, data, match));

	// The detail panel's width: drag its edge (or arrow keys on it), saved.
	const PANEL_MIN = 320;
	const clampPanel = (w: number) => Math.round(Math.min(Math.max(w, PANEL_MIN), Math.max(PANEL_MIN, window.innerWidth * 0.6)));
	let panelLive = $state<number | null>(null);
	const panelWidth = $derived(panelLive ?? settings.issuePanelWidth);
	function panelResize(e: PointerEvent) {
		if (!(e.buttons & 1)) return;
		const right = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect().right;
		panelLive = clampPanel(right - e.clientX);
	}
	function panelResizeEnd() {
		if (panelLive !== null) void saveSetting('issuePanelWidth', panelLive);
		panelLive = null;
	}
	function panelResizeKey(e: KeyboardEvent) {
		const step = e.shiftKey ? 64 : 16;
		if (e.key === 'ArrowLeft') void saveSetting('issuePanelWidth', clampPanel(settings.issuePanelWidth + step));
		else if (e.key === 'ArrowRight') void saveSetting('issuePanelWidth', clampPanel(settings.issuePanelWidth - step));
		else if (e.key === 'Home' || e.key === 'Enter') void saveSetting('issuePanelWidth', 420);
		else return;
		e.preventDefault();
	}
</script>

<div class="flex h-full flex-col">
	<PageHeader title="Issues" {loading} {updated}>
		{#snippet lead()}
			{#if settings.projects.length}
				<label class="flex min-w-0 items-center gap-1.5 text-sm">
					<span class="icon-[lucide--square-kanban] size-4 shrink-0 text-muted"></span>
					<select class="min-w-0 rounded-md border border-line bg-bg px-2 py-1 font-medium" value={key} onchange={(e) => (view.project = e.currentTarget.value)} aria-label="Project">
						{#each settings.projects as k (k)}<option value={k}>{labels[k]}{k === defaultKey ? ' (default)' : ''}</option>{/each}
					</select>
				</label>
			{/if}
		{/snippet}
		{#if data}
			<a href={data.url} class="flex items-center gap-1 text-sm text-muted hover:text-fg" title="Open the project on GitHub">
				GitHub<span class="icon-[lucide--external-link] size-3.5"></span>
			</a>
		{/if}
	</PageHeader>

	{#if !settings.loaded}
		<!-- settings loading -->
	{:else if !key}
		<div class="m-auto max-w-md p-6 text-center">
			<span class="icon-[lucide--square-kanban] size-10 text-muted"></span>
			<p class="mt-3 font-medium">No projects to plan with yet</p>
			<p class="mt-1 text-sm text-muted">Pick the GitHub Projects to show here in Settings → Projects.</p>
			<a href="/settings" class="mt-4 inline-block rounded-md bg-accent px-3 py-1.5 text-sm text-white">Open Settings</a>
		</div>
	{:else}
		<div class="flex items-center gap-1 border-b border-line px-6 text-sm">
			{#each [['sprints', 'Sprints'], ['board', 'Board']] as [t, label] (t)}
				<button
					class="-mb-px border-b-2 px-3 py-2 {tab === t ? 'border-accent font-medium' : 'border-transparent text-muted hover:text-fg'}"
					onclick={() => setTab(t as 'sprints' | 'board')}
				>
					{label}
				</button>
			{/each}
		</div>

		{#if data && r}
			<FilterBar {data} filters={prefs.filters ?? {}} priorityPrefix={r.priorityPrefix} {me} onchange={(f) => setProjectPrefs(key, { filters: Object.keys(f).length ? f : undefined })}>
				{#if tab === 'sprints'}
					<label class="ml-2 flex items-center gap-1.5 text-muted">
						<input type="checkbox" checked={prefs.showClosed ?? false} onchange={() => setProjectPrefs(key, { showClosed: !prefs.showClosed || undefined })} />
						Show closed in backlog
					</label>
				{/if}
			</FilterBar>
		{/if}
		{#if error}
			<p class="m-6 rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p>
		{/if}
		{#if data && r && stale}
			<div class="flex items-center gap-2 border-b border-line bg-warn/10 px-6 py-1.5 text-sm">
				<span class="icon-[lucide--triangle-alert] size-4 text-warn"></span>
				<span>{stale} closed issue{stale === 1 ? '' : 's'} still {stale === 1 ? 'has' : 'have'} an old Status on GitHub.</span>
				<button class="font-medium text-accent hover:underline" onclick={fixStale}>Set to {r.status?.options.find((o) => o.id === r.roles.done)?.name ?? 'Done'}</button>
				<a href="{data.url}/workflows" class="ml-auto text-xs text-muted hover:text-fg" title="Turn on GitHub's 'Item closed' workflow to keep Status in step">Fix it on GitHub ↗</a>
			</div>
		{/if}
		{#if data && r}
			<div class="flex min-h-0 flex-1">
				<div class="flex min-w-0 flex-1 flex-col">
					{#if tab === 'sprints'}
						<SprintsView
							{data}
							{r}
							{prefs}
							projectKey={key}
							{today}
							{selected}
							onselect={(id) => (selected = id)}
							onplan={plan}
							{match}
							oncreate={(n) => project.create(n, r)}
							onaddsprint={() => (r.sprint ? project.addSprint(r.sprint.id, today) : Promise.resolve(false))}
							pending={project.pending}
						/>
					{:else}
						<BoardView {data} {r} {prefs} projectKey={key} {today} {selected} {match} onselect={(id) => (selected = id)} onplan={plan} />
					{/if}
				</div>
				{#if selected}
					<div class="relative flex shrink-0" style="width: {panelWidth}px">
						<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
						<div
							role="separator"
							aria-orientation="vertical"
							aria-label="Resize the issue panel"
							aria-valuenow={panelWidth}
							tabindex="0"
							class="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-accent/30 focus:bg-accent/30 focus:outline-none"
							onpointerdown={(e) => (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)}
							onpointermove={panelResize}
							onpointerup={panelResizeEnd}
							onkeydown={panelResizeKey}
						></div>
						<div class="min-w-0 flex-1">
							<IssuePanel issueId={selected} {data} {r} {today} {project} onselect={(id) => (selected = id)} onclose={() => (selected = null)} />
						</div>
					</div>
				{/if}
			</div>
		{:else if loading}
			<p class="m-6 text-sm text-muted">Loading {labels[key]}…</p>
		{/if}
	{/if}
</div>

<UndoToast session={project} />
