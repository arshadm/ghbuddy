<script lang="ts">
	import { claude, errorText } from '#lib/api.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { checkAuth, session } from '#lib/session.svelte.js';
	import { saveSetting, settings, type Theme } from '#lib/settings.svelte.js';

	let ghPath = $state(settings.ghPath);
	let claudePath = $state(settings.claudePath);
	let claudeModel = $state(settings.claudeModel);
	let claudeStatus = $state('');

	async function saveGh() {
		await saveSetting('ghPath', ghPath.trim());
		await checkAuth();
	}

	async function testClaude() {
		await saveSetting('claudePath', claudePath.trim());
		await saveSetting('claudeModel', claudeModel.trim());
		claudeStatus = 'Checking…';
		try {
			const info = await claude.locate(settings.claudePath);
			claudeStatus = `Found ${info.path} (${info.version})`;
		} catch (e) {
			claudeStatus = errorText(e);
		}
	}
</script>

<PageHeader title="Settings" />

<div class="mx-auto max-w-2xl space-y-8 px-6 py-6">
	<section>
		<h2 class="mb-2 font-semibold">GitHub</h2>
		<p class="mb-2 text-sm text-muted">
			{#if session.viewer}Signed in as <b>{session.viewer.login}</b> through <code>gh</code>.{:else}<span class="text-bad">{session.error}</span>{/if}
		</p>
		<label class="block text-sm" for="gh-path">Path to <code>gh</code> (leave empty to find it)</label>
		<div class="mt-1 flex gap-2">
			<input id="gh-path" class="flex-1 rounded-md border border-line bg-bg px-2 py-1 font-mono" placeholder="/opt/homebrew/bin/gh" bind:value={ghPath} />
			<button class="rounded-md bg-accent px-3 py-1 text-white" onclick={saveGh}>Save & check</button>
		</div>
	</section>

	<section>
		<h2 class="mb-2 font-semibold">Claude</h2>
		<p class="mb-2 text-sm text-muted">Reviews run through Claude Code (<code>claude</code>) with your own login. Claude gets the PR's description and diff only, with no tools.</p>
		<label class="block text-sm" for="claude-path">Path to <code>claude</code> (leave empty to find it)</label>
		<input id="claude-path" class="mt-1 mb-2 w-full rounded-md border border-line bg-bg px-2 py-1 font-mono" placeholder="~/.local/bin/claude" bind:value={claudePath} />
		<label class="block text-sm" for="claude-model">Model (leave empty for Claude Code's default)</label>
		<input id="claude-model" class="mt-1 mb-2 w-full rounded-md border border-line bg-bg px-2 py-1 font-mono" placeholder="opus, sonnet, or a model id" bind:value={claudeModel} />
		<button class="rounded-md bg-accent px-3 py-1 text-white" onclick={testClaude}>Save & check</button>
		{#if claudeStatus}<p class="mt-2 text-sm text-muted">{claudeStatus}</p>{/if}
	</section>

	<section>
		<h2 class="mb-2 font-semibold">Appearance</h2>
		<div class="flex gap-4">
			{#each ['system', 'light', 'dark'] as t (t)}
				<label class="flex items-center gap-1.5">
					<input type="radio" name="theme" value={t} checked={settings.theme === t} onchange={() => saveSetting('theme', t as Theme)} />
					{t[0].toUpperCase() + t.slice(1)}
				</label>
			{/each}
		</div>
	</section>
</div>
