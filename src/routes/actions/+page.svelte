<!-- GitHub Actions: runs for a repo (and branch), their jobs and logs; re-run or cancel. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { errorText, gh, parseRepo, type Job, type WorkflowRun } from '#lib/api.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import StatusIcon from '#lib/components/StatusIcon.svelte';
	import { refresh } from '#lib/refresh.svelte.js';
	import { monitored, rememberRepo, settings } from '#lib/settings.svelte.js';
	import { ago, duration } from '#lib/time.js';

	const nameWithOwner = $derived(page.url.searchParams.get('repo') ?? '');
	const branch = $derived(page.url.searchParams.get('branch') ?? '');
	const repo = $derived(parseRepo(nameWithOwner));

	let pushed = $state<string[]>([]);
	let runs = $state<WorkflowRun[]>([]);
	let selected = $state<WorkflowRun | null>(null);
	let jobs = $state<Job[]>([]);
	let log = $state<{ job: Job; text: string } | null>(null);
	let loading = $state(false);
	let updated = $state<Date | null>(null);
	let error = $state('');
	let repoInput = $state('');
	let branchInput = $state('');

	$effect(() => {
		repoInput = nameWithOwner;
		branchInput = branch;
	});

	const choices = $derived([...new Set([...settings.recentRepos, ...pushed])].filter(monitored));

	async function loadRuns() {
		if (loading) return;
		loading = true;
		try {
			runs = await gh.runs(repo, branch);
			error = '';
			updated = new Date();
			rememberRepo(nameWithOwner);
			if (selected) {
				selected = runs.find((r) => r.id === selected!.id) ?? null;
				if (selected) jobs = await gh.runJobs(repo, selected.id);
			}
		} catch (e) {
			error = errorText(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void refresh.tick;
		selected = null;
		jobs = [];
		log = null;
		// untrack: loadRuns() reads `loading` and `selected`, which would re-run this effect.
		if (nameWithOwner.includes('/')) untrack(loadRuns);
		else gh.recentRepos().then((r) => (pushed = r.map((x) => x.nameWithOwner))).catch(() => {});
	});

	async function select(run: WorkflowRun) {
		selected = run;
		log = null;
		jobs = [];
		try {
			jobs = await gh.runJobs(repo, run.id);
		} catch (e) {
			error = errorText(e);
		}
	}

	async function showLog(job: Job) {
		log = { job, text: 'Loading…' };
		try {
			log = { job, text: await gh.jobLog(repo, job.id) };
		} catch (e) {
			log = { job, text: errorText(e) };
		}
	}

	async function act(action: 'rerun' | 'rerun-failed' | 'cancel') {
		if (!selected) return;
		try {
			await gh.runAction(repo, selected.id, action);
			setTimeout(loadRuns, 1500);
		} catch (e) {
			error = errorText(e);
		}
	}

	function open(e: SubmitEvent) {
		e.preventDefault();
		const params = new URLSearchParams({ repo: repoInput.trim() });
		if (branchInput.trim()) params.set('branch', branchInput.trim());
		void goto(`/actions?${params}`);
	}

	const runState = (r: { status: string; conclusion: string | null }) => (r.status === 'completed' ? r.conclusion : r.status);
</script>

<PageHeader title={nameWithOwner ? `Actions · ${nameWithOwner}` : 'Actions'} {loading} {updated}>
	<form class="flex gap-2" onsubmit={open}>
		<input class="w-56 rounded-md border border-line bg-bg px-2 py-1" placeholder="owner/repo" list="repo-choices" bind:value={repoInput} />
		<datalist id="repo-choices">
			{#each choices as c (c)}<option value={c}></option>{/each}
		</datalist>
		<input class="w-36 rounded-md border border-line bg-bg px-2 py-1" placeholder="branch (all)" bind:value={branchInput} />
		<button class="rounded-md bg-accent px-3 py-1 text-white">Show</button>
	</form>
</PageHeader>

{#if error}<p class="m-6 rounded-md border border-bad/40 bg-del-bg p-3 text-bad">{error}</p>{/if}

{#if !nameWithOwner}
	<div class="mx-auto max-w-xl px-6 py-8">
		<h2 class="mb-2 font-semibold">Pick a repository</h2>
		<ul class="divide-y divide-line rounded-md border border-line">
			{#each choices as c (c)}
				<li><a class="block px-3 py-2 hover:bg-panel" href={`/actions?repo=${encodeURIComponent(c)}`}>{c}</a></li>
			{:else}
				<li class="px-3 py-2 text-muted">Loading your repositories…</li>
			{/each}
		</ul>
	</div>
{:else}
	<div class="grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)]" style="height: calc(100% - 57px)">
		<ul class="overflow-y-auto border-r border-line">
			{#each runs as run (run.id)}
				<li>
					<button class="flex w-full items-start gap-2 border-b border-line px-4 py-2.5 text-left hover:bg-panel {selected?.id === run.id ? 'bg-panel' : ''}" onclick={() => select(run)}>
						<StatusIcon state={runState(run)} size="size-4 mt-0.5" />
						<span class="min-w-0 flex-1">
							<span class="block truncate font-medium">{run.display_title}</span>
							<span class="block truncate text-xs text-muted">{run.name} #{run.run_number} · {run.head_branch} · {run.event} · {ago(run.created_at)}</span>
						</span>
					</button>
				</li>
			{:else}
				<li class="p-4 text-muted">{loading ? 'Loading…' : 'No runs.'}</li>
			{/each}
		</ul>

		<section class="min-w-0 overflow-y-auto p-5">
			{#if selected}
				<div class="mb-4 flex items-center gap-2">
					<StatusIcon state={runState(selected)} size="size-5" />
					<h2 class="min-w-0 flex-1 truncate text-base font-semibold">{selected.name} #{selected.run_number}</h2>
					{#if selected.status === 'completed'}
						{#if selected.conclusion !== 'success'}
							<button class="rounded-md border border-line px-2 py-1 text-sm" onclick={() => act('rerun-failed')}>Re-run failed</button>
						{/if}
						<button class="rounded-md border border-line px-2 py-1 text-sm" onclick={() => act('rerun')}>Re-run all</button>
					{:else}
						<button class="rounded-md border border-line px-2 py-1 text-sm text-bad" onclick={() => act('cancel')}>Cancel</button>
					{/if}
					<a href={selected.html_url} class="rounded-md border border-line px-2 py-1 text-sm">Open on GitHub</a>
				</div>
				<ul class="mb-4 divide-y divide-line rounded-md border border-line">
					{#each jobs as job (job.id)}
						<li>
							<button class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel" onclick={() => showLog(job)}>
								<StatusIcon state={runState(job)} />
								<span class="flex-1 truncate">{job.name}</span>
								<span class="text-xs text-muted">{duration(job.started_at, job.completed_at)}</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if log}
					<h3 class="mb-2 font-semibold">{log.job.name}</h3>
					<pre class="max-h-[60vh] overflow-auto rounded-md bg-panel p-3 font-mono text-xs leading-5 whitespace-pre-wrap">{log.text}</pre>
				{/if}
			{:else}
				<p class="text-muted">Select a run to see its jobs.</p>
			{/if}
		</section>
	</div>
{/if}
