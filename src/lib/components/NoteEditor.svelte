<!-- Notes for one PR: a small rich-text editor, saved as Markdown to the PR's note
     file in GHBuddy's data folder (iCloud Drive on macOS by default) as you type. -->
<script lang="ts">
	import { errorText, notes, type Repo } from '#lib/api.js';
	import { noteBody, noteFile } from '#lib/note-file.js';
	import { ago } from '#lib/time.js';
	import { Editor } from '@tiptap/core';
	import { TaskItem, TaskList } from '@tiptap/extension-list';
	import { Placeholder } from '@tiptap/extensions';
	import { Markdown } from '@tiptap/markdown';
	import StarterKit from '@tiptap/starter-kit';
	import { onDestroy, onMount } from 'svelte';

	let {
		repo,
		number,
		title,
		url,
		fill = false,
		onsaved,
	}: {
		repo: Repo;
		number: number;
		title: string;
		url: string;
		/** Take the parent's full height (the Notes tab), the text scrolling inside. */
		fill?: boolean;
		/** After each save, with the note's Markdown. */
		onsaved?: (markdown: string) => void;
	} = $props();

	let host = $state<HTMLElement | null>(null);
	let editor = $state<Editor | null>(null);
	/** Bumped on every editor change, so toolbar states re-read. */
	let tick = $state(0);
	let status = $state<'loading' | 'saved' | 'dirty' | 'saving' | 'error'>('loading');
	let error = $state('');
	let savedAt = $state<number | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function save() {
		clearTimeout(timer);
		if (!editor || status !== 'dirty') return;
		status = 'saving';
		try {
			const markdown = editor.getMarkdown();
			await notes.save(repo, number, noteFile({ url, title }, markdown));
			status = 'saved';
			onsaved?.(markdown);
			savedAt = Date.now();
			error = '';
		} catch (e) {
			status = 'error';
			error = errorText(e);
		}
	}

	onMount(async () => {
		let initial = '';
		try {
			const note = await notes.load(repo, number);
			initial = noteBody(note.text);
			savedAt = note.updated;
		} catch (e) {
			error = errorText(e);
		}
		editor = new Editor({
			element: host!,
			extensions: [
				StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
				TaskList,
				TaskItem.configure({ nested: true }),
				Placeholder.configure({ placeholder: 'Notes for this PR: what to check, questions, follow-ups…' }),
				Markdown,
			],
			content: initial,
			contentType: 'markdown',
			editorProps: { attributes: { class: `prose-gh note-editor px-3 py-2 focus:outline-none ${fill ? 'min-h-full text-[15px]' : 'min-h-32 text-sm'}`, 'aria-label': 'PR notes' } },
			onTransaction: () => tick++,
			onUpdate: () => {
				status = 'dirty';
				clearTimeout(timer);
				timer = setTimeout(save, 600);
			},
		});
		status = error ? 'error' : 'saved';
	});

	onDestroy(() => {
		// Leaving the PR (or the app view): save what's pending.
		void save();
		editor?.destroy();
	});

	// Links: a small inline box (no window.prompt in the webview).
	let linking = $state(false);
	let linkUrl = $state('');
	function startLink() {
		linkUrl = (editor?.getAttributes('link').href as string | undefined) ?? 'https://';
		linking = true;
	}
	function applyLink(e: SubmitEvent) {
		e.preventDefault();
		const href = linkUrl.trim();
		const chain = editor?.chain().focus().extendMarkRange('link');
		if (!href || href === 'https://') chain?.unsetLink().run();
		else chain?.setLink({ href }).run();
		linking = false;
	}

	type Tool = { icon: string; label: string; run: (e: Editor) => void; active?: (e: Editor) => boolean };
	const tools: (Tool | '|')[] = [
		{ icon: 'icon-[lucide--bold]', label: 'Bold (⌘B)', run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
		{ icon: 'icon-[lucide--italic]', label: 'Italic (⌘I)', run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
		{ icon: 'icon-[lucide--strikethrough]', label: 'Strikethrough', run: (e) => e.chain().focus().toggleStrike().run(), active: (e) => e.isActive('strike') },
		{ icon: 'icon-[lucide--code]', label: 'Inline code', run: (e) => e.chain().focus().toggleCode().run(), active: (e) => e.isActive('code') },
		'|',
		{ icon: 'icon-[lucide--heading-2]', label: 'Heading', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), active: (e) => e.isActive('heading', { level: 2 }) },
		{ icon: 'icon-[lucide--heading-3]', label: 'Subheading', run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(), active: (e) => e.isActive('heading', { level: 3 }) },
		{ icon: 'icon-[lucide--list]', label: 'Bulleted list', run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
		{ icon: 'icon-[lucide--list-ordered]', label: 'Numbered list', run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
		{ icon: 'icon-[lucide--list-checks]', label: 'Checklist', run: (e) => e.chain().focus().toggleTaskList().run(), active: (e) => e.isActive('taskList') },
		{ icon: 'icon-[lucide--text-quote]', label: 'Quote', run: (e) => e.chain().focus().toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
		{ icon: 'icon-[lucide--square-code]', label: 'Code block', run: (e) => e.chain().focus().toggleCodeBlock().run(), active: (e) => e.isActive('codeBlock') },
	];

	const statusText = $derived.by(() => {
		void tick;
		switch (status) {
			case 'loading':
				return 'Loading…';
			case 'dirty':
			case 'saving':
				return 'Saving…';
			case 'error':
				return "Couldn't save";
			default:
				return savedAt ? `Saved ${ago(new Date(savedAt).toISOString())}` : 'Not saved yet';
		}
	});
</script>

<div class="flex flex-col overflow-hidden rounded-md border border-line focus-within:border-accent/60 {fill ? 'min-h-0 flex-1' : ''}">
	<div class="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-line bg-panel px-1 py-1" role="toolbar" aria-label="Formatting">
		{#each tools as t, i (i)}
			{#if t === '|'}
				<span class="mx-0.5 h-4 w-px bg-line"></span>
			{:else}
				{@const on = editor && t.active ? (void tick, t.active(editor)) : false}
				<button
					class="flex size-6 items-center justify-center rounded {on ? 'bg-bg text-accent' : 'text-muted hover:bg-bg hover:text-fg'}"
					title={t.label}
					aria-label={t.label}
					aria-pressed={on}
					disabled={!editor}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => editor && t.run(editor)}
				>
					<span class="{t.icon} size-3.5"></span>
				</button>
			{/if}
		{/each}
		<button
			class="flex size-6 items-center justify-center rounded {editor && (void tick, editor.isActive('link')) ? 'bg-bg text-accent' : 'text-muted hover:bg-bg hover:text-fg'}"
			title="Link"
			aria-label="Link"
			disabled={!editor}
			onmousedown={(e) => e.preventDefault()}
			onclick={startLink}
		>
			<span class="icon-[lucide--link] size-3.5"></span>
		</button>
	</div>
	{#if linking}
		<form class="flex gap-1 border-b border-line bg-panel px-2 py-1.5" onsubmit={applyLink}>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="min-w-0 flex-1 rounded border border-line bg-bg px-1.5 py-0.5 text-sm" bind:value={linkUrl} autofocus onkeydown={(e) => e.key === 'Escape' && (linking = false)} />
			<button class="rounded bg-accent px-2 text-sm text-white">Set</button>
			<button type="button" class="rounded border border-line px-2 text-sm" onclick={() => (linking = false)}>Cancel</button>
		</form>
	{/if}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div bind:this={host} class="overflow-y-auto {fill ? 'min-h-0 flex-1 cursor-text' : 'max-h-[50vh]'}" onclick={(e) => e.target === e.currentTarget && editor?.commands.focus('end')}></div>
	<div class="flex shrink-0 items-center gap-2 border-t border-line px-3 py-1 text-[11px] {status === 'error' ? 'text-bad' : 'text-muted'}" title={error}>
		<span>{statusText}</span>
		{#if error}<span class="truncate">· {error}</span>{/if}
	</div>
</div>
