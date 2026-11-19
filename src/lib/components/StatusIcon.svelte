<!-- Icon for a check, run, job or review state. -->
<script lang="ts">
	let { state, size = 'size-4' }: { state: string | null | undefined; size?: string } = $props();

	const s = $derived((state ?? '').toUpperCase());
	const look = $derived.by(() => {
		switch (s) {
			case 'SUCCESS':
			case 'APPROVED':
			case 'COMPLETED_SUCCESS':
				return { icon: 'icon-[lucide--circle-check]', color: 'text-ok', label: 'Passed' };
			case 'FAILURE':
			case 'ERROR':
			case 'TIMED_OUT':
			case 'STARTUP_FAILURE':
			case 'CHANGES_REQUESTED':
				return { icon: 'icon-[lucide--circle-x]', color: 'text-bad', label: s === 'CHANGES_REQUESTED' ? 'Changes requested' : 'Failed' };
			case 'CANCELLED':
			case 'SKIPPED':
			case 'NEUTRAL':
			case 'STALE':
				return { icon: 'icon-[lucide--circle-slash]', color: 'text-muted', label: s.toLowerCase() };
			case 'PENDING':
			case 'EXPECTED':
			case 'QUEUED':
			case 'WAITING':
			case 'REQUESTED':
			case 'IN_PROGRESS':
			case 'REVIEW_REQUIRED':
				return { icon: 'icon-[lucide--circle-dot]', color: 'text-warn', label: 'Pending' };
			default:
				return { icon: 'icon-[lucide--circle]', color: 'text-muted', label: s ? s.toLowerCase() : 'No status' };
		}
	});
</script>

<span class="{look.icon} {look.color} {size} shrink-0" role="img" aria-label={look.label} title={look.label}></span>
