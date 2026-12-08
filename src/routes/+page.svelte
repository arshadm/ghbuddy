<!-- Inbox: reviews in progress (the user's own list), review requests, PRs already
     reviewed, and the viewer's own PRs. Rows drag between "in progress" and their
     section, and reorder within one; the order is saved. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { errorText, gh, type Inbox, type PrSummary } from '#lib/api.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import PrList from '#lib/components/PrList.svelte';
	import { canDrop, drop, layout, pruneInProgress, type Section } from '#lib/inbox.js';
	import { refresh } from '#lib/refresh.svelte.js';
	import { monitored, saveSetting, settings } from '#lib/settings.svelte.js';

	let inbox = $state<Inbox | null>(null);
	let loading = $state(false);
	let updated = $state<Date | null>(null);
	let error = $state('');

	async function load() {
		if (loading) return;
		loading = true;
		try {
			inbox = await gh.inbox($state.snapshot(settings.owners));
			error = '';
			updated = new Date();
			// Forget in-progress PRs that were merged or closed.
			const kept = pruneInProgress(settings.inProgress, layout(inbox, settings.inProgress, settings.prOrder), monitored);
			if (kept.length !== settings.inProgress.length) void saveSetting('inProgress', kept);
		} catch (e) {
			error = errorText(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void refresh.tick;
		void settings.owners;
		// untrack: load() reads `loading`, which would re-run this effect after every load.
		untrack(load);
	});

	const l = $derived(inbox ? layout(inbox, settings.inProgress, settings.prOrder) : null);

	function move(url: string, from: Section, to: Section, gap: number) {
		if (!l) return;
		const next = drop(l, { inProgress: settings.inProgress, order: settings.prOrder }, url, from, to, gap);
		if (!next) return;
		if (next.inProgress !== settings.inProgress) void saveSetting('inProgress', next.inProgress);
		if (next.order !== settings.prOrder) void saveSetting('prOrder', next.order);
	}

	const start = { icon: 'icon-[lucide--play]', label: 'Start reviewing (move to Review in progress)', run: (pr: PrSummary) => move(pr.url, l!.home.get(pr.url)!, 'progress', l!.sections.progress.length) };
	const finish = { icon: 'icon-[lucide--check]', label: 'Done (move back)', run: (pr: PrSummary) => move(pr.url, 'progress', l!.home.get(pr.url)!, 0) };

	function resetOrder(s: Section) {
		const { [s]: _, ...rest } = settings.prOrder;
		void saveSetting('prOrder', rest);
	}
</script>

<PageHeader title="Inbox" {loading} {updated}>
	{#if settings.owners.length}
		<a href="/settings" class="truncate text-sm text-muted hover:text-fg" title="Monitored owners (change in Settings)">{settings.owners.join(', ')}</a>
	{/if}
</PageHeader>

<div class="mx-auto max-w-5xl px-6 py-6">
	{#if error}<p class="mb-4 rounded-md border border-bad/40 bg-del-bg p-3 text-bad">{error}</p>{/if}
	{#if l}
		{@const accepts = (to: Section) => (url: string, from: Section) => canDrop(l, url, from, to)}
		{@const onmove = (to: Section) => (url: string, from: Section, gap: number) => move(url, from, to, gap)}
		<PrList
			section="progress"
			title="Review in progress"
			accent
			prs={l.sections.progress}
			grouped={l.grouped.progress}
			parents={l.parents}
			empty="Drag a PR here (or use its ▶ button) to keep it at hand while you review it."
			accepts={accepts('progress')}
			onmove={onmove('progress')}
			action={finish}
		/>
		{#each [['review', 'Review requested', 'Nothing waiting on your review.'], ['reviewed', 'Reviewed, still open', "No open PRs you've reviewed."], ['mine', 'Your pull requests', 'You have no open pull requests.']] as const as [s, title, empty] (s)}
			<PrList section={s} {title} prs={l.sections[s]} grouped={l.grouped[s]} parents={l.parents} {empty} accepts={accepts(s)} onmove={onmove(s)} action={start}>
				{#snippet header()}
					{#if settings.prOrder[s]?.length}
						<button class="text-muted hover:text-fg" title="Back to GitHub's order (most recently updated first)" onclick={() => resetOrder(s)}>Reset order</button>
					{/if}
				{/snippet}
			</PrList>
		{/each}
	{:else if loading}
		<p class="text-muted">Loading…</p>
	{/if}
</div>
