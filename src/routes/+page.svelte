<!-- Inbox: review requests, PRs already reviewed, and the viewer's own PRs. -->
<script lang="ts">
	import { errorText, gh, type Inbox } from '#lib/api.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import PrList from '#lib/components/PrList.svelte';
	import { refresh } from '#lib/refresh.svelte.js';

	let inbox = $state<Inbox | null>(null);
	let loading = $state(false);
	let error = $state('');

	async function load() {
		loading = true;
		try {
			inbox = await gh.inbox();
			error = '';
		} catch (e) {
			error = errorText(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void refresh.tick;
		void load();
	});
</script>

<PageHeader title="Inbox" {loading} />

<div class="mx-auto max-w-5xl px-6 py-6">
	{#if error}<p class="mb-4 rounded-md border border-bad/40 bg-del-bg p-3 text-bad">{error}</p>{/if}
	{#if inbox}
		<PrList title="Review requested" prs={inbox.review.nodes} empty="Nothing waiting on your review." />
		<PrList title="Reviewed, still open" prs={inbox.reviewed.nodes} empty="No open PRs you've reviewed." />
		<PrList title="Your pull requests" prs={inbox.mine.nodes} empty="You have no open pull requests." />
	{:else if loading}
		<p class="text-muted">Loading…</p>
	{/if}
</div>
