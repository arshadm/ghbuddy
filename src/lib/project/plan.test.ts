import { describe, expect, it } from 'vitest';
import { applyOps } from './apply';
import { issue, item, link, SPRINT, STATUS } from './fixtures';
import { inverse, isInvalid, planSectionMove, type Ctx, type Plan } from './plan';
import { resolve } from './roles';
import type { Item, ProjectData } from './types';

const ITS = [
	{ id: 's1', title: 'Sprint 1', startDate: '2026-12-07', duration: 7, completed: false },
	{ id: 's2', title: 'Sprint 2', startDate: '2026-12-14', duration: 7, completed: false },
];
const OPTS = ['Backlog', 'Todo', 'In Progress', 'In Review', 'Done'];

function ctx(items: Item[], noBacklog = false): Ctx {
	const data: ProjectData = {
		id: 'P', owner: 'o', number: 1, title: 't', url: 'u', pullRequests: 0, drafts: 0, hidden: 0, items,
		fields: [
			{ kind: 'iteration', id: SPRINT, name: 'Sprint', duration: 7, startDay: 1, iterations: ITS },
			{ kind: 'singleSelect', id: STATUS, name: 'Status', options: (noBacklog ? OPTS.slice(1) : OPTS).map((n) => ({ id: n, name: n, color: '' })) },
		],
	};
	return { data, r: resolve(data) };
}
const ok = (p: ReturnType<typeof planSectionMove>): Plan => {
	if (isInvalid(p)) throw new Error(p.invalid);
	return p;
};
const ops = (p: Plan) => p.steps.map((s) => s.op);
const after = (c: Ctx, p: Plan) => applyOps(c.data, ops(p));
const state = (d: ProjectData) => d.items.map((i) => `${i.issue.id}:${i.values[SPRINT] ?? '-'}:${i.values[STATUS] ?? '-'}:${i.issue.state}`);

describe('planSectionMove (spec §6.2)', () => {
	it('backlog → sprint: sets sprint and Backlog → Todo', () => {
		const c = ctx([item(issue('A'), undefined, 'Backlog')]);
		const p = ok(planSectionMove(c, 'A', 'sprint:s1'));
		expect(ops(p)).toEqual([
			{ op: 'setSprint', itemId: 'PVTI_A', fieldId: SPRINT, iterationId: 's1' },
			{ op: 'setStatus', itemId: 'PVTI_A', fieldId: STATUS, optionId: 'Todo' },
		]);
		expect(p.summary).toBe('Moved #' + c.data.items[0].issue.number + ' to Sprint 1');
	});
	it('backlog → sprint: empty status becomes Todo, other statuses are kept', () => {
		const c = ctx([item(issue('A')), item(issue('B'), undefined, 'In Progress')]);
		expect(ops(ok(planSectionMove(c, 'A', 'sprint:s1'))).map((o) => o.op)).toEqual(['setSprint', 'setStatus']);
		expect(ops(ok(planSectionMove(c, 'B', 'sprint:s1'))).map((o) => o.op)).toEqual(['setSprint']);
	});
	it('sprint → sprint keeps status', () => {
		const c = ctx([item(issue('A'), 's1', 'In Progress')]);
		expect(ops(ok(planSectionMove(c, 'A', 'sprint:s2')))).toEqual([{ op: 'setSprint', itemId: 'PVTI_A', fieldId: SPRINT, iterationId: 's2' }]);
	});
	it('sprint → backlog clears the sprint and sets Backlog', () => {
		const c = ctx([item(issue('A'), 's1', 'In Progress')]);
		expect(ops(ok(planSectionMove(c, 'A', 'backlog')))).toEqual([
			{ op: 'clearField', itemId: 'PVTI_A', fieldId: SPRINT },
			{ op: 'setStatus', itemId: 'PVTI_A', fieldId: STATUS, optionId: 'Backlog' },
		]);
	});
	it('without a backlog status, back to backlog only clears the sprint', () => {
		const c = ctx([item(issue('A'), 's1', 'Todo')], true);
		expect(ops(ok(planSectionMove(c, 'A', 'backlog'))).map((o) => o.op)).toEqual(['clearField']);
	});
	it('closed issues cannot go back to the backlog, but move between sprints', () => {
		const c = ctx([item(issue('A', { state: 'CLOSED' }), 's1', 'Done')]);
		expect(planSectionMove(c, 'A', 'backlog')).toEqual({ invalid: 'Reopen it to put it back in the backlog.' });
		expect(isInvalid(planSectionMove(c, 'A', 'sprint:s2'))).toBe(false);
	});
	it('same section without a position change is invalid', () => {
		const c = ctx([item(issue('A'), 's1')]);
		expect(isInvalid(planSectionMove(c, 'A', 'sprint:s1'))).toBe(true);
	});
});

describe('moving a parent (spec §6.3)', () => {
	function tree() {
		const e = issue('E'), f = issue('F'), t1 = issue('T1'), t2 = issue('T2'), t3 = issue('T3', { state: 'CLOSED' }), g = issue('G');
		link(e, f, g);
		link(f, t1, t2, t3);
		// E, F, T1, T3 in the backlog; T2 already in Sprint 2; G in Sprint 1.
		return ctx([item(e, undefined, 'Backlog'), item(f, undefined, 'Backlog'), item(t1, undefined, 'Backlog'), item(t2, 's2', 'Todo'), item(t3, undefined, 'Done'), item(g, 's1', 'Todo')]);
	}
	it('moves open sub-issues from the same section; others stay', () => {
		const c = tree();
		const p = ok(planSectionMove(c, 'E', 'sprint:s1'));
		const moved = new Set(ops(p).map((o) => ('itemId' in o ? o.itemId : '')));
		expect([...moved].sort()).toEqual(['PVTI_E', 'PVTI_F', 'PVTI_T1']);
		expect(p.summary).toMatch(/and 2 sub-issues to Sprint 1 · 1 planned elsewhere stayed$/);
	});
	it('Alt moves only the parent', () => {
		const c = tree();
		const p = ok(planSectionMove(c, 'E', 'sprint:s1', { onlyParent: true }));
		expect(new Set(ops(p).map((o) => ('itemId' in o ? o.itemId : '')))).toEqual(new Set(['PVTI_E']));
	});
	it('undo restores everything exactly', () => {
		const c = tree();
		const p = ok(planSectionMove(c, 'E', 'sprint:s1'));
		const moved = after(c, p);
		expect(state(moved)).not.toEqual(state(c.data));
		expect(state(applyOps(moved, ops(inverse(p))))).toEqual(state(c.data));
	});
});

describe('positions', () => {
	const three = () => ctx([item(issue('A'), 's1'), item(issue('B'), 's1'), item(issue('C'), 's1')]);
	const order = (d: ProjectData) => d.items.map((i) => i.issue.id).join('');
	it('reorders within a section and undoes', () => {
		const c = three();
		const p = ok(planSectionMove(c, 'C', 'sprint:s1', { afterItemId: null }));
		expect(order(after(c, p))).toBe('CAB');
		expect(order(applyOps(after(c, p), ops(inverse(p))))).toBe('ABC');
		const q = ok(planSectionMove(c, 'A', 'sprint:s1', { afterItemId: 'PVTI_B' }));
		expect(order(after(c, q))).toBe('BAC');
	});
	it('no position op when it would not move', () => {
		const c = three();
		expect(isInvalid(planSectionMove(c, 'B', 'sprint:s1', { afterItemId: 'PVTI_A' }))).toBe(true);
		expect(isInvalid(planSectionMove(c, 'B', 'sprint:s1', { afterItemId: 'PVTI_B' }))).toBe(true);
	});
	it('sub-issues get no position op', () => {
		const e = issue('E'), t = issue('T');
		link(e, t);
		const c = ctx([item(e), item(t)]);
		expect(ops(ok(planSectionMove(c, 'T', 'sprint:s1', { afterItemId: null }))).map((o) => o.op)).toEqual(['setSprint', 'setStatus']);
	});
});

describe('applyOps', () => {
	it('re-parents, reorders sub-issues, closes and reopens, without mutating', () => {
		const a = issue('A'), b = issue('B'), x = issue('X'), y = issue('Y');
		link(a, x, y);
		const c = ctx([item(a), item(b), item(x), item(y)]);
		const frozen = JSON.stringify(c.data);
		let d = applyOps(c.data, [{ op: 'setParent', parentId: 'B', childId: 'X' }]);
		const get = (dd: ProjectData, id: string) => dd.items.find((i) => i.issue.id === id)!.issue;
		expect(get(d, 'X').parent?.id).toBe('B');
		expect(get(d, 'A').subIssues).toEqual(['Y']);
		expect(get(d, 'B').subIssues).toEqual(['X']);
		d = applyOps(d, [{ op: 'reorderSub', parentId: 'A', childId: 'Y', afterId: null, beforeId: null }, { op: 'removeParent', parentId: 'B', childId: 'X' }]);
		expect(get(d, 'X').parent).toBeNull();
		d = applyOps(d, [{ op: 'close', issueId: 'Y', reason: 'COMPLETED' }]);
		expect(get(d, 'Y').state).toBe('CLOSED');
		expect(get(applyOps(d, [{ op: 'reopen', issueId: 'Y' }]), 'Y').state).toBe('OPEN');
		expect(JSON.stringify(c.data)).toBe(frozen);
	});
});
