const units: [Intl.RelativeTimeFormatUnit, number][] = [
	['year', 365 * 24 * 3600],
	['month', 30 * 24 * 3600],
	['week', 7 * 24 * 3600],
	['day', 24 * 3600],
	['hour', 3600],
	['minute', 60],
];
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** "3 hours ago", "yesterday"… */
export function ago(iso: string, now = Date.now()): string {
	const secs = (new Date(iso).getTime() - now) / 1000;
	for (const [unit, size] of units) {
		if (Math.abs(secs) >= size) return rtf.format(Math.round(secs / size), unit);
	}
	return 'just now';
}

/** "4m 12s" between two timestamps. */
export function duration(from: string | null, to: string | null): string {
	if (!from) return '';
	const s = Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 1000));
	return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}
