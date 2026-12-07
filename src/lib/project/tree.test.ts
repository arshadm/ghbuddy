import { describe, expect, it } from 'vitest';
import { issue, item, link, SPRINT } from './fixtures';
import { buildSections, rowCollapseKey, type Section, type TreeInput } from './tree';
import type { Item, Iteration } from './types';

const iterations: Iteration[] = [
	{ id: 's1', title: 'Sprint 1', startDate: '2026-12-07', duration: 7, completed: false },
	{ id: 's2', title: 'Sprint 2', startDate: '2026-12-14', duration: 7, completed: false },
	{ id: 's0', title: 'Sprint 0', startDate: '2026-11-30', duration: 7, completed: true },
];
const build = (items: Item[], over: Partial<TreeInput> = {}) =>
	buildSections({ items, sprintFieldId: SPRINT, iterations, today: '2026-12-09', showClosed: false, collapsed: new Set(), ...over });
const view = (s: Section) => s.rows.map((r) => `${'  '.repeat(r.depth)}${r.id}${r.ghost ? '~' : ''}`);
const sec = (all: Section[], key: string) => all.find((s) => s.key === key)!;

describe('buildSections', () => {
	it('orders sections: current, upcoming, backlog, past', () => {
		expect(build([]).map((s) => `${s.group}:${s.key}`)).toEqual(['current:sprint:s1', 'upcoming:sprint:s2', 'backlog:backlog', 'past:sprint:s0']);
	});

	it('builds trees in sub-issue order within one section', () => {
		const e = issue('E'), a = issue('A'), b = issue('B'), c = issue('C');
		link(e, b, a); // GitHub order: B before A
		link(a, c);
		const s = build([item(e), item(a), item(c), item(b)]);
		expect(view(sec(s, 'backlog'))).toEqual(['E', '  B', '  A', '    C']);
	});

	it('shows ancestors planned elsewhere as ghosts (D3), three levels', () => {
		const e = issue('E'), f = issue('F'), t = issue('T'), u = issue('U');
		link(e, f);
		link(f, t, u);
		const items = [item(e), item(f, 's2'), item(t, 's1'), item(u, 's2')];
		const s = build(items);
		expect(view(sec(s, 'sprint:s1'))).toEqual(['E~', '  F~', '    T']);
		expect(view(sec(s, 'sprint:s2'))).toEqual(['E~', '  F', '    U']);
		expect(view(sec(s, 'backlog'))).toEqual(['E']);
		const ghost = sec(s, 'sprint:s1').rows[1].ghost;
		expect(ghost).toEqual({ section: 'sprint:s2' });
	});

	it('a real grandparent with a ghost parent in between', () => {
		const e = issue('E'), f = issue('F'), t = issue('T');
		link(e, f);
		link(f, t);
		const s = build([item(e, 's1'), item(f), item(t, 's1')]);
		expect(view(sec(s, 'sprint:s1'))).toEqual(['E', '  F~', '    T']);
	});

	it('a parent outside the project is an "outside" ghost', () => {
		const e = issue('E'), t = issue('T');
		link(e, t);
		const s = build([item(t, 's1')]);
		const rows = sec(s, 'sprint:s1').rows;
		expect(view(sec(s, 'sprint:s1'))).toEqual(['E~', '  T']);
		expect(rows[0].ghost).toEqual({ outside: true });
		expect(rows[0].ref?.id).toBe('E');
	});

	it('roots follow project order; ghost groups sit at their first real descendant', () => {
		const x = issue('X'), e = issue('E'), t = issue('T'), y = issue('Y');
		link(e, t);
		// Project order: X, E (backlog), Y, T. In s1: X, then ghost E (T is after Y), Y.
		const s = build([item(x, 's1'), item(e), item(y, 's1'), item(t, 's1')]);
		expect(view(sec(s, 'sprint:s1'))).toEqual(['X', 'Y', 'E~', '  T']);
	});

	it('hides closed issues (sprints and backlog) unless asked', () => {
		const a = issue('A', { state: 'CLOSED' }), b = issue('B', { state: 'CLOSED' }), p = issue('P'), c = issue('C');
		link(p, c);
		p.state = 'CLOSED';
		const items = [item(a), item(b, 's1'), item(p), item(c)];
		let s = build(items);
		expect(view(sec(s, 'backlog'))).toEqual(['P~', '  C']);
		expect(sec(s, 'backlog').rows[0].ghost).toEqual({ hidden: 'closed' });
		expect(sec(s, 'backlog')).toMatchObject({ planned: 3, closed: 2, shown: 1 });
		expect(view(sec(s, 'sprint:s1'))).toEqual([]);
		expect(sec(s, 'sprint:s1')).toMatchObject({ planned: 1, closed: 1, shown: 0 });
		s = build(items, { showClosed: true });
		expect(view(sec(s, 'backlog'))).toEqual(['A', 'P', '  C']);
		expect(view(sec(s, 'sprint:s1'))).toEqual(['B']);
	});

	it('filters keep non-matching ancestors as ghosts and drop non-matching children', () => {
		const e = issue('E'), a = issue('A'), b = issue('B');
		link(e, a, b);
		const s = build([item(e), item(a), item(b)], { match: (i) => i.issue.id === 'A' });
		expect(s[s.length - 1].rows.find((r) => r.id === 'E')?.ghost ?? sec(s, 'backlog').rows[0].ghost).toEqual({ hidden: 'filtered' });
		expect(view(sec(s, 'backlog'))).toEqual(['E~', '  A']);
		expect(sec(s, 'backlog').shown).toBe(1);
	});

	it('collapsing hides the subtree in that section only', () => {
		const e = issue('E'), a = issue('A');
		link(e, a);
		const s = build([item(e), item(a)], { collapsed: new Set([rowCollapseKey('E', 'backlog')]) });
		expect(view(sec(s, 'backlog'))).toEqual(['E']);
		expect(sec(s, 'backlog').rows[0]).toMatchObject({ hasChildren: true, collapsed: true });
	});

	it('unknown iterations count as backlog; parent cycles do not hang', () => {
		const a = issue('A'), b = issue('B');
		link(a, b);
		link(b, a); // corrupt: a cycle
		const s = build([item(a, 'deleted-iteration'), item(b)]);
		expect(sec(s, 'backlog').rows.map((r) => r.id).sort()).toEqual(['A', 'B']);
	});
});
