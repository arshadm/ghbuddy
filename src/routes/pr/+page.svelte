<!-- One pull request: conversation, files changed (with line comments), checks, review, Claude. -->
<script lang="ts">
	import { page } from '$app/state';
	import { errorText, gh, notes, parseRepo, type PrDetail, type PrFile, type ViewedState } from '#lib/api.js';
	import { joinPatches, parseHunks, type Hunk } from '#lib/diff.js';
	import { fileTree, treeOrder } from '#lib/filetree.js';
	import { markdown } from '#lib/markdown.js';
	import { refresh } from '#lib/refresh.svelte.js';
	import { ReviewSession } from '#lib/review.svelte.js';
	import { saveSetting, settings } from '#lib/settings.svelte.js';
	import { ago } from '#lib/time.js';
	import ClaudePanel from '#lib/components/ClaudePanel.svelte';
	import DiffView, { showFind } from '#lib/components/DiffView.svelte';
	import ContextMenu, { type MenuItem } from '#lib/components/ContextMenu.svelte';
	import FileNav from '#lib/components/FileNav.svelte';
	import FileReviewDialog from '#lib/components/FileReviewDialog.svelte';
	import NoteEditor from '#lib/components/NoteEditor.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import ReviewBox from '#lib/components/ReviewBox.svelte';
	import StatusIcon from '#lib/components/StatusIcon.svelte';

	const nameWithOwner = $derived(page.url.searchParams.get('repo') ?? '');
	const repo = $derived(parseRepo(nameWithOwner));
	const number = $derived(Number(page.url.searchParams.get('number')));

	let pr = $state<PrDetail | null>(null);
	// Large and never mutated in place: raw state (no deep proxies over every patch).
	let files = $state.raw<PrFile[]>([]);
	/** Patches GitHub left out (large files), diffed on demand by the backend. */
	let computed = $state.raw<Record<string, { patch?: string; error?: string }>>({});
	let selected = $state<string | null>(null);
	/** GitHub's per-file "viewed" state for the viewer: reviewed files. */
	let viewed = $state<Record<string, ViewedState>>({});
	const isReviewed = (path: string) => viewed[path] === 'VIEWED';
	let diffScroller = $state<HTMLElement | null>(null);
	let loading = $state(false);
	let updated = $state<Date | null>(null);
	let error = $state('');
	let tab = $state<'conversation' | 'files' | 'notes'>('conversation');
	/** The PR has notes (the Notes tab shows a dot). */
	let hasNote = $state(false);
	let reviewBody = $state('');
	let notice = $state('');

	/** After a review change: just the PR (threads, draft), not the files. */
	async function reloadDetail() {
		pr = await gh.prDetail(repo, number);
	}
	const review = new ReviewSession(reloadDetail);
	$effect(() => {
		review.pr = pr;
	});

	/** The PR being fetched: a refresh while it's in flight is skipped, and a
	 *  result for a PR already navigated away from is dropped. */
	let loadingFor: string | null = null;

	async function load() {
		const key = `${nameWithOwner}#${number}`;
		if (loadingFor === key) return;
		loadingFor = key;
		loading = true;
		try {
			const [d, f, v] = await Promise.all([
				gh.prDetail(repo, number),
				gh.prFiles(repo, number),
				// Not fatal: without it every file just shows as not reviewed.
				gh.viewedStates(repo, number).catch(() => ({}) as Record<string, ViewedState>),
			]);
			notes
				.load(repo, number)
				.then((n) => (hasNote = n.text.trim() !== ''))
				.catch(() => {});
			if (loadingFor !== key) return;
			if (pr?.headRefOid !== d.headRefOid) computed = {};
			pr = d;
			files = f;
			viewed = v;
			if (!selected || !files.some((x) => x.filename === selected)) {
				selected = (ordered.find((x) => !isReviewed(x.filename)) ?? ordered[0])?.filename ?? null;
			}
			error = '';
			updated = new Date();
		} catch (e) {
			if (loadingFor === key) error = errorText(e);
		} finally {
			if (loadingFor === key) {
				loadingFor = null;
				loading = false;
			}
		}
	}

	$effect(() => {
		void refresh.tick;
		if (nameWithOwner && number) void load();
	});

	/** Files in the navigator's order (for the first file and j/k). */
	const ordered = $derived(treeOrder(fileTree(files, (f) => f.filename)));
	const current = $derived(files.find((f) => f.filename === selected) ?? null);

	const patchOf = (f: PrFile) => f.patch ?? computed[f.filename]?.patch;

	/** A file GitHub didn't diff (too large): diff it here, once. */
	function ensurePatch(f: PrFile) {
		if (!pr || f.patch !== undefined || computed[f.filename]) return;
		const path = f.filename;
		computed = { ...computed, [path]: {} };
		gh.fileDiff(repo, path, f.previous_filename ?? null, pr.baseRefOid, pr.headRefOid)
			.then((patch) => (computed = { ...computed, [path]: { patch } }))
			.catch((e) => (computed = { ...computed, [path]: { error: errorText(e) } }));
	}
	$effect(() => {
		if (current) ensurePatch(current);
	});

	// Right-click menu on the file navigator, and the Claude file review it opens.
	let menu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);
	let claudeFile = $state<PrFile | null>(null);

	/** The menu's actions are fixed when it opens (they don't read `menu`, which closing clears). */
	function openMenu(path: string, x: number, y: number) {
		menu = {
			x,
			y,
			items: [
				{ label: 'Review with Claude…', icon: 'icon-[lucide--sparkles]', run: () => reviewFile(path) },
				{ label: 'Open diff', icon: 'icon-[lucide--file-diff]', run: () => select(path) },
				isReviewed(path)
					? { label: 'Mark as not reviewed', icon: 'icon-[lucide--circle]', run: () => setReviewed(path, false) }
					: { label: 'Mark as reviewed', icon: 'icon-[lucide--circle-check]', run: () => setReviewed(path, true) },
				{ label: 'Copy path', icon: 'icon-[lucide--copy]', run: () => void navigator.clipboard.writeText(path) },
			],
		};
	}
	function reviewFile(path: string) {
		const f = files.find((x) => x.filename === path);
		if (!f) return;
		ensurePatch(f);
		claudeFile = f;
	}
	function addToSummary(text: string) {
		reviewBody = reviewBody ? `${reviewBody}\n\n${text}` : text;
		if (!settings.sidePanel) void saveSetting('sidePanel', true);
	}

	/** Parsed patches by file, so going back to a file doesn't parse it again. */
	const parsed = new Map<string, { patch: string; hunks: Hunk[] }>();
	function hunksOf(f: PrFile): Hunk[] {
		const patch = patchOf(f);
		if (!patch) return [];
		const hit = parsed.get(f.filename);
		if (hit?.patch === patch) return hit.hunks;
		const hunks = parseHunks(patch);
		parsed.set(f.filename, { patch, hunks });
		return hunks;
	}
	const hunks = $derived<Hunk[]>(current ? hunksOf(current) : []);

	/** The whole PR as one diff, for Claude: built when asked (it can be megabytes).
	 *  Files GitHub didn't diff are noted, unless they were opened. */
	const diff = () => joinPatches(files.map((f) => ({ path: f.filename, oldPath: f.previous_filename, patch: patchOf(f) })));

	const navFiles = $derived(
		files.map((f) => ({
			path: f.filename,
			oldPath: f.previous_filename,
			status: f.status,
			additions: f.additions,
			deletions: f.deletions,
			comments: review.threads.filter((t) => t.path === f.filename).length,
			pending: review.threads.some((t) => t.path === f.filename && t.comments.nodes.some((c) => c.state === 'PENDING')),
			reviewed: isReviewed(f.filename),
			changedSince: viewed[f.filename] === 'DISMISSED',
		})),
	);

	/** Files j/k move through: the navigator's, without hidden reviewed ones. */
	const navigable = $derived(ordered.filter((f) => settings.showReviewed || !isReviewed(f.filename) || f.filename === selected));

	function step(by: number) {
		const i = navigable.findIndex((f) => f.filename === selected);
		const next = navigable[Math.max(0, Math.min(navigable.length - 1, i + by))];
		if (next) select(next.filename);
	}

	let viewedError = $state('');

	/** Mark a file reviewed (GitHub's "Viewed") or not; shown at once, undone if GitHub refuses.
	 *  Marking the open file moves on to the next unreviewed one while reviewed files are hidden. */
	async function setReviewed(path: string, on: boolean) {
		if (!pr) return;
		const before = viewed[path] ?? 'UNVIEWED';
		if (on && path === selected && !settings.showReviewed) {
			const i = ordered.findIndex((f) => f.filename === path);
			const next = [...ordered.slice(i + 1), ...ordered.slice(0, i)].find((f) => !isReviewed(f.filename));
			if (next) select(next.filename);
		}
		viewed[path] = on ? 'VIEWED' : 'UNVIEWED';
		viewedError = '';
		try {
			await gh.setViewed(pr.id, path, on);
		} catch (e) {
			viewed[path] = before;
			viewedError = `Couldn't mark ${path} as ${on ? '' : 'not '}reviewed: ${errorText(e)}`;
		}
	}

	function select(path: string) {
		selected = path;
		diffScroller?.scrollTo({ top: 0 });
	}

	// Files tab: j / k for the next / previous file (not while typing).
	function onkeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'b') {
			e.preventDefault();
			togglePanel();
			return;
		}
		if (tab !== 'files' || e.metaKey || e.ctrlKey || e.altKey) return;
		const t = e.target as HTMLElement;
		if (t.closest('input, textarea, select, [contenteditable]')) return;
		if (e.key === 'j') step(1);
		else if (e.key === 'k') step(-1);
		else if (e.key === 'v' && selected) void setReviewed(selected, !isReviewed(selected));
	}

	const checks = $derived(pr?.commits.nodes[0]?.commit.statusCheckRollup);

	/** "2 failed · 1 pending · 14 passed" for the folded Checks card. */
	const checkSummary = $derived.by(() => {
		const n = { failed: 0, pending: 0, passed: 0, other: 0 };
		for (const c of checks?.contexts.nodes ?? []) {
			const st = (c.__typename === 'CheckRun' ? (c.status === 'COMPLETED' ? c.conclusion : 'PENDING') : c.state) ?? 'PENDING';
			if (['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(st)) n.failed++;
			else if (['PENDING', 'EXPECTED', 'QUEUED', 'IN_PROGRESS', 'WAITING', 'REQUESTED'].includes(st)) n.pending++;
			else if (st === 'SUCCESS') n.passed++;
			else n.other++;
		}
		return [
			n.failed && `${n.failed} failed`,
			n.pending && `${n.pending} pending`,
			n.passed && `${n.passed} passed`,
			n.other && `${n.other} skipped`,
		]
			.filter(Boolean)
			.join(' · ');
	});
	const timeline = $derived(
		pr
			? [
					...pr.reviews.nodes.filter((r) => r.state !== 'PENDING').map((r) => ({ kind: 'review' as const, author: r.author, body: r.body, at: r.submittedAt, state: r.state })),
					...pr.comments.nodes.map((c) => ({ kind: 'comment' as const, author: c.author, body: c.body, at: c.createdAt, state: '' })),
				].sort((a, b) => a.at.localeCompare(b.at))
			: [],
	);

	// The file navigator's right edge drags to resize it (double-click: default width).
	const NAV_MIN = 160;
	const NAV_MAX = 640;
	const NAV_DEFAULT = 272;
	let navLive = $state<number | null>(null);
	const navWidth = $derived(navLive ?? settings.fileNavWidth);
	const clampNav = (w: number) => Math.round(Math.min(NAV_MAX, Math.max(NAV_MIN, w)));

	function navResizeStart(e: PointerEvent) {
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		navLive = settings.fileNavWidth;
	}
	function navResizeMove(e: PointerEvent) {
		if (navLive === null) return;
		const left = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect().left;
		navLive = clampNav(e.clientX - left);
	}
	function navResizeEnd() {
		if (navLive !== null) void saveSetting('fileNavWidth', navLive);
		navLive = null;
	}
	function navResizeKey(e: KeyboardEvent) {
		const step = e.shiftKey ? 64 : 16;
		if (e.key === 'ArrowLeft') void saveSetting('fileNavWidth', clampNav(settings.fileNavWidth - step));
		else if (e.key === 'ArrowRight') void saveSetting('fileNavWidth', clampNav(settings.fileNavWidth + step));
		else if (e.key === 'Home' || e.key === 'Enter') void saveSetting('fileNavWidth', NAV_DEFAULT);
		else return;
		e.preventDefault();
	}

	function togglePanel() {
		void saveSetting('sidePanel', !settings.sidePanel);
	}
	const panelShortcut = navigator.userAgent.includes('Mac') ? '⌘⇧B' : 'Ctrl+Shift+B';

	function submitted() {
		notice = 'Review submitted.';
		setTimeout(() => (notice = ''), 4000);
		void load();
	}
</script>

<svelte:window {onkeydown} />

<!-- A full-height column: the header and tabs stay put, each tab's content scrolls in its own area. -->
<div class="flex h-full flex-col">
<PageHeader title={pr ? `${pr.title}` : `${nameWithOwner}#${number}`} {loading} {updated}>
	{#if pr}
		<a href={`/actions?repo=${encodeURIComponent(nameWithOwner)}&branch=${encodeURIComponent(pr.headRefName)}`} class="rounded-md border border-line px-2 py-1 text-sm">Runs</a>
		<a href={pr.url} class="rounded-md border border-line px-2 py-1 text-sm">Open on GitHub</a>
	{/if}
</PageHeader>

{#if error}<p class="m-6 shrink-0 rounded-md border border-bad/40 bg-del-bg p-3 text-bad">{error}</p>{/if}

{#if pr}
	<div class="shrink-0 px-6 pt-3 text-sm text-muted">
		<span class="font-mono">{nameWithOwner}#{pr.number}</span> ·
		<span class="font-medium text-fg">{pr.author?.login}</span> wants to merge
		<code class="rounded bg-panel px-1">{pr.headRefName}</code> into <code class="rounded bg-panel px-1">{pr.baseRefName}</code>
		· {pr.state.toLowerCase()}{pr.isDraft ? ' (draft)' : ''}
		{#if pr.mergeable === 'CONFLICTING'}<span class="text-bad"> · has conflicts</span>{/if}
	</div>

	<div class="flex shrink-0 items-center gap-1 border-b border-line px-6 pt-3">
		<button class="-mb-px border-b-2 px-3 py-2 {tab === 'conversation' ? 'border-accent font-medium' : 'border-transparent text-muted'}" onclick={() => (tab = 'conversation')}>
			Conversation
		</button>
		<button class="-mb-px border-b-2 px-3 py-2 {tab === 'files' ? 'border-accent font-medium' : 'border-transparent text-muted'}" onclick={() => (tab = 'files')}>
			Files changed <span class="rounded-full bg-panel px-1.5 text-xs">{pr.changedFiles}</span>
			<span class="ml-1 font-mono text-xs"><span class="text-ok">+{pr.additions}</span> <span class="text-bad">−{pr.deletions}</span></span>
		</button>
		<button class="-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 {tab === 'notes' ? 'border-accent font-medium' : 'border-transparent text-muted'}" onclick={() => (tab = 'notes')}>
			Notes
			{#if hasNote}<span class="size-1.5 rounded-full bg-accent" title="This PR has notes"></span>{/if}
		</button>
		<div class="ml-auto flex items-center gap-2 pb-1.5 text-sm">
			{#if tab === 'files'}
				<div class="flex overflow-hidden rounded-md border border-line" role="group" aria-label="Diff layout">
					{#each [['split', 'Split'], ['unified', 'Unified']] as const as [m, label] (m)}
						<button class="px-2 py-0.5 {settings.diffMode === m ? 'bg-panel font-medium' : 'text-muted'}" onclick={() => saveSetting('diffMode', m)}>{label}</button>
					{/each}
				</div>
			{/if}
			<button
				class="flex items-center gap-1.5 rounded-md border border-line px-2 py-0.5 {settings.sidePanel ? 'bg-panel' : 'text-muted'}"
				title="{settings.sidePanel ? 'Hide' : 'Show'} the side panel: checks, your review, Claude ({panelShortcut})"
				aria-pressed={settings.sidePanel}
				onclick={togglePanel}
			>
				<span class="{settings.sidePanel ? 'icon-[lucide--panel-right-close]' : 'icon-[lucide--panel-right-open]'} size-4"></span>
				{settings.sidePanel ? 'Hide panel' : 'Show panel'}
				{#if !settings.sidePanel}<StatusIcon state={checks?.state} />{/if}
				{#if review.pendingCount}<span class="rounded-full bg-warn/20 px-1.5 text-xs text-warn" title="Pending comments in your draft review">{review.pendingCount}</span>{/if}
			</button>
		</div>
	</div>

	{#if tab === 'conversation'}
		<div class="grid min-h-0 flex-1 gap-6 overflow-y-auto px-6 py-5 {settings.sidePanel ? 'grid-cols-[minmax(0,1fr)_22rem]' : ''}">
			<div class="min-w-0">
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
			</div>
			{#if settings.sidePanel}{@render side()}{/if}
		</div>
	{:else if tab === 'notes'}
		<div class="grid min-h-0 flex-1 gap-6 px-6 py-5 {settings.sidePanel ? 'grid-cols-[minmax(0,1fr)_22rem]' : ''}">
			<div class="flex min-h-0 min-w-0 flex-col">
				{#key `${nameWithOwner}#${number}`}
					<NoteEditor {repo} {number} title={pr.title} url={pr.url} fill onsaved={(text) => (hasNote = text.trim() !== '')} />
				{/key}
			</div>
			{#if settings.sidePanel}<div class="min-h-0 overflow-y-auto">{@render side()}</div>{/if}
		</div>
	{:else}
		<div
			class="grid min-h-0 flex-1 gap-4 py-4 pr-6 {navLive !== null ? 'cursor-col-resize select-none' : ''}"
			style="grid-template-columns: {navWidth}px minmax(0, 1fr){settings.sidePanel ? ' 22rem' : ''}"
		>
			<div class="relative min-h-0">
				<div class="h-full overflow-hidden border-r border-line">
					<FileNav files={navFiles} {selected} onselect={select} onmenu={openMenu} onreviewed={setReviewed} />
				</div>
				<!-- A focusable separator is a splitter (ARIA): interactive. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
				<div
					role="separator"
					aria-orientation="vertical"
					aria-label="Resize file navigator"
					aria-valuemin={NAV_MIN}
					aria-valuemax={NAV_MAX}
					aria-valuenow={navWidth}
					tabindex="0"
					title="Drag to resize · double-click to reset"
					class="group/nav absolute inset-y-0 -right-1.5 z-20 flex w-3 cursor-col-resize justify-center focus-visible:outline-none"
					onpointerdown={navResizeStart}
					onpointermove={navResizeMove}
					onpointerup={navResizeEnd}
					onpointercancel={navResizeEnd}
					ondblclick={() => saveSetting('fileNavWidth', NAV_DEFAULT)}
					onkeydown={navResizeKey}
				>
					<div class="h-full w-0.5 {navLive !== null ? 'bg-accent' : 'bg-transparent group-hover/nav:bg-accent/60 group-focus-visible/nav:bg-accent'}"></div>
				</div>
			</div>
			<div class="flex min-h-0 min-w-0 flex-col">
				{#if viewedError}<p class="mb-2 shrink-0 rounded-md border border-bad/40 bg-del-bg px-3 py-1.5 text-sm text-bad">{viewedError}</p>{/if}
				{#if current}
					{@const missing = current.patch === undefined ? computed[current.filename] : undefined}
					<div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-line">
						<div class="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-2 font-mono text-xs">
							<span class="min-w-0 flex-1 truncate" title={current.filename}>
								{#if current.previous_filename}{current.previous_filename} → {/if}{current.filename}
							</span>
							{#if current.status !== 'modified'}<span class="rounded border border-line px-1.5 text-muted">{current.status}</span>{/if}
							<span class="text-ok">+{current.additions}</span>
							<span class="text-bad">−{current.deletions}</span>
							<label
								class="ml-2 flex items-center gap-1.5 rounded border px-2 py-0.5 font-sans {isReviewed(current.filename) ? 'border-ok/50 bg-ok/10 text-ok' : 'border-line text-muted'}"
								title="Mark this file as reviewed (v); shown as Viewed on GitHub"
							>
								<input type="checkbox" checked={isReviewed(current.filename)} onchange={() => current && setReviewed(current.filename, !isReviewed(current.filename))} />
								Reviewed
							</label>
							{#if viewed[current.filename] === 'DISMISSED'}<span class="font-sans text-warn" title="You reviewed it before a later push changed it">changed since review</span>{/if}
							<button class="ml-1 rounded px-1.5 font-sans hover:bg-bg" title="Find in this file ({navigator.userAgent.includes('Mac') ? '⌘F' : 'Ctrl+F'})" aria-label="Find in this file" onclick={showFind}><span class="icon-[lucide--search]"></span></button>
							<span class="flex font-sans">
								<button class="rounded px-1.5 hover:bg-bg" title="Previous file (k)" aria-label="Previous file" onclick={() => step(-1)}><span class="icon-[lucide--chevron-up]"></span></button>
								<button class="rounded px-1.5 hover:bg-bg" title="Next file (j)" aria-label="Next file" onclick={() => step(1)}><span class="icon-[lucide--chevron-down]"></span></button>
							</span>
						</div>
						<div class="min-h-0 flex-1 overflow-y-auto" bind:this={diffScroller}>
						{#if missing?.error}
							<p class="p-4 text-muted">{missing.error === 'Binary file' ? 'Binary file not shown.' : missing.error}</p>
						{:else if current.patch === undefined && !missing?.patch}
							<p class="p-4 text-muted">This file is too large for GitHub to diff; diffing it here…</p>
						{:else if hunks.length === 0}
							<p class="p-4 text-muted">{current.status === 'renamed' ? 'Renamed without changes.' : 'No content changes.'}</p>
						{:else}
							{#key current.filename}
								<DiffView path={current.filename} {hunks} mode={settings.diffMode} {review} />
							{/key}
						{/if}
						</div>
					</div>
				{:else}
					<p class="p-4 text-muted">{files.length ? 'Select a file.' : 'No files changed.'}</p>
				{/if}
			</div>
			{#if settings.sidePanel}<div class="min-h-0 overflow-y-auto">{@render side()}</div>{/if}
		</div>
	{/if}
{/if}
</div>

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

{#if claudeFile && pr}
	<FileReviewDialog
		{repo}
		{pr}
		path={claudeFile.filename}
		status={claudeFile.status}
		patch={patchOf(claudeFile)}
		onclose={() => (claudeFile = null)}
		onuse={addToSummary}
	/>
{/if}

{#snippet side()}
	{#if pr}
		<aside class="space-y-4 self-start">
			{#if notice}<p class="rounded-md border border-ok/40 bg-add-bg p-2 text-sm text-ok">{notice}</p>{/if}
			<div class="rounded-md border border-line">
				<button
					class="flex w-full items-center gap-2 p-3 text-left"
					aria-expanded={settings.checksOpen}
					title="{settings.checksOpen ? 'Hide' : 'Show'} checks"
					onclick={() => saveSetting('checksOpen', !settings.checksOpen)}
				>
					<StatusIcon state={checks?.state} />
					<span class="font-semibold">Checks</span>
					{#if checkSummary}<span class="min-w-0 flex-1 truncate text-xs text-muted">{checkSummary}</span>{:else}<span class="flex-1"></span>{/if}
					<span class="{settings.checksOpen ? 'icon-[lucide--chevron-down]' : 'icon-[lucide--chevron-right]'} size-4 shrink-0 text-muted"></span>
				</button>
				{#if settings.checksOpen}
					<div class="px-3 pb-3">
						{#if checks?.contexts.nodes.length}
							<ul class="max-h-72 space-y-1 overflow-y-auto text-sm">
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
				{/if}
			</div>
			{#if pr.state === 'OPEN'}
				<ReviewBox {review} bind:body={reviewBody} onsubmitted={submitted} />
			{/if}
			<ClaudePanel {pr} {diff} onuse={addToSummary} />
		</aside>
	{/if}
{/snippet}
