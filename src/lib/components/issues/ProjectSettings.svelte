<!-- Settings → Projects (spec §4.7): pick the projects Issues shows, and each one's
     fields, status roles, epic type, priority prefix and default repository. -->
<script lang="ts">
	import { errorText, gh, projects } from '#lib/api.js';
	import { resolve } from '#lib/project/roles.js';
	import { projectKey, startProject, type IterationField, type ProjectData, type ProjectSummary, type SelectField } from '#lib/project/types.js';
	import { rememberProjectTitles, saveSetting, setProjectPrefs, settings } from '#lib/settings.svelte.js';

	let list = $state<ProjectSummary[] | null>(null);
	let error = $state('');
	let loading = $state(false);

	/** Owners to look in: the monitored ones, else the viewer and their orgs. */
	async function owners(): Promise<string[]> {
		return settings.owners.length ? settings.owners : await gh.owners();
	}

	async function load() {
		if (loading || list) return;
		loading = true;
		try {
			list = await projects.list(await owners());
			rememberProjectTitles(list);
			error = '';
		} catch (e) {
			error = errorText(e);
		} finally {
			loading = false;
		}
	}

	const isOn = (key: string) => settings.projects.includes(key);
	/** The project Issues opens on at launch. */
	const defaultKey = $derived(startProject(settings.projects, settings.defaultProject));
	function toggle(key: string) {
		void saveSetting('projects', isOn(key) ? settings.projects.filter((k) => k !== key) : [...settings.projects, key]);
	}

	// Ticked projects' details (fields, repos), loaded when their options open.
	let detail = $state<Record<string, ProjectData | string>>({});
	async function loadDetail(p: ProjectSummary) {
		const key = projectKey(p);
		if (detail[key]) return;
		detail[key] = 'Loading…';
		try {
			detail[key] = await projects.load(p.owner, p.number);
		} catch (e) {
			detail[key] = errorText(e);
		}
	}

	const iterationFields = (d: ProjectData) => d.fields.filter((f): f is IterationField => f.kind === 'iteration');
	const selectFields = (d: ProjectData) => d.fields.filter((f): f is SelectField => f.kind === 'singleSelect');
	/** Repositories the project's issues come from, most issues first. */
	function repos(d: ProjectData): string[] {
		const n = new Map<string, number>();
		for (const i of d.items) n.set(i.issue.repo, (n.get(i.issue.repo) ?? 0) + 1);
		return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r);
	}
	function types(d: ProjectData): string[] {
		return [...new Set(d.items.map((i) => i.issue.issueType?.name).filter((t): t is string => !!t))].sort();
	}
	const set = (key: string, patch: Parameters<typeof setProjectPrefs>[1]) => setProjectPrefs(key, patch);
</script>

<details class="group mb-2 rounded-md border border-line" ontoggle={(e) => (e.currentTarget as HTMLDetailsElement).open && load()}>
	<summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 select-none [&::-webkit-details-marker]:hidden">
		<span class="icon-[lucide--chevron-right] size-4 transition-transform group-open:rotate-90"></span>
		<span class="font-medium">{settings.projects.length ? `${settings.projects.length} project${settings.projects.length === 1 ? '' : 's'} shown` : 'No projects shown'}</span>
		{#if settings.projects.length}<span class="min-w-0 flex-1 truncate font-mono text-xs text-muted">{settings.projects.join(', ')}</span>{/if}
	</summary>
	<div class="border-t border-line">
		{#if error}
			<p class="px-3 py-2 text-sm text-bad">{error}</p>
		{:else if !list}
			<p class="px-3 py-2 text-sm text-muted">Loading projects of {settings.owners.length ? 'your monitored owners' : 'you and your orgs'}…</p>
		{:else if list.length === 0}
			<p class="px-3 py-2 text-sm text-muted">No open projects found for {settings.owners.length ? 'your monitored owners' : 'you or your orgs'}.</p>
		{:else}
			<ul class="max-h-[28rem] divide-y divide-line overflow-y-auto">
				{#each list as p (projectKey(p))}
					{@const key = projectKey(p)}
					<li class="px-3 py-1.5">
						<label class="flex items-center gap-2">
							<input type="checkbox" checked={isOn(key)} onchange={() => toggle(key)} />
							<span class="font-medium">{p.title}</span>
							<span class="font-mono text-xs text-muted">{p.owner} #{p.number}</span>
							<span class="ml-auto text-xs text-muted">{p.items} items</span>
						</label>
						{#if isOn(key)}
							<label class="mt-0.5 ml-6 flex w-fit items-center gap-1.5 text-sm text-muted" title="Issues opens on this project when GHBuddy starts">
								<input type="radio" name="default-project" checked={key === defaultKey} onchange={() => saveSetting('defaultProject', key)} />
								Open by default
							</label>
						{/if}
						{#if isOn(key)}
							<details class="group/opt mt-1 ml-6 text-sm" ontoggle={(e) => (e.currentTarget as HTMLDetailsElement).open && loadDetail(p)}>
								<summary class="cursor-pointer text-muted select-none">Options</summary>
								{#if typeof detail[key] === 'string'}
									<p class="py-1 text-muted">{detail[key]}</p>
								{:else if detail[key]}
									{@const d = detail[key] as ProjectData}
									{@const prefs = settings.projectPrefs[key] ?? {}}
									{@const r = resolve(d, prefs)}
									<div class="grid grid-cols-[9rem_1fr] items-center gap-x-3 gap-y-1.5 py-2">
										<span>Sprint field</span>
										<select class="rounded border border-line bg-bg px-1 py-0.5" value={r.sprint?.id ?? ''} onchange={(e) => set(key, { sprintFieldId: e.currentTarget.value || undefined })}>
											{#each iterationFields(d) as f (f.id)}<option value={f.id}>{f.name}</option>{:else}<option value="">No iteration field</option>{/each}
										</select>
										<span>Status field</span>
										<select class="rounded border border-line bg-bg px-1 py-0.5" value={r.status?.id ?? ''} onchange={(e) => set(key, { statusFieldId: e.currentTarget.value || undefined, roles: undefined })}>
											{#each selectFields(d) as f (f.id)}<option value={f.id}>{f.name}</option>{:else}<option value="">No single-select field</option>{/each}
										</select>
										{#if r.status}
											{#each [['backlog', 'Backlog status'], ['todo', 'Todo status (sprint start)'], ['done', 'Done status']] as [role, label] (role)}
												<span>{label}</span>
												<select
													class="rounded border border-line bg-bg px-1 py-0.5"
													value={r.roles[role as 'backlog'] ?? ''}
													onchange={(e) => set(key, { roles: { ...prefs.roles, [role]: e.currentTarget.value || (role === 'backlog' ? null : undefined) } })}
												>
													{#if role === 'backlog'}<option value="">None</option>{/if}
													{#each r.status.options as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
												</select>
											{/each}
										{/if}
										<span>Epic type</span>
										<select class="rounded border border-line bg-bg px-1 py-0.5" value={r.epicType} onchange={(e) => set(key, { epicType: e.currentTarget.value })}>
											{#each [...new Set([r.epicType, ...types(d)])] as t (t)}<option value={t}>{t}</option>{/each}
										</select>
										<span>Priority labels</span>
										<input class="rounded border border-line bg-bg px-1.5 py-0.5 font-mono" value={r.priorityPrefix} onchange={(e) => set(key, { priorityPrefix: e.currentTarget.value.trim() || undefined })} />
										<span>New issues in</span>
										<select class="rounded border border-line bg-bg px-1 py-0.5" value={prefs.defaultRepo ?? repos(d)[0] ?? ''} onchange={(e) => set(key, { defaultRepo: e.currentTarget.value })}>
											{#each repos(d) as repo (repo)}<option value={repo}>{repo}</option>{:else}<option value="">No issues yet</option>{/each}
										</select>
									</div>
								{/if}
							</details>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</details>
<p class="text-xs text-muted">
	Turning on GitHub's <i>Item closed</i> workflow in a project keeps its Status in step when pull requests close issues (in the project's Workflows settings on GitHub).
</p>
