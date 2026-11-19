<!-- Shown when a page fails: the error, a way back, and the stack for bug reports. -->
<script lang="ts">
	import { page } from '$app/state';
</script>

<div class="mx-auto mt-16 max-w-2xl px-6">
	<h1 class="mb-2 text-lg font-semibold">Something went wrong <span class="font-normal text-muted">({page.status})</span></h1>
	<pre class="mb-4 overflow-x-auto rounded-md border border-bad/40 bg-del-bg p-3 font-mono text-sm whitespace-pre-wrap text-bad">{page.error?.message}</pre>
	<div class="flex gap-2">
		<button class="rounded-md bg-accent px-3 py-1.5 text-white" onclick={() => history.back()}>Go back</button>
		<a href="/" class="rounded-md border border-line px-3 py-1.5">Inbox</a>
	</div>
</div>
