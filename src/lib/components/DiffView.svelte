<!-- A PR's diff, file by file, with pending line comments (sent with the review). -->
<script lang="ts">
	import type { ReviewComment } from '#lib/api.js';
	import type { DiffFile, DiffLine } from '#lib/diff.js';

	let { files, comments = $bindable([]) }: { files: DiffFile[]; comments?: ReviewComment[] } = $props();

	/** Files collapsed by path; big files start collapsed. */
	let collapsed = $state<Record<string, boolean>>({});
	$effect(() => {
		for (const f of files) {
			if (!(f.path in collapsed)) collapsed[f.path] = f.additions + f.deletions > 1500;
		}
	});

	/** The line being commented on, and its draft text. */
	let draft = $state<{ path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string } | null>(null);

	function anchor(l: DiffLine): { line: number; side: 'LEFT' | 'RIGHT' } {
		return l.kind === 'del' ? { line: l.old!, side: 'LEFT' } : { line: l.new!, side: 'RIGHT' };
	}

	function startComment(path: string, l: DiffLine) {
		draft = { path, ...anchor(l), body: '' };
	}

	function saveDraft() {
		if (draft && draft.body.trim()) comments = [...comments, { ...draft, body: draft.body.trim() }];
		draft = null;
	}

	function at(path: string, l: DiffLine) {
		const a = anchor(l);
		return comments.filter((c) => c.path === path && c.line === a.line && c.side === a.side);
	}

	function isDraftAt(path: string, l: DiffLine) {
		const a = anchor(l);
		return draft?.path === path && draft.line === a.line && draft.side === a.side;
	}

	const rowBg = { add: 'bg-add-bg', del: 'bg-del-bg', ctx: '' };
	const sign = { add: '+', del: '-', ctx: ' ' };
</script>

<div class="space-y-4">
	{#each files as file (file.path)}
		<div class="overflow-hidden rounded-md border border-line" id={`file-${file.path}`}>
			<button
				class="sticky top-0 z-10 flex w-full items-center gap-2 border-b border-line bg-panel px-3 py-2 text-left font-mono text-xs"
				onclick={() => (collapsed[file.path] = !collapsed[file.path])}
			>
				<span class={collapsed[file.path] ? 'icon-[lucide--chevron-right]' : 'icon-[lucide--chevron-down]'}></span>
				<span class="min-w-0 flex-1 truncate">
					{#if file.status === 'renamed'}{file.oldPath} → {/if}{file.path}
				</span>
				{#if file.status !== 'modified'}<span class="rounded border border-line px-1.5 text-muted">{file.status}</span>{/if}
				<span class="text-ok">+{file.additions}</span>
				<span class="text-bad">−{file.deletions}</span>
			</button>
			{#if !collapsed[file.path]}
				{#if file.binary}
					<p class="p-3 text-muted">Binary file not shown.</p>
				{:else if file.hunks.length === 0}
					<p class="p-3 text-muted">No content changes.</p>
				{:else}
					<table class="w-full border-collapse font-mono text-xs leading-5">
						<tbody>
							{#each file.hunks as hunk, hi (hi)}
								<tr class="bg-hunk-bg text-muted">
									<td colspan="4" class="px-3 py-1">{hunk.header}</td>
								</tr>
								{#each hunk.lines as line, li (li)}
									<tr class="group {rowBg[line.kind]}">
										<td class="w-12 select-none px-2 text-right text-muted">{line.old ?? ''}</td>
										<td class="w-12 select-none px-2 text-right text-muted">{line.new ?? ''}</td>
										<td class="w-6 select-none">
											<button
												class="invisible flex size-5 items-center justify-center rounded bg-accent text-white group-hover:visible"
												title="Comment on this line"
												aria-label="Comment on this line"
												onclick={() => startComment(file.path, line)}
											>
												<span class="icon-[lucide--plus] size-3.5"></span>
											</button>
										</td>
										<td class="whitespace-pre-wrap break-all pr-3"><span class="select-none text-muted">{sign[line.kind]}</span>{line.text}</td>
									</tr>
									{#each at(file.path, line) as c (c)}
										<tr>
											<td colspan="4" class="border-y border-line bg-bg px-4 py-2 font-sans">
												<div class="flex items-start gap-2">
													<span class="rounded bg-warn/15 px-1.5 text-xs text-warn">Pending</span>
													<p class="flex-1 whitespace-pre-wrap">{c.body}</p>
													<button class="text-muted hover:text-bad" title="Remove" aria-label="Remove comment" onclick={() => (comments = comments.filter((x) => x !== c))}>
														<span class="icon-[lucide--trash-2]"></span>
													</button>
												</div>
											</td>
										</tr>
									{/each}
									{#if draft && isDraftAt(file.path, line)}
										<tr>
											<td colspan="4" class="border-y border-line bg-bg px-4 py-3 font-sans">
												<!-- svelte-ignore a11y_autofocus -->
												<textarea
													class="h-24 w-full rounded-md border border-line bg-bg p-2"
													placeholder="Leave a comment (added to your review)"
													bind:value={draft.body}
													autofocus
													onkeydown={(e) => {
														if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveDraft();
														if (e.key === 'Escape') draft = null;
													}}
												></textarea>
												<div class="mt-2 flex justify-end gap-2">
													<button class="rounded-md border border-line px-3 py-1" onclick={() => (draft = null)}>Cancel</button>
													<button class="rounded-md bg-accent px-3 py-1 text-white" onclick={saveDraft}>Add comment</button>
												</div>
											</td>
										</tr>
									{/if}
								{/each}
							{/each}
						</tbody>
					</table>
				{/if}
			{/if}
		</div>
	{/each}
</div>
