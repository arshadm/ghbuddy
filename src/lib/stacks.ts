// Inbox sections broken down by repository, with stacked PRs (a PR whose base
// branch is another open PR's head branch) kept together, bottom of the stack first.
import type { PrSummary } from './api';

const repo = (p: PrSummary) => p.repository.nameWithOwner;

/** Each PR's parent: the PR, among `prs`, whose head branch is its base. */
export function stackParents(prs: PrSummary[]): Map<string, PrSummary> {
	const byHead = new Map<string, PrSummary>();
	for (const p of prs) {
		const k = `${repo(p)}:${p.headRefName}`;
		if (!p.isCrossRepository && p.headRefName && !byHead.has(k)) byHead.set(k, p);
	}
	const out = new Map<string, PrSummary>();
	for (const p of prs) {
		const q = byHead.get(`${repo(p)}:${p.baseRefName}`);
		if (q && q.url !== p.url) out.set(p.url, q);
	}
	// Break cycles (A on B on A): drop the link that closes one.
	for (const p of prs) {
		const seen = new Set([p.url]);
		for (let q = out.get(p.url); q; q = out.get(q.url)) {
			if (seen.has(q.url)) {
				out.delete(p.url);
				break;
			}
			seen.add(q.url);
		}
	}
	return out;
}

export type Group = {
	repo: string;
	/** Index in the grouped list of the repo's first PR. */
	start: number;
	count: number;
};

export type Stack = {
	/** The bottom PR's url (stable key, e.g. for collapsing). */
	root: string;
	/** Index in the grouped list of the bottom PR. */
	start: number;
	size: number;
	/** The bottom PR's base branch (what the stack merges into). */
	base: string;
};

export type TreeNode = {
	/** Columns to the right: a stack only indents where it branches. */
	indent: number;
	/** The stack the PR is in (null: not stacked). */
	stack: Stack | null;
	/** 1-based position in its stack, bottom first. */
	pos: number;
};

export type Grouped = {
	/** The PRs grouped by repository (in order of each repo's first PR), each
	 *  stack kept together at its first member's place, parents before children. */
	prs: PrSummary[];
	groups: Group[];
	/** Stacks of two or more PRs, in list order. */
	stacks: Stack[];
	node: Map<string, TreeNode>;
};

/** `prs` (in the user's order) grouped by repo and stack. `parents` may span more
 *  PRs than `prs`: only parents within `prs` nest. */
export function groupPrs(prs: PrSummary[], parents: Map<string, PrSummary>): Grouped {
	const index = new Map(prs.map((p, i) => [p.url, i]));
	const parent = (p: PrSummary) => {
		const q = parents.get(p.url);
		return q && index.has(q.url) ? q : null;
	};
	const children = new Map<string, PrSummary[]>();
	const roots: PrSummary[] = [];
	for (const p of prs) {
		const q = parent(p);
		if (q) children.set(q.url, [...(children.get(q.url) ?? []), p]);
		else roots.push(p);
	}
	// A stack sits where its earliest member is, so dragging any member moves it.
	const rank = new Map<string, number>();
	const rankOf = (p: PrSummary): number => {
		let r = rank.get(p.url);
		if (r === undefined) {
			r = Math.min(index.get(p.url)!, ...(children.get(p.url) ?? []).map(rankOf));
			rank.set(p.url, r);
		}
		return r;
	};
	const repoRank = new Map<string, number>();
	for (const p of roots) repoRank.set(repo(p), Math.min(repoRank.get(repo(p)) ?? Infinity, rankOf(p)));
	const ordered = [...roots].sort((a, b) => repoRank.get(repo(a))! - repoRank.get(repo(b))! || rankOf(a) - rankOf(b));

	const out: PrSummary[] = [];
	const node = new Map<string, TreeNode>();
	const stacks: Stack[] = [];
	for (const r of ordered) {
		const stack: Stack | null = children.has(r.url) ? { root: r.url, start: out.length, size: 0, base: r.baseRefName } : null;
		// Iterative, so a long linear stack can't overflow the call stack.
		const todo: [PrSummary, number][] = [[r, 0]];
		while (todo.length) {
			const [p, indent] = todo.pop()!;
			out.push(p);
			if (stack) stack.size++;
			node.set(p.url, { indent, stack, pos: stack ? stack.size : 1 });
			const kids = (children.get(p.url) ?? []).sort((a, b) => rankOf(a) - rankOf(b));
			const next = kids.length > 1 ? indent + 1 : indent;
			for (let k = kids.length - 1; k >= 0; k--) todo.push([kids[k], next]);
		}
		if (stack) stacks.push(stack);
	}

	const groups: Group[] = [];
	out.forEach((p, i) => {
		const g = groups.at(-1);
		if (g?.repo === repo(p)) g.count++;
		else groups.push({ repo: repo(p), start: i, count: 1 });
	});
	return { prs: out, groups, stacks, node };
}
