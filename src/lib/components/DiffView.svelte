<!-- One file's diff, side by side (new left, old right) or unified, with its review
     threads. Built for large files: rows are grouped in blocks that mount only as
     they come near the viewport (and the browser skips laying out off-screen
     ones), there is one shared "+" comment button, and the new-comment box keeps
     its text to itself. New comments go straight into the viewer's pending review.
     ⌘F finds text in the file's diff (the query is kept from file to file). -->
<script lang="ts" module>
	/** The find bar, kept across files (this component is recreated per file). */
	const find = $state({ open: false, query: '', caseSensitive: false, focus: 0 });
	/** Open the find bar and focus it (the file header's search button, ⌘F). */
	export function showFind() {
		find.open = true;
		find.focus++;
	}
</script>

<script lang="ts">
	import type { DiffSide, ReviewThread } from '#lib/api.js';
	import { chunk, findInRows, findPieces, rowAnchors, viewRows, type DiffLine, type FindCell, type Hunk, type ViewRow } from '#lib/diff.js';
	import type { ReviewSession } from '#lib/review.svelte.js';
	import { saveSetting, settings } from '#lib/settings.svelte.js';
	import { onMount, tick, untrack } from 'svelte';
	import DraftComment from './DraftComment.svelte';
	import Thread from './Thread.svelte';

	let { path, hunks, mode, review }: { path: string; hunks: Hunk[]; mode: 'split' | 'unified'; review: ReviewSession } = $props();

	type Side = DiffSide;

	/** Rows per block: small enough that mounting or re-laying out one is cheap (40 and 80 measured alike). */
	const BLOCK = 40;
	/** One line's height (text-xs, leading-5), for blocks not mounted yet. */
	const ROW_PX = 20;

	const rows = $derived(viewRows(hunks, mode));
	const blocks = $derived(chunk(rows, BLOCK));

	// Blocks mount when within ~2 screens of the viewport, and stay mounted (the
	// first two right away). The component is recreated per file, so indexes hold.
	let mounted = $state<Record<number, boolean>>({});
	let root = $state<HTMLElement | null>(null);
	let observer: IntersectionObserver | null = null;

	/** The nearest scrolling ancestor: the observer's root, so its margin works there. */
	function scrollParent(el: HTMLElement): HTMLElement | null {
		for (let p = el.parentElement; p; p = p.parentElement) {
			const oy = getComputedStyle(p).overflowY;
			if (oy === 'auto' || oy === 'scroll') return p;
		}
		return null;
	}

	/** Watch a placeholder; the observer is made on first use (placeholders can mount before onMount). */
	function watch(el: HTMLElement) {
		observer ??= new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					mounted[Number((e.target as HTMLElement).dataset.block)] = true;
					observer?.unobserve(e.target);
				}
			},
			{ root: scrollParent(el), rootMargin: '2000px 0px' },
		);
		observer.observe(el);
		return { destroy: () => observer?.unobserve(el) };
	}
	onMount(() => () => observer?.disconnect());

	// ---- Find (⌘F): matches over all rows, so unmounted blocks count too.
	let findInput = $state<HTMLInputElement | null>(null);
	let current = $state(0);
	const query = $derived(find.open ? find.query : '');
	const matches = $derived(findInRows(rows, query, find.caseSensitive));
	/** The first match's index in each cell ("row:cell"), to number a cell's hits. */
	const firstHit = $derived.by(() => {
		const m = new Map<string, number>();
		matches.forEach((x, i) => {
			const k = `${x.row}:${x.cell}`;
			if (!m.has(k)) m.set(k, i);
		});
		return m;
	});
	// Focus the input whenever it's asked for (⌘F again selects the query).
	$effect(() => {
		if (!find.focus || !findInput) return;
		findInput.focus();
		findInput.select();
	});
	function closeFind() {
		find.open = false;
		root?.closest<HTMLElement>('[tabindex]')?.focus();
	}
	/** Show match `i`: mount its block, then scroll it to the middle. */
	async function goTo(i: number) {
		if (!matches.length) return;
		current = ((i % matches.length) + matches.length) % matches.length;
		mounted[Math.floor(matches[current].row / BLOCK)] = true;
		await tick();
		// Blocks mounting or laying out on the way can shift it: re-aim until it's in view.
		const want = current;
		const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		for (let k = 0; k < 5 && want === current; k++) {
			const el = root?.querySelector(`[data-hit="${want}"]`);
			const box = root && scrollParent(root)?.getBoundingClientRect();
			if (!el || !box) break;
			const r = el.getBoundingClientRect();
			if (k > 0 && r.top >= box.top + 40 && r.bottom <= box.bottom) break;
			el.scrollIntoView({ block: 'center' });
			await frame();
		}
	}
	// A new query goes to its first match.
	$effect(() => {
		if (matches.length) untrack(() => void goTo(0));
		else current = 0;
	});
	function findKey(e: KeyboardEvent) {
		e.stopPropagation();
		if (e.key === 'Enter') {
			e.preventDefault();
			void goTo(current + (e.shiftKey ? -1 : 1));
		} else if (e.key === 'Escape') {
			e.preventDefault();
			closeFind();
		}
	}
	function onwindowkey(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
			e.preventDefault();
			showFind();
		} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g' && find.open) {
			e.preventDefault();
			void goTo(current + (e.shiftKey ? -1 : 1));
		}
	}

	// Threads by anchor ("SIDE:line"), and outdated ones (their line is gone).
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

	/** The line a new comment is being written on ("SIDE:line"). */
	let draft = $state<string | null>(null);

	function notesFor(r: ViewRow) {
		const keys = rowAnchors(r);
		return { threads: keys.flatMap((k) => placed.get(k) ?? []), draft: draft !== null && keys.includes(draft) ? draft : null };
	}

	async function saveDraft(body: string) {
		if (!draft) return;
		const [side, line] = draft.split(':');
		if (await review.comment(path, Number(line), side as Side, body)) draft = null;
	}

	const draftLabel = (key: string) => {
		const [side, line] = key.split(':');
		return `${side === 'LEFT' ? 'old' : 'new'} line ${line}`;
	};

	// One "+" button for the whole file, moved to the hovered code cell.
	let hover = $state<{ key: string; top: number; left: number } | null>(null);
	function onpointerover(e: PointerEvent) {
		const cell = (e.target as HTMLElement).closest<HTMLElement>('td[data-anchor]');
		if (!cell || !root) return;
		const a = root.getBoundingClientRect();
		const c = cell.getBoundingClientRect();
		hover = { key: cell.dataset.anchor!, top: c.top - a.top + 2, left: c.left - a.left - 10 };
	}

	// Split view: the divider between the sides drags to resize them.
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
	const cols = $derived(mode === 'split' ? 4 : 3);
</script>

{#snippet colgroup()}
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
{/snippet}

{#snippet text(t: string, ri: number, cell: FindCell)}
	{@const start = query ? firstHit.get(`${ri}:${cell}`) : undefined}
	{#if start === undefined}{t}{:else}{@const pieces = findPieces(t, query, find.caseSensitive)}{#each pieces as p, pi (pi)}{#if p.hit}{@const n = start + pieces.slice(0, pi).filter((x) => x.hit).length}<mark
					data-hit={n}
					class="rounded-sm text-inherit {n === current ? 'bg-warn/70 outline outline-warn' : 'bg-warn/30'}">{p.text}</mark
				>{:else}{p.text}{/if}{/each}{/if}
{/snippet}

{#snippet half(l: DiffLine | undefined, side: Side, first: boolean, ri: number, cell: FindCell | null)}
	{#if l}
		<td class="select-none px-2 text-right align-top text-muted {bg[l.kind]}">{side === 'LEFT' ? l.old : l.new}</td>
		<td
			data-anchor={side === 'LEFT' ? `LEFT:${l.old}` : `RIGHT:${l.new}`}
			class="pr-3 align-top break-all whitespace-pre-wrap {first ? 'border-r border-line' : ''} {bg[l.kind]}"
		><span class="select-none text-muted">{sign[l.kind]}</span>{#if cell}{@render text(l.text, ri, cell)}{:else}{l.text}{/if}</td>
	{:else}
		<td class="bg-panel"></td><td class="bg-panel {first ? 'border-r border-line' : ''}"></td>
	{/if}
{/snippet}

{#snippet row(r: ViewRow, ri: number)}
	{#if r.k === 'hunk'}
		<tr class="bg-hunk-bg text-muted"><td colspan={cols} class="truncate px-3 py-1">{r.header}</td></tr>
	{:else if r.k === 'split'}
		<!-- New on the left, old on the right (LEFT/RIGHT are GitHub's old/new sides). -->
		<tr>
			{@render half(r.row.right, 'RIGHT', true, ri, 'new')}
			{@render half(r.row.left, 'LEFT', false, ri, r.row.left === r.row.right ? null : 'old')}
		</tr>
	{:else}
		{@const l = r.line}
		<tr class={bg[l.kind]}>
			<td class="select-none px-2 text-right align-top text-muted">{l.old ?? ''}</td>
			<td class="select-none px-2 text-right align-top text-muted">{l.new ?? ''}</td>
			<td data-anchor={l.kind === 'del' ? `LEFT:${l.old}` : `RIGHT:${l.new}`} class="pr-3 align-top break-all whitespace-pre-wrap"
				><span class="select-none text-muted">{sign[l.kind]}</span>{@render text(l.text, ri, 'line')}</td
			>
		</tr>
	{/if}
	{@const notes = notesFor(r)}
	{#each notes.threads as t (t.id)}
		<tr><td colspan={cols} class="border-y border-line bg-panel px-4 py-2"><Thread thread={t} {review} /></td></tr>
	{/each}
	{#if notes.draft}
		<tr>
			<td colspan={cols} class="border-y border-line bg-bg px-4 py-3">
				<DraftComment label={draftLabel(notes.draft)} busy={review.busy} error={review.error} onsave={saveDraft} oncancel={() => (draft = null)} />
			</td>
		</tr>
	{/if}
{/snippet}

<svelte:window onkeydown={onwindowkey} />

{#if find.open}
	<div class="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-panel px-3 py-1.5 font-sans text-sm shadow-sm" role="search">
		<span class="icon-[lucide--search] size-4 shrink-0 text-muted"></span>
		<input
			bind:this={findInput}
			bind:value={find.query}
			onkeydown={findKey}
			class="w-72 min-w-0 rounded border border-line bg-bg px-2 py-0.5"
			placeholder="Find in this file"
			aria-label="Find in this file"
		/>
		<button
			class="rounded px-1.5 font-mono text-xs {find.caseSensitive ? 'bg-accent/15 text-accent' : 'text-muted hover:text-fg'}"
			title="Match case"
			aria-pressed={find.caseSensitive}
			onclick={() => (find.caseSensitive = !find.caseSensitive)}>Aa</button
		>
		<span class="min-w-20 text-xs text-muted" aria-live="polite">
			{find.query ? (matches.length ? `${current + 1} of ${matches.length}${matches.length >= 5000 ? '+' : ''}` : 'No matches') : ''}
		</span>
		<button class="rounded p-0.5 text-muted hover:bg-bg hover:text-fg disabled:opacity-40" title="Previous (⇧↵)" aria-label="Previous match" disabled={!matches.length} onclick={() => goTo(current - 1)}
			><span class="icon-[lucide--chevron-up] size-4"></span></button
		>
		<button class="rounded p-0.5 text-muted hover:bg-bg hover:text-fg disabled:opacity-40" title="Next (↵)" aria-label="Next match" disabled={!matches.length} onclick={() => goTo(current + 1)}
			><span class="icon-[lucide--chevron-down] size-4"></span></button
		>
		<button class="ml-auto rounded p-0.5 text-muted hover:bg-bg hover:text-fg" title="Close (esc)" aria-label="Close find" onclick={closeFind}><span class="icon-[lucide--x] size-4"></span></button>
	</div>
{/if}

{#if outdated.length}
	<details class="border-b border-line bg-panel px-4 py-2 font-sans text-sm">
		<summary class="cursor-pointer text-muted">{outdated.length} outdated thread{outdated.length === 1 ? '' : 's'} (their lines changed since)</summary>
		<div class="mt-2 space-y-2">
			{#each outdated as t (t.id)}<Thread thread={t} {review} />{/each}
		</div>
	</details>
{/if}

<div
	bind:this={root}
	bind:clientWidth={width}
	role="presentation"
	class="relative font-mono text-xs leading-5 {live !== null ? 'cursor-col-resize select-none' : ''}"
	{onpointerover}
	onpointerleave={() => (hover = null)}
>
	{#if mode === 'split'}
		<div class="flex border-b border-line bg-panel font-sans text-[11px] font-medium text-muted">
			<div class="border-r border-line px-3 py-1" style="width: {NUM + leftCode}px">New</div>
			<div class="px-3 py-1">Old</div>
		</div>
	{/if}

	{#each blocks as rows, bi (bi)}
		{#if bi < 2 || mounted[bi]}
			<div class="diff-block">
				<table class="w-full table-fixed border-collapse">
					{@render colgroup()}
					<tbody>
						{#each rows as r, ri (ri)}{@render row(r, bi * BLOCK + ri)}{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div use:watch data-block={bi} style="height: {rows.length * ROW_PX}px"></div>
		{/if}
	{/each}

	{#if hover && !draft}
		<button
			class="absolute z-10 flex size-4.5 items-center justify-center rounded bg-accent text-white"
			style="top: {hover.top}px; left: {Math.max(0, hover.left)}px"
			title="Comment on this line"
			aria-label="Comment on {draftLabel(hover.key)}"
			onclick={() => (draft = hover!.key)}
		>
			<span class="icon-[lucide--plus] size-3"></span>
		</button>
	{/if}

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
</div>
