<script lang="ts">
	import ProjectSettings from '#lib/components/issues/ProjectSettings.svelte';
	import { claude, errorText, gh, notes, type NotesLocation } from '#lib/api.js';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { checkAuth, session } from '#lib/session.svelte.js';
	import { saveSetting, settings, type Theme } from '#lib/settings.svelte.js';

	let ghPath = $state(settings.ghPath);
	let claudePath = $state(settings.claudePath);
	let claudeModel = $state(settings.claudeModel);
	let claudeStatus = $state('');

	// Where per-PR notes are kept.
	let notesLoc = $state<NotesLocation | null>(null);
	let notesDir = $state('');
	let notesError = $state('');
	notes.location().then((l) => ((notesLoc = l), (notesDir = l.isDefault ? '' : l.dir))).catch((e) => (notesError = errorText(e)));
	async function setNotesDir(dir: string | null) {
		notesError = '';
		try {
			notesLoc = await notes.setLocation(dir);
			notesDir = notesLoc.isDefault ? '' : notesLoc.dir;
		} catch (e) {
			notesError = errorText(e);
		}
	}

	// Monitored owners: the viewer and their orgs are offered; others can be typed in.
	let known = $state<string[]>([]);
	let ownerInput = $state('');
	let ownerError = $state('');
	$effect(() => {
		if (session.viewer) gh.owners().then((o) => (known = o)).catch(() => {});
	});
	const offered = $derived([...new Set([...known, ...settings.owners])]);
	const isOn = (o: string) => settings.owners.some((x) => x.toLowerCase() === o.toLowerCase());

	function setOwners(list: string[]) {
		void saveSetting('owners', list);
	}
	function toggle(o: string) {
		setOwners(isOn(o) ? settings.owners.filter((x) => x.toLowerCase() !== o.toLowerCase()) : [...settings.owners, o]);
	}
	function addOwner(e: SubmitEvent) {
		e.preventDefault();
		const o = ownerInput.trim().replace(/^@/, '');
		if (!o) return;
		if (!/^[A-Za-z0-9-]+$/.test(o)) {
			ownerError = `"${o}" isn't a GitHub user or org name.`;
			return;
		}
		ownerError = '';
		if (!isOn(o)) setOwners([...settings.owners, o]);
		ownerInput = '';
	}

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
		<h2 class="mb-2 font-semibold">Monitored owners</h2>
		<p class="mb-2 text-sm text-muted">
			The inbox and the Actions repo list only show repositories owned by the users and orgs ticked here.
			{#if settings.owners.length === 0}<b>None ticked: everything is shown.</b>{/if}
		</p>
		<details class="group mb-2 rounded-md border border-line">
			<summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 select-none [&::-webkit-details-marker]:hidden">
				<span class="icon-[lucide--chevron-right] size-4 transition-transform group-open:rotate-90"></span>
				<span class="font-medium">{settings.owners.length ? `${settings.owners.length} of ${offered.length} selected` : 'All owners'}</span>
				{#if settings.owners.length}
					<span class="min-w-0 flex-1 truncate font-mono text-xs text-muted">{settings.owners.join(', ')}</span>
				{/if}
			</summary>
			<ul class="max-h-80 divide-y divide-line overflow-y-auto border-t border-line">
				{#each offered as o (o)}
					<li>
						<label class="flex items-center gap-2 px-3 py-1.5">
							<input type="checkbox" checked={isOn(o)} onchange={() => toggle(o)} />
							<span class="font-mono">{o}</span>
							{#if o === session.viewer?.login}<span class="text-xs text-muted">(you)</span>{/if}
							{#if !known.some((k) => k.toLowerCase() === o.toLowerCase())}<span class="text-xs text-muted">(added)</span>{/if}
						</label>
					</li>
				{:else}
					<li class="px-3 py-1.5 text-muted">Loading your orgs…</li>
				{/each}
			</ul>
		</details>
		<form class="flex gap-2" onsubmit={addOwner}>
			<input class="flex-1 rounded-md border border-line bg-bg px-2 py-1 font-mono" placeholder="Another user or org" bind:value={ownerInput} />
			<button class="rounded-md border border-line px-3 py-1">Add</button>
			{#if settings.owners.length}
				<button type="button" class="rounded-md border border-line px-3 py-1" onclick={() => setOwners([])}>Show all</button>
			{/if}
		</form>
		{#if ownerError}<p class="mt-1 text-sm text-bad">{ownerError}</p>{/if}
	</section>

	<section>
		<h2 class="mb-2 font-semibold">Projects</h2>
		<p class="mb-2 text-sm text-muted">The GitHub Projects the Issues page plans with: tick a project to show it there.</p>
		<ProjectSettings />
	</section>

	<section>
		<h2 class="mb-2 font-semibold">Notes</h2>
		<p class="mb-2 text-sm text-muted">
			Each PR's notes are a Markdown file in <code>notes/&lt;owner&gt;/&lt;repo&gt;/&lt;number&gt;.md</code> inside this folder.
			By default it's in iCloud Drive on macOS (synced and backed up), like xivly's library, and in Documents elsewhere.
		</p>
		{#if notesLoc}
			<p class="mb-2 flex items-center gap-2 text-sm">
				<span class="{notesLoc.icloud ? 'icon-[lucide--cloud]' : 'icon-[lucide--folder]'} size-4 text-muted"></span>
				<code class="min-w-0 truncate" title={notesLoc.dir}>{notesLoc.dir}</code>
				{#if notesLoc.icloud}<span class="shrink-0 rounded bg-ok/15 px-1.5 text-xs text-ok">iCloud</span>{/if}
			</p>
		{/if}
		<label class="block text-sm" for="notes-dir">Folder (leave empty for the default)</label>
		<div class="mt-1 flex gap-2">
			<input id="notes-dir" class="flex-1 rounded-md border border-line bg-bg px-2 py-1 font-mono" placeholder={notesLoc?.defaultDir ?? ''} bind:value={notesDir} />
			<button class="rounded-md bg-accent px-3 py-1 text-white" onclick={() => setNotesDir(notesDir)}>Save</button>
		</div>
		<p class="mt-1 text-xs text-muted">Changing it doesn't move existing notes; copy the <code>notes</code> folder over if you want them.</p>
		{#if notesError}<p class="mt-1 text-sm text-bad">{notesError}</p>{/if}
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
