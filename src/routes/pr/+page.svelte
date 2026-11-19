<!-- One pull request: conversation, files changed (with line comments), checks, review, Claude. -->
<script lang="ts">
	import { page } from '$app/state';
	import { errorText, gh, parseRepo, type PrDetail, type ReviewComment } from '#lib/api.js';
	import { parseDiff, type DiffFile } from '#lib/diff.js';
	import { markdown } from '#lib/markdown.js';
	import { refresh } from '#lib/refresh.svelte.js';
	import { ago } from '#lib/time.js';
	import ClaudePanel from '#lib/components/ClaudePanel.svelte';
	import DiffView from '#lib/components/DiffView.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import ReviewBox from '#lib/components/ReviewBox.svelte';
	import StatusIcon from '#lib/components/StatusIcon.svelte';

	const nameWithOwner = $derived(page.url.searchParams.get('repo') ?? '');
	const repo = $derived(parseRepo(nameWithOwner));
	const number = $derived(Number(page.url.searchParams.get('number')));

	let pr = $state<PrDetail | null>(null);
	let diff = $state('');
	let files = $state<DiffFile[]>([]);
	let loading = $state(false);
	let error = $state('');
	let tab = $state<'conversation' | 'files'>('conversation');
	let comments = $state<ReviewComment[]>([]);
	let reviewBody = $state('');
	let notice = $state('');

	async function load() {
		loading = true;
		try {
			const [d, text] = await Promise.all([gh.prDetail(repo, number), gh.prDiff(repo, number)]);
			pr = d;
			diff = text;
			files = parseDiff(text);
			error = '';
		} catch (e) {
			error = errorText(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void refresh.tick;
		if (nameWithOwner && number) void load();
	});

	const checks = $derived(pr?.commits.nodes[0]?.commit.statusCheckRollup);
	const timeline = $derived(
		pr
			? [
					...pr.reviews.nodes.map((r) => ({ kind: 'review' as const, author: r.author, body: r.body, at: r.submittedAt, state: r.state })),
					...pr.comments.nodes.map((c) => ({ kind: 'comment' as const, author: c.author, body: c.body, at: c.createdAt, state: '' })),
				].sort((a, b) => a.at.localeCompare(b.at))
			: [],
	);

	function submitted() {
		notice = 'Review submitted.';
		setTimeout(() => (notice = ''), 4000);
		void load();
	}
</script>

<PageHeader title={pr ? `${pr.title}` : `${nameWithOwner}#${number}`} {loading}>
	{#if pr}
		<a href={`/actions?repo=${encodeURIComponent(nameWithOwner)}&branch=${encodeURIComponent(pr.headRefName)}`} class="rounded-md border border-line px-2 py-1 text-sm">Runs</a>
		<a href={pr.url} class="rounded-md border border-line px-2 py-1 text-sm">Open on GitHub</a>
	{/if}
</PageHeader>

{#if error}<p class="m-6 rounded-md border border-bad/40 bg-del-bg p-3 text-bad">{error}</p>{/if}

{#if pr}
	<div class="px-6 pt-3 text-sm text-muted">
		<span class="font-mono">{nameWithOwner}#{pr.number}</span> ·
		<span class="font-medium text-fg">{pr.author?.login}</span> wants to merge
		<code class="rounded bg-panel px-1">{pr.headRefName}</code> into <code class="rounded bg-panel px-1">{pr.baseRefName}</code>
		· {pr.state.toLowerCase()}{pr.isDraft ? ' (draft)' : ''}
		{#if pr.mergeable === 'CONFLICTING'}<span class="text-bad"> · has conflicts</span>{/if}
	</div>

	<div class="flex gap-1 border-b border-line px-6 pt-3">
		<button class="-mb-px border-b-2 px-3 py-2 {tab === 'conversation' ? 'border-accent font-medium' : 'border-transparent text-muted'}" onclick={() => (tab = 'conversation')}>
			Conversation
		</button>
		<button class="-mb-px border-b-2 px-3 py-2 {tab === 'files' ? 'border-accent font-medium' : 'border-transparent text-muted'}" onclick={() => (tab = 'files')}>
			Files changed <span class="rounded-full bg-panel px-1.5 text-xs">{pr.changedFiles}</span>
			<span class="ml-1 font-mono text-xs"><span class="text-ok">+{pr.additions}</span> <span class="text-bad">−{pr.deletions}</span></span>
		</button>
	</div>

	<div class="grid grid-cols-[minmax(0,1fr)_22rem] gap-6 px-6 py-5">
		<div class="min-w-0">
			{#if tab === 'conversation'}
				<article class="mb-6 rounded-md border border-line">
					<div class="border-b border-line bg-panel px-3 py-2 text-sm">
						<span class="font-medium">{pr.author?.login}</span> <span class="text-muted">opened {ago(pr.createdAt)}</span>
					</div>
					<div class="prose-gh p-4">
						{#if pr.body}{@html markdown(pr.body)}{:else}<p class="text-muted">No description.</p>{/if}
					</div>
				</article>
				{#each timeline as item, i (i)}
					<article class="mb-4 rounded-md border border-line">
						<div class="flex items-center gap-2 border-b border-line bg-panel px-3 py-2 text-sm">
							{#if item.kind === 'review'}<StatusIcon state={item.state} />{/if}
							<span class="font-medium">{item.author?.login ?? 'ghost'}</span>
							<span class="text-muted">
								{item.kind === 'review' ? item.state.toLowerCase().replace('_', ' ') : 'commented'} · {ago(item.at)}
							</span>
						</div>
						{#if item.body}<div class="prose-gh p-4">{@html markdown(item.body)}</div>{/if}
					</article>
				{/each}
			{:else}
				<DiffView {files} bind:comments />
			{/if}
		</div>

		<aside class="space-y-4">
			{#if notice}<p class="rounded-md border border-ok/40 bg-add-bg p-2 text-sm text-ok">{notice}</p>{/if}
			<div class="rounded-md border border-line p-3">
				<h3 class="mb-2 flex items-center gap-2 font-semibold"><StatusIcon state={checks?.state} />Checks</h3>
				{#if checks?.contexts.nodes.length}
					<ul class="space-y-1 text-sm">
						{#each checks.contexts.nodes as c, i (i)}
							{@const name = c.__typename === 'CheckRun' ? c.name : c.context}
							{@const state = c.__typename === 'CheckRun' ? (c.conclusion ?? c.status) : c.state}
							{@const url = c.__typename === 'CheckRun' ? c.detailsUrl : c.targetUrl}
							<li class="flex items-center gap-2">
								<StatusIcon {state} />
								{#if url}<a href={url} class="truncate hover:underline">{name}</a>{:else}<span class="truncate">{name}</span>{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-muted">No checks on the latest commit.</p>
				{/if}
			</div>
			{#if pr.state === 'OPEN'}
				<ReviewBox {repo} {number} commitId={pr.headRefOid} bind:comments bind:body={reviewBody} onsubmitted={submitted} />
			{/if}
			<ClaudePanel {pr} {diff} onuse={(t) => (reviewBody = reviewBody ? `${reviewBody}\n\n${t}` : t)} />
		</aside>
	</div>
{/if}
