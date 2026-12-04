<!-- The issue's type as a coloured mark (◆ for epics), or ✓ when closed. -->
<script lang="ts">
	import { typeColor } from '#lib/project/look.js';
	import type { IssueType } from '#lib/project/types.js';

	let { type, closed = false, epicType = 'Epic' }: { type: IssueType | null; closed?: boolean; epicType?: string } = $props();
</script>

{#if closed}
	<span class="icon-[lucide--circle-check] size-3.5 shrink-0 text-[#ab7df8]" title="Closed{type ? ` · ${type.name}` : ''}"></span>
{:else if type?.name === epicType}
	<span class="size-2.5 shrink-0 rotate-45 rounded-[2px]" style="background: {typeColor(type)}" title={type.name}></span>
{:else if type}
	<span class="size-2.5 shrink-0 rounded-full" style="background: {typeColor(type)}" title={type.name}></span>
{:else}
	<span class="size-2.5 shrink-0 rounded-full border border-muted/60" title="No type"></span>
{/if}
