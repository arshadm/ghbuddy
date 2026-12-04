// Creating issues (spec §4.4): defaults for the quick-create row, and the field
// ops that put a new item where it was created.
import { issues, parseRepo, type RepoMeta } from '#lib/api.js';
import { restore, type Ctx, type Plan } from './plan';
import { sectionOf, type SectionKey } from './tree';
import type { Item, ProjectData, Step } from './types';

/** The repositories the project's issues come from, most used first. */
export function projectRepos(data: ProjectData): { repo: string; repoId: string; count: number }[] {
	const by = new Map<string, { repo: string; repoId: string; count: number }>();
	for (const i of data.items) {
		const r = by.get(i.issue.repo) ?? { repo: i.issue.repo, repoId: i.issue.repoId, count: 0 };
		r.count++;
		by.set(i.issue.repo, r);
	}
	return [...by.values()].sort((a, b) => b.count - a.count || a.repo.localeCompare(b.repo));
}

/** Where new issues go: the project's setting, else its most used repository. */
export function defaultRepo(data: ProjectData, saved?: string): { repo: string; repoId: string } | null {
	const repos = projectRepos(data);
	return repos.find((r) => r.repo === saved) ?? repos[0] ?? null;
}

/** Task for a sub-issue, Feature at top level (else the first type). */
export function defaultType(types: { id: string; name: string }[], sub: boolean): string | null {
	const want = sub ? 'task' : 'feature';
	return (types.find((t) => t.name.toLowerCase() === want) ?? types[0])?.id ?? null;
}

const metaCache = new Map<string, Promise<RepoMeta>>();
/** A repository's labels, types and people, fetched once per session. */
export function repoMeta(repo: string): Promise<RepoMeta> {
	let p = metaCache.get(repo);
	if (!p) {
		p = issues.repoMeta(parseRepo(repo));
		p.catch(() => metaCache.delete(repo));
		metaCache.set(repo, p);
	}
	return p;
}

/** The section new sub-issues of `parentId` go in: the parent's own. */
export function parentSection(ctx: Ctx, parentId: string): SectionKey {
	const p = ctx.data.items.find((i) => i.issue.id === parentId);
	const s = ctx.r.sprint;
	return p && s ? sectionOf(p, s.id, new Set(s.iterations.map((i) => i.id))) : 'backlog';
}

/** Put a newly created item where it was created (spec §4.4 step 3–4): its sprint, Status
 *  todo in a sprint or backlog in the backlog, and (top level) before the section's first issue. */
export function planNewItem(ctx: Ctx, item: Item, section: SectionKey): Plan {
	const { sprint, status, roles } = ctx.r;
	const steps: Step[] = [];
	if (sprint && section !== 'backlog') {
		const iterationId = section.slice('sprint:'.length);
		if (item.values[sprint.id] !== iterationId) steps.push({ op: { op: 'setSprint', itemId: item.id, fieldId: sprint.id, iterationId }, undo: restore(item, sprint.id, 'sprint') });
	}
	const want = section === 'backlog' ? roles.backlog : roles.todo;
	if (status && want && item.values[status.id] !== want) steps.push({ op: { op: 'setStatus', itemId: item.id, fieldId: status.id, optionId: want }, undo: restore(item, status.id, 'status') });
	if (!item.issue.parent && sprint) {
		const ids = new Set(sprint.iterations.map((i) => i.id));
		const others = ctx.data.items.filter((i) => i.id !== item.id);
		// Before the section's first issue at any depth: its tree is ordered by that.
		const first = others.findIndex((i) => sectionOf(i, sprint.id, ids) === section);
		if (first >= 0) {
			const afterId = first > 0 ? others[first - 1].id : null;
			const before = ctx.data.items[ctx.data.items.indexOf(item) - 1]?.id ?? null;
			if (afterId !== before) steps.push({ op: { op: 'position', itemId: item.id, afterId }, undo: { op: 'position', itemId: item.id, afterId: before } });
		}
	}
	return { steps, summary: `Created #${item.issue.number}` };
}

/** The project with a new item added (last), and its parent's sub-issues updated. */
export function withNewItem(data: ProjectData, item: Item): ProjectData {
	const parentId = item.issue.parent?.id;
	const items = data.items.map((i) =>
		i.issue.id === parentId && !i.issue.subIssues.includes(item.issue.id)
			? { ...i, issue: { ...i.issue, subIssues: [...i.issue.subIssues, item.issue.id], subTotal: i.issue.subTotal + 1 } }
			: i,
	);
	return { ...data, items: items.some((i) => i.id === item.id) ? items : [...items, item] };
}
