<!-- Close sprint (spec §6.5): on the current sprint, or a finished one with open
     issues, "3 open · Close sprint → Sprint 2 ▾" moves its open issues on (Status
     kept; to the backlog by its rule). Nothing changes on GitHub's sprint dates:
     a sprint still starts and ends by date. -->
<script lang="ts">
	import ContextMenu, { type MenuItem } from '#lib/components/ContextMenu.svelte';
	import { isInvalid, planRollover, rolloverTarget, unfinished, type Plan } from '#lib/project/plan.js';
	import type { Resolved } from '#lib/project/roles.js';
	import { classifySprints } from '#lib/project/sprints.js';
	import type { SectionKey } from '#lib/project/tree.js';
	import type { ProjectData } from '#lib/project/types.js';

	let { data, r, today, iterationId, onplan }: { data: ProjectData; r: Resolved; today: string; iterationId: string; onplan: (plan: Plan) => void } = $props();

	const ctx = $derived({ data, r });
	const left = $derived(unfinished(ctx, iterationId).length);
	const groups = $derived(classifySprints(r.sprint?.iterations ?? [], today));
	const current = $derived(groups.current?.id === iterationId);
	const target = $derived(rolloverTarget(ctx, today, iterationId));
	const name = (k: SectionKey) => (k === 'backlog' ? 'Backlog' : (r.sprint?.iterations.find((i) => `sprint:${i.id}` === k)?.title ?? '?'));
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);

	function move(to: SectionKey) {
		const p = planRollover(ctx, iterationId, to);
		if (isInvalid(p)) return;
		const from = r.sprint?.iterations.find((i) => i.id === iterationId)?.title ?? 'the sprint';
		onplan({ ...p, summary: `Closed ${from}: moved ${left} open issue${left === 1 ? '' : 's'} to ${name(to)}` });
	}
	function choose(e: MouseEvent) {
		const keys: SectionKey[] = [...(groups.current ? [groups.current] : []), ...groups.upcoming].filter((i) => i.id !== iterationId).map((i) => `sprint:${i.id}` as SectionKey);
		const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menu = {
			x: b.left,
			y: b.bottom + 2,
			items: [{ heading: `Close: move ${left} open to` }, ...[...keys, 'backlog' as SectionKey].map((k) => ({ label: name(k), icon: k === 'backlog' ? 'icon-[lucide--inbox]' : 'icon-[lucide--calendar-range]', run: () => move(k) }))],
		};
	}
</script>

{#if left}
	<span class="flex items-center gap-1.5 text-xs" data-rollover>
		<span class={current ? 'text-muted' : 'text-warn'}>{left} {current ? 'open' : 'unfinished'}</span>
		<span class="text-muted">·</span>
		<span class="flex overflow-hidden rounded-md border border-accent/50">
			<button
				class="px-2 py-0.5 font-medium text-accent hover:bg-accent/10"
				onclick={(e) => (e.stopPropagation(), move(target))}
				title="Move the {left} open issue{left === 1 ? '' : 's'} to {name(target)} (Status kept); closed ones stay as the sprint's record. Sprint dates on GitHub don't change."
				>Close sprint → {name(target)}</button
			>
			<button class="border-l border-accent/50 px-1 text-accent hover:bg-accent/10" aria-label="Close and move to another sprint" onclick={(e) => (e.stopPropagation(), choose(e))}>
				<span class="icon-[lucide--chevron-down] size-3.5"></span>
			</button>
		</span>
	</span>
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}
