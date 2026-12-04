<!-- The small facts shown on a row or card: labels, priority, sub-issue progress,
     linked PRs and assignees. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { labelStyle, priorityClass, prIcon } from '#lib/project/look.js';
	import { priorityOf } from '#lib/project/roles.js';
	import type { Issue } from '#lib/project/types.js';

	let { issue, prefix, maxLabels = 3, show = ['labels', 'priority', 'progress', 'prs', 'assignees'] }: {
		issue: Issue;
		prefix: string;
		maxLabels?: number;
		show?: ('labels' | 'priority' | 'progress' | 'prs' | 'assignees')[];
	} = $props();

	const priority = $derived(priorityOf(issue, prefix));
	const labels = $derived(issue.labels.filter((l) => !l.name.toLowerCase().startsWith(prefix.toLowerCase())));
</script>

{#if show.includes('labels')}
	{#each labels.slice(0, maxLabels) as l (l.id)}
		<span class="max-w-32 shrink-0 truncate rounded-full border px-1.5 text-[11px] leading-4" style={labelStyle(l.color)} title={l.name}>{l.name}</span>
	{/each}
	{#if labels.length > maxLabels}
		<span class="shrink-0 text-[11px] text-muted" title={labels.slice(maxLabels).map((l) => l.name).join(', ')}>+{labels.length - maxLabels}</span>
	{/if}
{/if}
{#if show.includes('priority') && priority}
	<span class="shrink-0 rounded border px-1 text-[11px] leading-4 {priorityClass(priority)}" title="Priority">{priority}</span>
{/if}
{#if show.includes('progress') && issue.subTotal > 0}
	<span class="flex shrink-0 items-center gap-1 text-[11px] text-muted" title="{issue.subCompleted} of {issue.subTotal} sub-issues done">
		{issue.subCompleted}/{issue.subTotal}
		<span class="h-1 w-8 overflow-hidden rounded-full bg-line"><span class="block h-full bg-ok" style="width: {(issue.subCompleted / issue.subTotal) * 100}%"></span></span>
	</span>
{/if}
{#if show.includes('prs')}
	{#each issue.pullRequests as pr (pr.url)}
		{@const look = prIcon(pr)}
		<button
			class="flex shrink-0 items-center {look.cls} hover:opacity-80"
			title="{pr.repo}#{pr.number} ({look.label}): open in GHBuddy"
			aria-label="Pull request {pr.number}"
			onclick={(e) => {
				e.stopPropagation();
				void goto(`/pr?repo=${encodeURIComponent(pr.repo)}&number=${pr.number}`);
			}}
		>
			<span class="{look.icon} size-3.5"></span>
		</button>
	{/each}
{/if}
{#if show.includes('assignees') && issue.assignees.length}
	<span class="flex shrink-0 -space-x-1.5" title={issue.assignees.map((a) => a.login).join(', ')}>
		{#each issue.assignees.slice(0, 3) as a (a.login)}
			<img src="{a.avatarUrl}{a.avatarUrl.includes('?') ? '&' : '?'}s=40" alt={a.login} class="size-4.5 rounded-full border border-bg" />
		{/each}
	</span>
{/if}
