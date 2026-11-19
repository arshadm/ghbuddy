<!-- One file's diff, side by side or unified, with its review threads. New comments
     are saved straight into the viewer's pending review on GitHub. -->
<script lang="ts">
	import type { DiffSide, ReviewThread } from '#lib/api.js';
	import { splitRows, type DiffLine, type Hunk } from '#lib/diff.js';
	import type { ReviewSession } from '#lib/review.svelte.js';
	import { saveSetting, settings } from '#lib/settings.svelte.js';
	import Thread from './Thread.svelte';

	let { path, hunks, mode, review }: { path: string; hunks: Hunk[]; mode: 'split' | 'unified'; review: ReviewSession } = $props();

	/** Very large files render in steps, so the window stays responsive. */
	const STEP = 3000;
	let limit = $state(STEP);
	$effect(() => {
		void path;
		limit = STEP;
		draft = null;
	});

	const total = $derived(hunks.reduce((n, h) => n + h.lines.length, 0));

	/** Hunks with only their first `limit` lines, counted across the file. */
	const visible = $derived.by(() => {
		let left = limit;
		const out: Hunk[] = [];
		for (const h of hunks) {
			if (left <= 0) break;
			out.push(h.lines.length <= left ? h : { ...h, lines: h.lines.slice(0, left) });
			left -= h.lines.length;
		}
		return out;
	});

	type Side = DiffSide;
	let draft = $state<{ line: number; side: Side; body: string } | null>(null);

	/** This file's threads: on a diff line, or outdated (their line is gone). */
	const fileThreads = $derived(review.threads.filter((t) => t.path === path));
	const placed = $derived.by(() => {
		const m = new Map<string, ReviewThread[]>();
		for (const t of fileThreads) {
			if (t.line === null || t.isOutdated) continue;
			const k = `${t.diffSide}:${t.line}`;
			m.set(k, [...(m.get(k) ?? []), t]);
		}
		return m;
	});
	const outdated = $derived(fileThreads.filter((t) => t.line === null || t.isOutdated));

	function anchor(l: DiffLine, side?: Side): { line: number; side: Side } {
		if (side === 'LEFT' || (!side && l.kind === 'del')) return { line: l.old!, side: 'LEFT' };
		return { line: l.new!, side: 'RIGHT' };
	}

	function start(l: DiffLine, side?: Side) {
		draft = { ...anchor(l, side), body: '' };
	}

	async function save() {
		if (!draft || !draft.body.trim()) return;
		// The draft stays open if saving fails (the error shows below it).
		if (await review.comment(path, draft.line, draft.side, draft.body.trim())) draft = null;
	}

	/** Threads (and the open draft) on these lines. A context line in the unified
	 *  view carries both its old (LEFT) and new (RIGHT) number. */
	function at(lines: { l?: DiffLine; side?: Side }[]) {
		const keys: { line: number; side: Side }[] = [];
		for (const x of lines) {
			if (!x.l) continue;
			if (!x.side && x.l.kind === 'ctx') keys.push({ line: x.l.old!, side: 'LEFT' }, { line: x.l.new!, side: 'RIGHT' });
			else keys.push(anchor(x.l, x.side));
		}
		return {
			threads: keys.flatMap((k) => placed.get(`${k.side}:${k.line}`) ?? []),
			draft: !!draft && keys.some((k) => k.line === draft!.line && k.side === draft!.side),
		};
	}

	// Split view: the divider between the old and new sides drags to resize them.
	/** Line-number column width (px): fits five digits. */
	const NUM = 52;
	const MIN = 0.15;
	const MAX = 0.85;
	let width = $state(0);
	/** The ratio while dragging (saved on release), else the saved one. */
	let live = $state<number | null>(null);
	const ratio = $derived(live ?? settings.splitRatio);
	const code = $derived(Math.max(0, width - 2 * NUM));
	const leftCode = $derived(Math.round(code * ratio));
	const clamp = (r: number) => Math.min(MAX, Math.max(MIN, r));

	function resizeStart(e: PointerEvent) {
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		live = settings.splitRatio;
	}
	function resizeMove(e: PointerEvent) {
		if (live === null || code === 0) return;
		const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
		live = clamp((e.clientX - box.left - NUM) / code);
	}
	function resizeEnd() {
		if (live !== null) void saveSetting('splitRatio', live);
		live = null;
	}
	function resizeKey(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.1 : 0.02;
		if (e.key === 'ArrowLeft') void saveSetting('splitRatio', clamp(settings.splitRatio - step));
		else if (e.key === 'ArrowRight') void saveSetting('splitRatio', clamp(settings.splitRatio + step));
		else if (e.key === 'Home' || e.key === 'Enter') void saveSetting('splitRatio', 0.5);
		else return;
		e.preventDefault();
	}

	const bg = { add: 'bg-add-bg', del: 'bg-del-bg', ctx: '' };
	const sign = { add: '+', del: '-', ctx: ' ' };
</script>

{#snippet plus(l: DiffLine, side?: Side)}
	<button
		class="invisible absolute top-0.5 -left-2.5 flex size-4.5 items-center justify-center rounded bg-accent text-white group-hover/cell:visible"
		title="Comment on this line"
		aria-label="Comment on line {side === 'LEFT' || (!side && l.kind === 'del') ? l.old : l.new}"
		onclick={() => start(l, side)}
	>
		<span class="icon-[lucide--plus] size-3"></span>
	</button>
{/snippet}

{#snippet half(l: DiffLine | undefined, side: Side, first: boolean)}
	{#if l}
		<td class="select-none px-2 text-right align-top text-muted {bg[l.kind]}">{side === 'LEFT' ? l.old : l.new}</td>
		<td class="group/cell relative pr-3 align-top break-all whitespace-pre-wrap {first ? 'border-r border-line' : ''} {bg[l.kind]}">
			{@render plus(l, side)}<span class="select-none text-muted">{sign[l.kind]}</span>{l.text}
		</td>
	{:else}
		<td class="bg-panel"></td><td class="bg-panel {first ? 'border-r border-line' : ''}"></td>
	{/if}
{/snippet}

{#snippet notes(cols: number, found: ReturnType<typeof at>)}
	{#each found.threads as t (t.id)}
		<tr>
			<td colspan={cols} class="border-y border-line bg-panel px-4 py-2">
				<Thread thread={t} {review} />
			</td>
		</tr>
	{/each}
	{#if found.draft && draft}
		<tr>
			<td colspan={cols} class="border-y border-line bg-bg px-4 py-3 font-sans">
				<!-- svelte-ignore a11y_autofocus -->
				<textarea
					class="h-24 w-full rounded-md border border-line bg-bg p-2"
					placeholder="Comment on {draft.side === 'LEFT' ? 'old' : 'new'} line {draft.line} (saved to your draft review on GitHub; ⌘/Ctrl+Enter)"
					bind:value={draft.body}
					autofocus
					onkeydown={(e) => {
						if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save();
						if (e.key === 'Escape') draft = null;
					}}
				></textarea>
				{#if review.error}<p class="mt-1 text-sm text-bad">{review.error}</p>{/if}
				<div class="mt-2 flex items-center justify-end gap-2">
					<span class="mr-auto text-xs text-muted">Only you can see it until you submit your review.</span>
					<button class="rounded-md border border-line px-3 py-1" onclick={() => (draft = null)}>Cancel</button>
					<button class="rounded-md bg-accent px-3 py-1 text-white disabled:opacity-50" disabled={review.busy || !draft.body.trim()} onclick={save}>
						{review.busy ? 'Saving…' : 'Add review comment'}
					</button>
				</div>
			</td>
		</tr>
	{/if}
{/snippet}

{#if outdated.length}
	<details class="border-b border-line bg-panel px-4 py-2 font-sans text-sm">
		<summary class="cursor-pointer text-muted">{outdated.length} outdated thread{outdated.length === 1 ? '' : 's'} (their lines changed since)</summary>
		<div class="mt-2 space-y-2">
			{#each outdated as t (t.id)}<Thread thread={t} {review} />{/each}
		</div>
	</details>
{/if}

<div class="relative {live !== null ? 'cursor-col-resize select-none' : ''}" bind:clientWidth={width}>
{#if mode === 'split' && width > 0}
	<!-- A focusable separator is a splitter (ARIA): interactive. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		role="separator"
		aria-orientation="vertical"
		aria-label="Resize new and old sides"
		aria-valuemin={MIN * 100}
		aria-valuemax={MAX * 100}
		aria-valuenow={Math.round(ratio * 100)}
		tabindex="0"
		title="Drag to resize · double-click for 50/50"
		class="group/split absolute inset-y-0 z-20 flex w-3 -translate-x-1/2 cursor-col-resize justify-center focus-visible:outline-none"
		style="left: {NUM + leftCode}px"
		onpointerdown={resizeStart}
		onpointermove={resizeMove}
		onpointerup={resizeEnd}
		onpointercancel={resizeEnd}
		ondblclick={() => saveSetting('splitRatio', 0.5)}
		onkeydown={resizeKey}
	>
		<div class="h-full w-0.5 {live !== null ? 'bg-accent' : 'bg-transparent group-hover/split:bg-accent/60 group-focus-visible/split:bg-accent'}"></div>
	</div>
{/if}
<table class="w-full table-fixed border-collapse font-mono text-xs leading-5">
	{#if mode === 'split'}
		<colgroup>
			<col style="width: {NUM}px" />
			<col style={width > 0 ? `width: ${leftCode}px` : ''} />
			<col style="width: {NUM}px" />
			<col />
		</colgroup>
	{:else}
		<colgroup><col style="width: {NUM}px" /><col style="width: {NUM}px" /><col /></colgroup>
	{/if}
	{#if mode === 'split'}
		<thead>
			<tr class="border-b border-line bg-panel font-sans text-[11px] font-medium text-muted">
				<th colspan="2" class="border-r border-line px-3 py-1 text-left">New</th>
				<th colspan="2" class="px-3 py-1 text-left">Old</th>
			</tr>
		</thead>
	{/if}
	<tbody>
		{#each visible as hunk, hi (hi)}
			<tr class="bg-hunk-bg text-muted">
				<td colspan={mode === 'split' ? 4 : 3} class="truncate px-3 py-1">{hunk.header}</td>
			</tr>
			{#if mode === 'split'}
				{#each splitRows(hunk.lines) as row, ri (ri)}
					<!-- New file on the left, old on the right. (LEFT/RIGHT are GitHub's
					     diff sides, old/new: not where they are drawn.) -->
					<tr>
						{@render half(row.right, 'RIGHT', true)}
						{@render half(row.left, 'LEFT', false)}
					</tr>
					{@render notes(4, at([{ l: row.right, side: 'RIGHT' }, { l: row.left, side: 'LEFT' }]))}
				{/each}
			{:else}
				{#each hunk.lines as line, li (li)}
					<tr class={bg[line.kind]}>
						<td class="select-none px-2 text-right align-top text-muted">{line.old ?? ''}</td>
						<td class="select-none px-2 text-right align-top text-muted">{line.new ?? ''}</td>
						<td class="group/cell relative pr-3 align-top break-all whitespace-pre-wrap">
							{@render plus(line)}<span class="select-none text-muted">{sign[line.kind]}</span>{line.text}
						</td>
					</tr>
					{@render notes(3, at([{ l: line }]))}
				{/each}
			{/if}
		{/each}
	</tbody>
</table>
</div>
{#if total > limit}
	<div class="border-t border-line p-3 text-center">
		<button class="rounded-md border border-line px-3 py-1" onclick={() => (limit += STEP * 3)}>Show more ({(total - limit).toLocaleString()} lines left)</button>
		<button class="ml-2 rounded-md border border-line px-3 py-1" onclick={() => (limit = total)}>Show all</button>
	</div>
{/if}
