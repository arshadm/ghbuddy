import { describe, expect, it } from 'vitest';
import type { PrSummary } from './api';
import { groupPrs, stackParents } from './stacks';

const pr = (repo: string, n: number, head: string, base = 'main', fork = false) =>
	({ number: n, url: `https://github.com/${repo}/pull/${n}`, repository: { nameWithOwner: repo }, headRefName: head, baseRefName: base, isCrossRepository: fork }) as PrSummary;
const nums = (l: PrSummary[]) => l.map((p) => p.number);

describe('stackParents', () => {
	it('links a PR to the one whose head is its base, in the same repo', () => {
		const a = pr('o/a', 1, 'one');
		const b = pr('o/a', 2, 'two', 'one');
		const other = pr('o/b', 3, 'x', 'one');
		const p = stackParents([a, b, other]);
		expect(p.get(b.url)).toBe(a);
		expect(p.has(other.url)).toBe(false);
		expect(p.has(a.url)).toBe(false);
	});
	it('ignores fork heads and breaks cycles', () => {
		const fork = pr('o/a', 1, 'one', 'main', true);
		expect(stackParents([fork, pr('o/a', 2, 'two', 'one')]).size).toBe(0);
		const x = pr('o/a', 3, 'x', 'y');
		const y = pr('o/a', 4, 'y', 'x');
		expect(stackParents([x, y]).size).toBe(1);
	});
});

describe('groupPrs', () => {
	it('groups by repo in order of first appearance', () => {
		const list = [pr('o/a', 1, 'a1'), pr('o/b', 2, 'b2'), pr('o/a', 3, 'a3')];
		const g = groupPrs(list, stackParents(list));
		expect(nums(g.prs)).toEqual([1, 3, 2]);
		expect(g.groups).toEqual([
			{ repo: 'o/a', start: 0, count: 2 },
			{ repo: 'o/b', start: 2, count: 1 },
		]);
	});
	it('keeps a stack together, bottom first, at its earliest member', () => {
		const top = pr('o/a', 3, 'c', 'b');
		const mid = pr('o/a', 2, 'b', 'a');
		const lone = pr('o/a', 9, 'z');
		const bottom = pr('o/a', 1, 'a');
		const list = [top, lone, mid, bottom];
		const g = groupPrs(list, stackParents(list));
		expect(nums(g.prs)).toEqual([1, 2, 3, 9]);
		expect([1, 2, 3, 9].map((n) => g.depth.get(g.prs.find((p) => p.number === n)!.url))).toEqual([0, 1, 2, 0]);
	});
	it('does not nest under a parent shown elsewhere', () => {
		const base = pr('o/a', 1, 'a');
		const child = pr('o/a', 2, 'b', 'a');
		const g = groupPrs([child], stackParents([base, child]));
		expect(g.depth.get(child.url)).toBe(0);
	});
});
