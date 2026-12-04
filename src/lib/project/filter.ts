// Filters (spec §4.6): which issues match the filter bar, the choices it offers,
// and a note on moves that carried sub-issues the filter hides.
import type { Plan } from './plan';
import { comparePriority, priorityOf } from './roles';
import type { Filters, Item, ProjectData } from './types';

export function isActive(f: Filters | undefined): boolean {
	return !!f && (!!f.q?.trim() || !!f.types?.length || !!f.labels?.length || !!f.assignee || !!f.priorities?.length);
}

/** A matcher for the filters, or null when nothing is filtered. `me` is the viewer's login. */
export function matcher(f: Filters | undefined, opts: { me: string | null; priorityPrefix: string }): ((item: Item) => boolean) | null {
	if (!f || !isActive(f)) return null;
	const q = f.q?.trim().toLowerCase() ?? '';
	const num = /^#?(\d+)$/.exec(q)?.[1];
	const words = num ? [] : q.split(/\s+/).filter(Boolean);
	const types = f.types?.length ? new Set(f.types) : null;
	const labels = f.labels ?? [];
	const priorities = f.priorities?.length ? new Set(f.priorities) : null;
	return (item) => {
		const i = item.issue;
		if (num && String(i.number) !== num) return false;
		if (words.length) {
			const t = i.title.toLowerCase();
			if (!words.every((w) => t.includes(w))) return false;
		}
		if (types && !types.has(i.issueType?.name ?? '')) return false;
		if (labels.length && !labels.every((l) => i.labels.some((x) => x.name === l))) return false;
		if (f.assignee) {
			if (f.assignee === 'none' ? i.assignees.length > 0 : !i.assignees.some((a) => a.login === (f.assignee === 'me' ? opts.me : f.assignee))) return false;
		}
		if (priorities && !priorities.has(priorityOf(i, opts.priorityPrefix) ?? '')) return false;
		return true;
	};
}

export type FilterChoices = {
	types: string[];
	/** Label names grouped by prefix ("area/"), "Other" last; priority labels excluded. */
	labels: [string, string[]][];
	people: { login: string; avatarUrl: string }[];
	priorities: string[];
};

/** What the bar offers: the values found in the project's issues. */
export function choices(data: ProjectData, priorityPrefix: string): FilterChoices {
	const types = new Set<string>();
	const labels = new Set<string>();
	const people = new Map<string, string>();
	const priorities = new Set<string>();
	const pre = priorityPrefix.toLowerCase();
	for (const { issue } of data.items) {
		if (issue.issueType) types.add(issue.issueType.name);
		for (const l of issue.labels) if (!pre || !l.name.toLowerCase().startsWith(pre)) labels.add(l.name);
		for (const a of issue.assignees) people.set(a.login, a.avatarUrl);
		const p = priorityOf(issue, priorityPrefix);
		if (p) priorities.add(p);
	}
	const groups = new Map<string, string[]>();
	for (const l of [...labels].sort()) {
		const g = l.includes('/') ? `${l.split('/')[0]}/` : 'Other';
		groups.set(g, [...(groups.get(g) ?? []), l]);
	}
	return {
		types: [...types].sort(),
		labels: [...groups].sort(([a], [b]) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b))),
		people: [...people].sort(([a], [b]) => a.localeCompare(b)).map(([login, avatarUrl]) => ({ login, avatarUrl })),
		priorities: [...priorities].sort(comparePriority),
	};
}

/** Say in a plan's summary when it moves issues the filter hides (spec §4.6). */
export function noteHidden(plan: Plan, data: ProjectData, match: ((item: Item) => boolean) | null): Plan {
	if (!match) return plan;
	const ids = new Set(plan.steps.flatMap((s) => ('itemId' in s.op && s.op.op !== 'position' ? [s.op.itemId] : [])));
	const hidden = data.items.filter((i) => ids.has(i.id) && !match(i)).length;
	if (!hidden) return plan;
	return { ...plan, summary: `${plan.summary} (${hidden} hidden by the filter)` };
}
