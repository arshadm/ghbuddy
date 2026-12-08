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
		expect(g.stacks).toEqual([{ root: bottom.url, start: 0, size: 3, base: 'main' }]);
		expect(g.prs.map((p) => g.node.get(p.url)!.pos)).toEqual([1, 2, 3, 1]);
		expect(g.node.get(lone.url)!.stack).toBeNull();
		// Linear: no indent.
		expect(g.prs.map((p) => g.node.get(p.url)!.indent)).toEqual([0, 0, 0, 0]);
	});
	it('indents only where a stack branches', () => {
		const a = pr('o/a', 1, 'a');
		const b = pr('o/a', 2, 'b', 'a');
		const c = pr('o/a', 3, 'c', 'a');
		const d = pr('o/a', 4, 'd', 'b');
		const list = [a, b, c, d];
		const g = groupPrs(list, stackParents(list));
		expect(nums(g.prs)).toEqual([1, 2, 4, 3]);
		expect(g.prs.map((p) => g.node.get(p.url)!.indent)).toEqual([0, 1, 1, 1]);
	});
	it('handles a long linear stack, newest first in, bottom first out', () => {
		const list = Array.from({ length: 30 }, (_, i) => pr('o/a', 100 + i, `b${i}`, i ? `b${i - 1}` : 'release')).reverse();
		const g = groupPrs(list, stackParents(list));
		expect(g.prs[0].number).toBe(100);
		expect(g.stacks[0]).toMatchObject({ size: 30, base: 'release' });
		expect(Math.max(...g.prs.map((p) => g.node.get(p.url)!.indent))).toBe(0);
	});
	it('does not nest under a parent shown elsewhere', () => {
		const base = pr('o/a', 1, 'a');
		const child = pr('o/a', 2, 'b', 'a');
		const g = groupPrs([child], stackParents([base, child]));
		expect(g.node.get(child.url)!.stack).toBeNull();
	});
});
