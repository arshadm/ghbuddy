<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { onMount, type Snippet } from 'svelte';
	import { loadSettings, settings } from '#lib/settings.svelte.js';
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
		if (e.key === 'r') {
			e.preventDefault();
			requestRefresh();
		} else if (e.key === 'q' && !mac) {
			// macOS has ⌘Q in the app menu; on Linux, Ctrl+Q closes the window (and quits).
			e.preventDefault();
			void getCurrentWindow().close();
		}
	}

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
		{ href: '/actions', label: 'Actions', icon: 'icon-[lucide--play-circle]' },
		{ href: '/settings', label: 'Settings', icon: 'icon-[lucide--settings]' },
	];
	const active = (href: string) => (href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/pr') : page.url.pathname.startsWith(href));
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="flex h-full" {onclick}>
	<nav class="flex w-48 shrink-0 flex-col border-r border-line bg-panel p-2">
		<div class="mb-4 flex items-center gap-2 px-2 pt-2 font-semibold">
			<img src="/favicon.svg" alt="" class="size-6" />GHBuddy
		</div>
		{#each nav as item (item.href)}
			<a
				href={item.href}
				class="flex items-center gap-2 rounded-md px-2 py-1.5 {active(item.href) ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg'}"
			>
				<span class="{item.icon} size-4"></span>{item.label}
			</a>
		{/each}
		<div class="mt-auto flex items-center gap-2 px-2 py-2 text-xs text-muted">
			{#if session.viewer}
				<img src={session.viewer.avatarUrl} alt="" class="size-5 rounded-full" />
				<span class="truncate">{session.viewer.login}</span>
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
