// Sprint dates (spec §2.4). Dates are "YYYY-MM-DD" strings in the user's local
// calendar; arithmetic is done on UTC midnights so time zones and DST can't shift a day.
import type { Iteration } from './types';

/** Today in the local calendar, as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const utc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const DAY = 86_400_000;

export function addDays(d: string, n: number): string {
	return new Date(utc(d) + n * DAY).toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY);

/** The iteration's last day (inclusive). */
export const lastDay = (it: Iteration) => addDays(it.startDate, it.duration - 1);
export const covers = (it: Iteration, today: string) => it.startDate <= today && today < addDays(it.startDate, it.duration);

export type SprintGroups = { current: Iteration | null; upcoming: Iteration[]; past: Iteration[] };

/** Current, upcoming (by date) and past (newest first) sprints. */
export function classifySprints(iterations: Iteration[], today: string): SprintGroups {
	const sorted = [...iterations].sort((a, b) => a.startDate.localeCompare(b.startDate));
	let current: Iteration | null = null;
	const upcoming: Iteration[] = [];
	const past: Iteration[] = [];
	for (const it of sorted) {
		if (it.completed || lastDay(it) < today) past.push(it);
		else if (covers(it, today) && !current) current = it;
		else if (it.startDate > today) upcoming.push(it);
		else past.push(it); // a second iteration overlapping today: treat as past
	}
	return { current, upcoming, past: past.reverse() };
}

/** The sprint the board shows: the saved one if it still exists, else current,
 *  else next upcoming, else the most recent past. */
export function boardSprint(iterations: Iteration[], today: string, saved?: string | null): Iteration | null {
	if (saved) {
		const it = iterations.find((i) => i.id === saved);
		if (it) return it;
	}
	const g = classifySprints(iterations, today);
	return g.current ?? g.upcoming[0] ?? g.past[0] ?? null;
}

const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(utc(d)).toLocaleDateString(undefined, { ...o, timeZone: 'UTC' });
/** "13 Dec": day first in every locale, so ranges read "7–13 Dec". */
const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${fmt(d, { month: 'short' })}`;

/** "7–13 Dec", "28 Dec–3 Jan". */
export function sprintRange(it: Iteration): string {
	const end = lastDay(it);
	const sameMonth = it.startDate.slice(0, 7) === end.slice(0, 7);
	return `${sameMonth ? Number(it.startDate.slice(8, 10)) : dayMonth(it.startDate)}–${dayMonth(end)}`;
}

/** "ends in 4 days", "ends today", "starts Mon 7 Dec", "ended 3 days ago". */
export function sprintWhen(it: Iteration, today: string): string {
	const end = lastDay(it);
	if (it.startDate > today) {
		return `starts ${fmt(it.startDate, { weekday: 'short' })} ${dayMonth(it.startDate)}`;
	}
	const left = daysBetween(today, end);
	if (left > 1) return `ends in ${left} days`;
	if (left === 1) return 'ends tomorrow';
	if (left === 0) return 'ends today';
	return `ended ${-left === 1 ? 'yesterday' : `${-left} days ago`}`;
}

/** The sprint "New sprint" adds (mirrors `next_sprint` in src-tauri/src/projects.rs):
 *  after the last, the same length, its number counted on; "Sprint 1" from today if none. */
export function nextSprint(iterations: Iteration[], duration: number, today: string): Omit<Iteration, 'id' | 'completed'> {
	const last = [...iterations].sort((a, b) => a.startDate.localeCompare(b.startDate)).at(-1);
	if (!last) return { title: 'Sprint 1', startDate: today, duration: Math.max(1, duration) };
	const m = /^(.*?)(\d+)$/.exec(last.title);
	return { title: m ? `${m[1]}${Number(m[2]) + 1}` : `Sprint ${iterations.length + 1}`, startDate: addDays(last.startDate, last.duration), duration: last.duration };
}
