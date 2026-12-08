// Inbox sections and moving PRs between them (pure, tested).
import type { Inbox, PrSummary } from './api';
import { applyOrder, move } from './order';
import { groupPrs, stackParents, type Grouped } from './stacks';

export type Section = 'progress' | 'review' | 'reviewed' | 'mine';
export type Home = Exclude<Section, 'progress'>;

export type Layout = {
	/** Each section as shown: grouped by repo, stacks together (see stacks.ts). */
	sections: Record<Section, PrSummary[]>;
	/** Repo groups and stack depths per section. */
	grouped: Record<Section, Grouped>;
	/** The PR each stacked PR builds on, across all sections. */
	parents: Map<string, PrSummary>;
	/** Where each PR lives when it isn't in progress. */
	home: Map<string, Home>;
};

/** Sections as shown: in-progress PRs pulled out of their home section; a PR in
 *  both "review requested" and "reviewed" (re-requested) shows once, under review. */
export function layout(inbox: Inbox, inProgress: string[], order: Record<string, string[]>): Layout {
	const home = new Map<string, Home>();
	const byUrl = new Map<string, PrSummary>();
	for (const s of ['review', 'reviewed', 'mine'] as const) {
		for (const pr of inbox[s].nodes) {
			if (home.has(pr.url)) continue;
			home.set(pr.url, s);
			byUrl.set(pr.url, pr);
		}
	}
	const busy = new Set(inProgress);
	const parents = stackParents([...byUrl.values()]);
	const of = (s: Home) => applyOrder([...byUrl.values()].filter((p) => home.get(p.url) === s && !busy.has(p.url)), order[s] ?? [], (p) => p.url);
	const grouped = {
		progress: groupPrs(inProgress.flatMap((u) => byUrl.get(u) ?? []), parents),
		review: groupPrs(of('review'), parents),
		reviewed: groupPrs(of('reviewed'), parents),
		mine: groupPrs(of('mine'), parents),
	};
	return {
		home,
		parents,
		grouped,
		sections: {
			progress: grouped.progress.prs,
			review: grouped.review.prs,
			reviewed: grouped.reviewed.prs,
			mine: grouped.mine.prs,
		},
	};
}

/** Whether a PR dragged from `from` may drop in `to`. */
export function canDrop(l: Layout, url: string, from: Section, to: Section): boolean {
	return to === from || to === 'progress' || (from === 'progress' && to === l.home.get(url));
}

export type State = { inProgress: string[]; order: Record<string, string[]> };

/** Insert `url` into `list` at gap `gap` of the visible `shown` list (others kept after). */
function placeIn(list: string[], shown: string[], url: string, gap: number): string[] {
	const visible = shown.filter((u) => u !== url);
	const g = Math.min(gap - (shown.slice(0, gap).includes(url) ? 1 : 0), visible.length);
	visible.splice(g, 0, url);
	const hidden = list.filter((u) => u !== url && !visible.includes(u));
	return [...visible, ...hidden].slice(0, 300);
}

/**
 * Drop the PR `url` from section `from` at gap `gap` of section `to`
 * (0: before the first row). Returns the new saved state, or null if nothing changes.
 */
export function drop(l: Layout, st: State, url: string, from: Section, to: Section, gap: number): State | null {
	if (!canDrop(l, url, from, to)) return null;
	const urls = (s: Section) => l.sections[s].map((p) => p.url);

	if (to === from) {
		const list = urls(to);
		const i = list.indexOf(url);
		if (i < 0 || gap === i || gap === i + 1) return null;
		const moved = move(list, i, gap);
		if (to === 'progress') return { ...st, inProgress: [...moved, ...st.inProgress.filter((u) => !moved.includes(u))] };
		return { ...st, order: { ...st.order, [to]: placeIn(st.order[to] ?? [], moved, url, moved.indexOf(url)) } };
	}
	if (to === 'progress') {
		return { ...st, inProgress: placeIn(st.inProgress, urls('progress'), url, gap) };
	}
	// Back home from progress.
	return {
		inProgress: st.inProgress.filter((u) => u !== url),
		order: { ...st.order, [to]: placeIn(st.order[to] ?? [], urls(to), url, gap) },
	};
}

/** Keep in-progress PRs that are still open, or hidden only by the owner filter. */
export function pruneInProgress(inProgress: string[], l: Layout, isMonitored: (nameWithOwner: string) => boolean): string[] {
	return inProgress.filter((u) => {
		if (l.home.has(u)) return true;
		const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+/.exec(u);
		return m ? !isMonitored(m[1]) : false;
	});
}
