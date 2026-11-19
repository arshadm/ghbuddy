<script lang="ts">
	import type { PrSummary } from '#lib/api.js';
	import { ago } from '#lib/time.js';
	import StatusIcon from './StatusIcon.svelte';

	let { title, prs, empty }: { title: string; prs: PrSummary[]; empty: string } = $props();

	function href(pr: PrSummary) {
		return `/pr?repo=${encodeURIComponent(pr.repository.nameWithOwner)}&number=${pr.number}`;
	}
</script>

<section class="mb-8">
	<h2 class="mb-2 flex items-center gap-2 text-sm font-semibold text-muted uppercase tracking-wide">
		{title}
		<span class="rounded-full bg-panel px-2 text-xs font-normal">{prs.length}</span>
	</h2>
	{#if prs.length === 0}
		<p class="rounded-md border border-dashed border-line p-4 text-muted">{empty}</p>
	{:else}
		<ul class="divide-y divide-line overflow-hidden rounded-md border border-line">
			{#each prs as pr (pr.url)}
				<li>
					<a href={href(pr)} class="flex items-center gap-3 px-3 py-2.5 hover:bg-panel">
						<StatusIcon state={pr.commits.nodes[0]?.commit.statusCheckRollup?.state} />
						<div class="min-w-0 flex-1">
							<div class="flex items-center gap-2">
								<span class="truncate font-medium">{pr.title}</span>
								{#if pr.isDraft}<span class="rounded border border-line px-1.5 text-xs text-muted">Draft</span>{/if}
							</div>
							<div class="mt-0.5 truncate text-xs text-muted">
								{pr.repository.nameWithOwner}#{pr.number} · {pr.author?.login ?? 'ghost'} · updated {ago(pr.updatedAt)}
							</div>
						</div>
						{#if pr.reviewDecision}
							<StatusIcon state={pr.reviewDecision} />
						{/if}
						<span class="w-24 shrink-0 text-right font-mono text-xs">
							<span class="text-ok">+{pr.additions}</span>
							<span class="text-bad">−{pr.deletions}</span>
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</section>
