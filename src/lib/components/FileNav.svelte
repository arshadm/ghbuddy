<!-- The PR's changed files as a folder tree; clicking a file shows its diff. Files marked
     reviewed (GitHub's "Viewed") are hidden unless "Show reviewed" is on, then ticked. -->
<script lang="ts">
	import { fileTree, type TreeNode } from '#lib/filetree.js';
	import { saveSetting, settings } from '#lib/settings.svelte.js';

	export type NavFile = {
		path: string;
		oldPath?: string;
		status: string;
		additions: number;
		deletions: number;
		comments: number;
		pending?: boolean;
		reviewed: boolean;
		/** Marked reviewed, then changed by a later push. */
		changedSince?: boolean;
	};

	let {
		files,
		selected,
		onselect,
		onmenu,
		onreviewed,
	}: {
		files: NavFile[];
		selected: string | null;
		onselect: (path: string) => void;
		/** Right-click on a file (its menu opens at x, y). */
		onmenu?: (path: string, x: number, y: number) => void;
		/** Mark a file reviewed, or not. */
		onreviewed: (path: string, reviewed: boolean) => void;
	} = $props();

	const reviewedCount = $derived(files.filter((f) => f.reviewed).length);

	let filter = $state('');
	let closed = $state<Record<string, boolean>>({});

	const shown = $derived(
		files.filter(
			(f) => (settings.showReviewed || !f.reviewed) && (!filter.trim() || f.path.toLowerCase().includes(filter.trim().toLowerCase())),
		),
	);
	const tree = $derived(fileTree(shown, (f) => f.path));

	const badge: Record<string, { letter: string; color: string; label: string }> = {
		added: { letter: 'A', color: 'text-ok', label: 'Added' },
		removed: { letter: 'D', color: 'text-bad', label: 'Deleted' },
		renamed: { letter: 'R', color: 'text-accent', label: 'Renamed' },
		copied: { letter: 'C', color: 'text-accent', label: 'Copied' },
	};
	const look = (s: string) => badge[s] ?? { letter: 'M', color: 'text-warn', label: 'Modified' };
</script>

{#snippet nodes(list: TreeNode<NavFile>[], depth: number)}
	{#each list as n (n.path + n.kind)}
		{#if n.kind === 'dir'}
			<button
				class="flex w-full items-center gap-1 py-0.5 pr-2 text-left text-muted hover:text-fg"
				style="padding-left: {depth * 12 + 6}px"
				onclick={() => (closed[n.path] = !closed[n.path])}
			>
				<span class="{closed[n.path] ? 'icon-[lucide--chevron-right]' : 'icon-[lucide--chevron-down]'} size-3.5 shrink-0"></span>
				<span class="icon-[lucide--folder] size-3.5 shrink-0"></span>
				<span class="truncate">{n.name}</span>
			</button>
			{#if !closed[n.path]}{@render nodes(n.children, depth + 1)}{/if}
		{:else}
			{@const f = n.file}
			{@const b = look(f.status)}
			<button
				class="group/file flex w-full min-w-0 items-center gap-1.5 rounded py-0.5 pr-3 text-left {selected === f.path ? 'bg-accent/15 text-fg' : 'hover:bg-bg'}"
				style="padding-left: {depth * 12 + 22}px"
				title={f.oldPath && f.oldPath !== f.path ? `${f.oldPath} → ${f.path}` : f.path}
				onclick={() => onselect(f.path)}
				oncontextmenu={(e) => {
					if (!onmenu) return;
					e.preventDefault();
					onmenu(f.path, e.clientX, e.clientY);
				}}
			>
				<span class="w-3 shrink-0 font-mono text-[11px] font-bold {b.color}" title={b.label}>{b.letter}</span>
				<span class="min-w-0 flex-1 truncate {f.reviewed ? 'text-muted' : ''}">{n.name}</span>
				{#if f.changedSince}
					<span class="size-1.5 shrink-0 rounded-full bg-warn" title="Changed since you reviewed it"></span>
				{/if}
				{#if f.comments}
					<span class="flex shrink-0 items-center gap-0.5 text-[11px] {f.pending ? 'text-warn' : 'text-muted'}" title="{f.comments} comment thread(s){f.pending ? ', with pending comments' : ''}">
						<span class="icon-[lucide--message-square] size-3"></span>{f.comments}
					</span>
				{/if}
				<!-- Counts give way before the checkbox does: it must stay on screen. -->
				<span class="min-w-0 overflow-hidden font-mono text-[11px] whitespace-nowrap"><span class="text-ok">+{f.additions}</span> <span class="text-bad">−{f.deletions}</span></span>
				<span
					role="checkbox"
					aria-checked={f.reviewed}
					aria-label="Reviewed"
					tabindex="-1"
					title={f.reviewed ? 'Reviewed (click to unmark)' : 'Mark as reviewed (v)'}
					class="-my-0.5 ml-0.5 flex size-5 shrink-0 items-center justify-center rounded {f.reviewed ? 'text-ok' : 'text-muted opacity-0 group-hover/file:opacity-100 hover:text-ok'}"
					onclick={(e) => {
						e.stopPropagation();
						onreviewed(f.path, !f.reviewed);
					}}
					onkeydown={() => {}}
				>
					<span class="{f.reviewed ? 'icon-[lucide--circle-check]' : 'icon-[lucide--circle]'} size-4"></span>
				</span>
			</button>
		{/if}
	{/each}
{/snippet}

<div class="flex h-full flex-col">
	<div class="border-b border-line p-2">
		<input class="w-full rounded-md border border-line bg-bg px-2 py-1 text-sm" placeholder="Filter {files.length} files" bind:value={filter} />
		<div class="mt-2 flex items-center gap-2 text-xs text-muted">
			<label class="flex items-center gap-1.5">
				<input type="checkbox" checked={settings.showReviewed} onchange={() => saveSetting('showReviewed', !settings.showReviewed)} />
				Show reviewed
			</label>
			<span class="ml-auto" title="Files you've marked reviewed">{reviewedCount} / {files.length} reviewed</span>
		</div>
		<div class="mt-1 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
			<div class="h-full bg-ok transition-[width]" style="width: {files.length ? (reviewedCount / files.length) * 100 : 0}%"></div>
		</div>
	</div>
	<nav class="min-h-0 flex-1 overflow-y-auto py-1 text-[13px]" aria-label="Changed files">
		{@render nodes(tree, 0)}
		{#if shown.length === 0}
			<p class="p-3 text-muted">
				{#if files.length && reviewedCount === files.length && !settings.showReviewed}All files reviewed.{:else}No files match.{/if}
			</p>
		{/if}
	</nav>
</div>
