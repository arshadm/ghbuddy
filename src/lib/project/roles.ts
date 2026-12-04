// Which fields and Status options play which part (spec §2.2, §2.3), and
// things derived from labels and the issue tree.
import type { Issue, IterationField, Item, ParentRef, ProjectData, ProjectPrefs, Roles, SelectField } from './types';

export type Resolved = {
	sprint: IterationField | null;
	status: SelectField | null;
	roles: Roles;
	epicType: string;
	priorityPrefix: string;
};

/** Detect status roles by option name. */
export function detectRoles(status: SelectField | null): Roles {
	if (!status) return { backlog: null, todo: null, done: null };
	const find = (re: RegExp) => status.options.find((o) => re.test(o.name.trim()))?.id ?? null;
	const backlog = find(/backlog/i);
	const done = find(/^(done|complete(d)?|closed)$/i) ?? status.options.at(-1)?.id ?? null;
	const todo = find(/^(to ?do|ready|planned)$/i) ?? status.options.find((o) => o.id !== backlog && o.id !== done)?.id ?? null;
	return { backlog, todo, done };
}

/** The fields and roles to use: the saved choices where they still exist, else detected. */
export function resolve(p: ProjectData, prefs: ProjectPrefs = {}): Resolved {
	const iterations = p.fields.filter((f): f is IterationField => f.kind === 'iteration');
	const selects = p.fields.filter((f): f is SelectField => f.kind === 'singleSelect');
	const sprint = iterations.find((f) => f.id === prefs.sprintFieldId) ?? iterations[0] ?? null;
	const status = selects.find((f) => f.id === prefs.statusFieldId) ?? selects.find((f) => f.name.toLowerCase() === 'status') ?? null;
	const detected = detectRoles(status);
	const valid = (id: string | null | undefined) => (id && status?.options.some((o) => o.id === id) ? id : undefined);
	const r = prefs.roles ?? {};
	const roles: Roles = {
		backlog: r.backlog === null ? null : (valid(r.backlog) ?? detected.backlog),
		todo: valid(r.todo) ?? detected.todo,
		done: valid(r.done) ?? detected.done,
	};
	return { sprint, status, roles, epicType: prefs.epicType || 'Epic', priorityPrefix: prefs.priorityPrefix || 'priority/' };
}

/** The priority from a "priority/…" label, or null. */
export function priorityOf(issue: Issue, prefix: string): string | null {
	const l = issue.labels.find((l) => l.name.toLowerCase().startsWith(prefix.toLowerCase()));
	return l ? l.name.slice(prefix.length) : null;
}

const RANK = ['critical', 'urgent', 'high', 'medium', 'low'];
/** Order priorities: known ones first (critical › … › low), then alphabetical, then none. */
export function comparePriority(a: string | null, b: string | null): number {
	const key = (p: string | null): [number, number, string] => {
		if (p === null) return [2, 0, ''];
		const i = RANK.indexOf(p.toLowerCase());
		return i >= 0 ? [0, i, ''] : [1, 0, p.toLowerCase()];
	};
	const [x, y] = [key(a), key(b)];
	return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);
}

/** The issue's top-most ancestor of the epic type (in the project, or a parent outside it). */
export function epicOf(issue: Issue, byIssue: Map<string, Item>, epicType: string): Item | ParentRef | null {
	let found: Item | ParentRef | null = null;
	const seen = new Set<string>();
	let cur: Issue | null = issue;
	while (cur?.parent && !seen.has(cur.id)) {
		seen.add(cur.id);
		const inProject = byIssue.get(cur.parent.id);
		const type = inProject ? inProject.issue.issueType : cur.parent.issueType;
		if (type?.name === epicType) found = inProject ?? cur.parent;
		cur = inProject?.issue ?? null;
	}
	return found;
}

/** Item by issue id. */
export const indexByIssue = (items: Item[]) => new Map(items.map((i) => [i.issue.id, i]));
