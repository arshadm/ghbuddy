<!-- Rollover (spec §6.5): on a finished sprint with open issues, "3 unfinished ·
     Move to Sprint 2 ▾". Nothing moves until it is clicked. -->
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
	const target = $derived(rolloverTarget(ctx, today));
	const name = (k: SectionKey) => (k === 'backlog' ? 'Backlog' : (r.sprint?.iterations.find((i) => `sprint:${i.id}` === k)?.title ?? '?'));
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);

	function move(to: SectionKey) {
		const p = planRollover(ctx, iterationId, to);
		if (!isInvalid(p)) onplan(p);
	}
	function choose(e: MouseEvent) {
		const g = classifySprints(r.sprint?.iterations ?? [], today);
		const keys: SectionKey[] = [...(g.current ? [g.current] : []), ...g.upcoming].map((i) => `sprint:${i.id}` as SectionKey);
		const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menu = {
			x: b.left,
			y: b.bottom + 2,
			items: [{ heading: `Move ${left} unfinished to` }, ...[...keys, 'backlog' as SectionKey].map((k) => ({ label: name(k), icon: k === 'backlog' ? 'icon-[lucide--inbox]' : 'icon-[lucide--calendar-range]', run: () => move(k) }))],
		};
	}
</script>

{#if left}
	<span class="flex items-center gap-1.5 text-xs" data-rollover>
		<span class="text-warn">{left} unfinished</span>
		<span class="text-muted">·</span>
		<span class="flex overflow-hidden rounded-md border border-accent/50">
			<button class="px-2 py-0.5 font-medium text-accent hover:bg-accent/10" onclick={(e) => (e.stopPropagation(), move(target))} title="Move the open issues; Status is kept">Move to {name(target)}</button>
			<button class="border-l border-accent/50 px-1 text-accent hover:bg-accent/10" aria-label="Move to another sprint" onclick={(e) => (e.stopPropagation(), choose(e))}>
				<span class="icon-[lucide--chevron-down] size-3.5"></span>
			</button>
		</span>
	</span>
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}
