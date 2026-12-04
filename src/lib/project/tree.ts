// The Sprints view's sections and their issue trees (spec §4.1, D3).
//
// Each section (a sprint, or the backlog) shows the issues planned in it as
// trees by sub-issue. An ancestor planned elsewhere, hidden, or outside the
// project is drawn as a faded "ghost" so the child keeps its context.
import { classifySprints } from './sprints';
import type { Iteration, Item, ParentRef } from './types';

export type SectionKey = 'backlog' | `sprint:${string}`;
export type SectionGroup = 'current' | 'upcoming' | 'backlog' | 'past';

/** Why a row is a ghost: planned in another section, hidden here, or not in the project. */
/** Why a row is faded: planned elsewhere, hidden here (closed, or not matching the filter), or not in the project. */
export type Ghost = { section: SectionKey } | { hidden: 'closed' | 'filtered' } | { outside: true };

export type Row = {
	/** Unique within the section (also the collapse key's row part). */
	key: string;
	/** The issue id. */
	id: string;
	item: Item | null;
	/** For a ghost parent outside the project. */
	ref: ParentRef | null;
	ghost: Ghost | null;
	depth: number;
	hasChildren: boolean;
	collapsed: boolean;
};

export type Section = {
	key: SectionKey;
	group: SectionGroup;
	iteration: Iteration | null;
	rows: Row[];
	/** Issues planned here (ghosts excluded), shown or not. */
	planned: number;
	closed: number;
	/** Planned issues shown (differs from `planned` when filtered or closed are hidden). */
	shown: number;
};

export type TreeInput = {
	items: Item[];
	sprintFieldId: string | null;
	iterations: Iteration[];
	today: string;
	showClosed: boolean;
	/** Filter (spec §4.6); ancestors of matches become ghosts. */
	match?: (item: Item) => boolean;
	/** Collapsed keys: "row:<issueId>@<section>". */
	collapsed: Set<string>;
};

export const rowCollapseKey = (issueId: string, section: SectionKey) => `row:${issueId}@${section}`;

/** The section an item is planned in (unknown iterations count as backlog). */
export function sectionOf(item: Item, sprintFieldId: string | null, iterationIds: Set<string>): SectionKey {
	const it = sprintFieldId ? item.values[sprintFieldId] : undefined;
	return it && iterationIds.has(it) ? `sprint:${it}` : 'backlog';
}

const isClosed = (i: Item) => i.issue.state === 'CLOSED';

export function buildSections(input: TreeInput): Section[] {
	const { items, sprintFieldId, iterations, today, showClosed, match, collapsed } = input;
	const iterationIds = new Set(iterations.map((i) => i.id));
	const byIssue = new Map(items.map((i) => [i.issue.id, i]));
	const position = new Map(items.map((i, n) => [i.issue.id, n]));
	const where = new Map(items.map((i) => [i.issue.id, sectionOf(i, sprintFieldId, iterationIds)]));

	const groups = classifySprints(iterations, today);
	const order: { key: SectionKey; group: SectionGroup; iteration: Iteration | null }[] = [
		...(groups.current ? [{ key: `sprint:${groups.current.id}` as SectionKey, group: 'current' as const, iteration: groups.current }] : []),
		...groups.upcoming.map((it) => ({ key: `sprint:${it.id}` as SectionKey, group: 'upcoming' as const, iteration: it })),
		{ key: 'backlog', group: 'backlog', iteration: null },
		...groups.past.map((it) => ({ key: `sprint:${it.id}` as SectionKey, group: 'past' as const, iteration: it })),
	];

	const members = new Map<SectionKey, Item[]>(order.map((s) => [s.key, []]));
	for (const i of items) members.get(where.get(i.issue.id)!)?.push(i);

	return order.map(({ key, group, iteration }) => {
		const planned = members.get(key)!;
		const visible = (i: Item) => (key !== 'backlog' || showClosed || !isClosed(i)) && (!match || match(i));
		const real = new Set(planned.filter(visible).map((i) => i.issue.id));

		// Nodes: the real rows and all their ancestors (as ghosts when not real here).
		type Node = { id: string; item: Item | null; ref: ParentRef | null; parent: string | null; children: string[] };
		const nodes = new Map<string, Node>();
		const add = (id: string, item: Item | null, ref: ParentRef | null) => {
			if (nodes.has(id)) return false;
			const parent = item?.issue.parent?.id ?? null;
			nodes.set(id, { id, item, ref, parent, children: [] });
			return true;
		};
		for (const id of real) {
			let item: Item | undefined = byIssue.get(id)!;
			if (!add(id, item, null)) continue;
			// Walk up; stop at a node already added (its ancestors are in too) or a cycle.
			while (item?.issue.parent) {
				const p: ParentRef = item.issue.parent;
				const pItem = byIssue.get(p.id);
				if (!add(p.id, pItem ?? null, pItem ? null : p)) break;
				item = pItem;
			}
		}
		for (const n of nodes.values()) if (n.parent && nodes.has(n.parent)) nodes.get(n.parent)!.children.push(n.id);

		// Ordering: sub-issues by the parent's GitHub order, then project order;
		// roots by project order, ghost roots where their first real descendant is.
		const pos = (id: string) => position.get(id) ?? Number.MAX_SAFE_INTEGER;
		const firstReal = new Map<string, number>();
		const rank = (id: string): number => {
			const hit = firstReal.get(id);
			if (hit !== undefined) return hit;
			firstReal.set(id, Number.MAX_SAFE_INTEGER); // cycle guard
			const n = nodes.get(id)!;
			const r = Math.min(real.has(id) ? pos(id) : Number.MAX_SAFE_INTEGER, ...n.children.map(rank));
			firstReal.set(id, r);
			return r;
		};
		for (const n of nodes.values()) {
			const subOrder = new Map((n.item?.issue.subIssues ?? []).map((id, k) => [id, k]));
			n.children.sort((a, b) => (subOrder.get(a) ?? 1e9) - (subOrder.get(b) ?? 1e9) || pos(a) - pos(b));
		}
		const roots = [...nodes.values()].filter((n) => !n.parent || !nodes.has(n.parent)).map((n) => n.id);
		roots.sort((a, b) => (real.has(a) ? pos(a) : rank(a)) - (real.has(b) ? pos(b) : rank(b)));

		const rows: Row[] = [];
		const seen = new Set<string>();
		/** Emit rows depth-first; under a collapsed row, only mark nodes seen. */
		const walk = (id: string, depth: number, emit = true) => {
			if (seen.has(id)) return;
			seen.add(id);
			if (!emit) {
				for (const c of nodes.get(id)!.children) walk(c, depth + 1, false);
				return;
			}
			const n = nodes.get(id)!;
			const ck = rowCollapseKey(id, key);
			const isCollapsed = n.children.length > 0 && collapsed.has(ck);
			let ghost: Ghost | null = null;
			if (!real.has(id)) {
				if (!n.item) ghost = { outside: true };
				else if (where.get(id) !== key) ghost = { section: where.get(id)! };
				else ghost = { hidden: isClosed(n.item) && key === 'backlog' && !showClosed ? 'closed' : 'filtered' };
			}
			rows.push({ key: id, id, item: n.item, ref: n.ref, ghost, depth, hasChildren: n.children.length > 0, collapsed: isCollapsed });
			for (const c of n.children) walk(c, depth + 1, !isCollapsed);
		};
		for (const r of roots) walk(r, 0);
		for (const id of nodes.keys()) walk(id, 0); // only nodes in a (corrupt) parent cycle are left

		return { key, group, iteration, rows, planned: planned.length, closed: planned.filter(isClosed).length, shown: real.size };
	});
}
