import { describe, expect, it } from 'vitest';
import type { Inbox, PrSummary } from './api';
import { canDrop, drop, layout, pruneInProgress, type State } from './inbox';

const pr = (repo: string, n: number) => ({ url: `https://github.com/${repo}/pull/${n}`, repository: { nameWithOwner: repo } }) as PrSummary;
const A = pr('o/a', 1);
const B = pr('o/a', 2);
const C = pr('o/b', 3);
const D = pr('o/b', 4);
const M = pr('me/x', 5);
const inbox = { review: { nodes: [A, B, C] }, reviewed: { nodes: [C, D] }, mine: { nodes: [M] } } as Inbox;
const urls = (l: PrSummary[]) => l.map((p) => p.url);

describe('layout', () => {
	it('pulls in-progress PRs out of their section, keeping their order', () => {
		const l = layout(inbox, [D.url, A.url], {});
		expect(urls(l.sections.progress)).toEqual([D.url, A.url]);
		expect(urls(l.sections.review)).toEqual([B.url, C.url]);
		expect(urls(l.sections.reviewed)).toEqual([]);
	});
	it('shows a PR in both review and reviewed once, under review', () => {
		const l = layout(inbox, [], {});
		expect(urls(l.sections.reviewed)).toEqual([D.url]);
		expect(l.home.get(C.url)).toBe('review');
	});
});

describe('drop', () => {
	const st: State = { inProgress: [], order: {} };

	it('moves into progress at the gap', () => {
		const l = layout(inbox, [A.url], {});
		const s = drop(l, { ...st, inProgress: [A.url] }, C.url, 'review', 'progress', 0)!;
		expect(s.inProgress).toEqual([C.url, A.url]);
	});
	it('moves back home at the gap, out of progress', () => {
		const l = layout(inbox, [A.url], {});
		const s = drop(l, { ...st, inProgress: [A.url] }, A.url, 'progress', 'review', 1)!;
		expect(s.inProgress).toEqual([]);
		expect(s.order.review).toEqual([B.url, A.url, C.url]);
	});
	it('reorders within a section', () => {
		const l = layout(inbox, [], {});
		expect(drop(l, st, A.url, 'review', 'review', 3)!.order.review).toEqual([B.url, C.url, A.url]);
		expect(drop(l, st, A.url, 'review', 'review', 1)).toBeNull();
	});
	it('reorders within progress', () => {
		const l = layout(inbox, [A.url, B.url, M.url], {});
		expect(drop(l, { ...st, inProgress: [A.url, B.url, M.url] }, M.url, 'progress', 'progress', 0)!.inProgress).toEqual([M.url, A.url, B.url]);
	});
	it('refuses moves between home sections, or to another home', () => {
		const l = layout(inbox, [A.url], {});
		expect(canDrop(l, B.url, 'review', 'mine')).toBe(false);
		expect(canDrop(l, A.url, 'progress', 'mine')).toBe(false);
		expect(drop(l, st, B.url, 'review', 'mine', 0)).toBeNull();
	});
});

describe('pruneInProgress', () => {
	it('drops closed PRs but keeps ones hidden by the owner filter', () => {
		const l = layout(inbox, [], {});
		const gone = 'https://github.com/o/a/pull/99';
		const hidden = 'https://github.com/other/z/pull/1';
		expect(pruneInProgress([A.url, gone, hidden], l, (r) => r.startsWith('o/'))).toEqual([A.url, hidden]);
	});
});
