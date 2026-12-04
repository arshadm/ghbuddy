<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { onMount, type Snippet } from 'svelte';
	import { loadSettings, saveSetting, settings } from '#lib/settings.svelte.js';
	import { checkAuth, session } from '#lib/session.svelte.js';
	import { requestRefresh } from '#lib/refresh.svelte.js';
	import { applyTheme } from '#lib/theme.js';

	let { children }: { children: Snippet } = $props();

	const mac = navigator.userAgent.includes('Mac');

	onMount(async () => {
		await loadSettings();
		await checkAuth();
	});

	$effect(() => applyTheme(settings.theme));

	function onkeydown(e: KeyboardEvent) {
		const mod = mac ? e.metaKey : e.ctrlKey;
		if (!mod) return;
		if (e.key === 'b') {
			// In text (the notes editor, inputs) ⌘B is bold, not the sidebar.
			if ((e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]')) return;
			e.preventDefault();
			toggleNav();
		} else if (e.key === 'r') {
			e.preventDefault();
			requestRefresh();
		} else if (e.key === 'q' && !mac) {
			// macOS has ⌘Q in the app menu; on Linux, Ctrl+Q closes the window (and quits).
			e.preventDefault();
			void getCurrentWindow().close();
		}
	}

	function toggleNav() {
		void saveSetting('navCollapsed', !settings.navCollapsed);
	}
	const navShortcut = mac ? '⌘B' : 'Ctrl+B';

	// External links (PR bodies, "Open on GitHub") open in the system browser.
	function onclick(e: MouseEvent) {
		const a = (e.target as HTMLElement | null)?.closest('a');
		const href = a?.getAttribute('href');
		if (href && /^https?:\/\//.test(href)) {
			e.preventDefault();
			void openUrl(href);
		}
	}

	const nav = [
		{ href: '/', label: 'Inbox', icon: 'icon-[lucide--inbox]' },
		{ href: '/issues', label: 'Issues', icon: 'icon-[lucide--square-kanban]' },
		{ href: '/actions', label: 'Actions', icon: 'icon-[lucide--play-circle]' },
		{ href: '/settings', label: 'Settings', icon: 'icon-[lucide--settings]' },
	];
	const active = (href: string) => (href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/pr') : page.url.pathname.startsWith(href));
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="flex h-full" {onclick}>
	<nav class="flex shrink-0 flex-col border-r border-line bg-panel p-2 transition-[width] duration-150 {settings.navCollapsed ? 'w-12' : 'w-48'}" aria-label="Main">
		<div class="mb-4 flex items-center gap-2 pt-2 font-semibold {settings.navCollapsed ? 'justify-center' : 'px-1'}">
			<button
				class="flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-bg hover:text-fg"
				title="{settings.navCollapsed ? 'Expand' : 'Collapse'} sidebar ({navShortcut})"
				aria-label="{settings.navCollapsed ? 'Expand' : 'Collapse'} sidebar"
				aria-expanded={!settings.navCollapsed}
				onclick={toggleNav}
			>
				<span class="{settings.navCollapsed ? 'icon-[lucide--panel-left-open]' : 'icon-[lucide--panel-left-close]'} size-4"></span>
			</button>
			{#if !settings.navCollapsed}
				<img src="/favicon.svg" alt="" class="size-6 shrink-0" />
				<span class="truncate">GHBuddy</span>
			{/if}
		</div>
		{#each nav as item (item.href)}
			<a
				href={item.href}
				title={settings.navCollapsed ? item.label : undefined}
				aria-label={settings.navCollapsed ? item.label : undefined}
				class="flex items-center gap-2 rounded-md py-1.5 {settings.navCollapsed ? 'justify-center' : 'px-2'} {active(item.href) ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg'}"
			>
				<span class="{item.icon} size-4 shrink-0"></span>
				{#if !settings.navCollapsed}<span class="truncate">{item.label}</span>{/if}
			</a>
		{/each}
		<div class="mt-auto flex flex-col gap-1">
			{#if session.viewer}
				<div class="flex items-center gap-2 py-2 text-xs text-muted {settings.navCollapsed ? 'justify-center' : 'px-2'}" title={session.viewer.login}>
					<img src={session.viewer.avatarUrl} alt="" class="size-5 shrink-0 rounded-full" />
					{#if !settings.navCollapsed}<span class="truncate">{session.viewer.login}</span>{/if}
				</div>
			{/if}
		</div>
	</nav>

	<main class="min-w-0 flex-1 overflow-y-auto">
		{#if session.checking && !session.viewer}
			<div class="flex h-full items-center justify-center text-muted">Connecting to GitHub…</div>
		{:else if !session.viewer && !page.url.pathname.startsWith('/settings')}
			<div class="mx-auto mt-24 max-w-md rounded-lg border border-line p-6">
				<h1 class="mb-2 text-lg font-semibold">Sign in with the GitHub CLI</h1>
				<p class="mb-3 text-muted">GHBuddy uses your <code>gh</code> login. In a terminal, run:</p>
				<pre class="mb-3 rounded-md bg-panel p-2 font-mono">gh auth login</pre>
				<p class="mb-4 text-sm text-bad">{session.error}</p>
				<div class="flex gap-2">
					<button class="rounded-md bg-accent px-3 py-1.5 text-white" onclick={checkAuth}>Try again</button>
					<a href="/settings" class="rounded-md border border-line px-3 py-1.5">Settings</a>
				</div>
			</div>
		{:else}
			{@render children()}
		{/if}
	</main>
</div>
