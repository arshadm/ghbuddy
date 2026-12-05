import { describe, expect, it } from 'vitest';
import { applyOps } from './apply';
import { issue, item, link, SPRINT, STATUS } from './fixtures';
import { inverse, isInvalid, planBoardMove, planDrop, planFixStale, planMakeTopLevel, planSectionMove, planSetParent, planState, planRollover, planSubOrder, rolloverTarget, staleClosed, unfinished, type Ctx, type Plan } from './plan';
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
const ok = (p: Plan | { invalid: string }): Plan => {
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

describe('planBoardMove (spec §6.4)', () => {
	const c = () => ctx([item(issue('A'), 's1', 'Todo'), item(issue('B', { state: 'CLOSED', stateReason: 'COMPLETED' }), 's1', 'Done'), item(issue('C', { state: 'CLOSED' }), 's1', 'In Review'), item(issue('D'), 's1', 'Done')]);
	const kinds = (p: ReturnType<typeof planBoardMove>) => (isInvalid(p) ? p.invalid : p.steps.map((s) => `${s.op.op}${'optionId' in s.op ? ':' + s.op.optionId : ''}`));
	it('between ordinary columns: Status only', () => {
		expect(kinds(planBoardMove(c(), 'A', 'In Progress'))).toEqual(['setStatus:In Progress']);
	});
	it('into Done closes as completed', () => {
		const p = ok(planBoardMove(c(), 'A', 'Done'));
		expect(kinds(p)).toEqual(['setStatus:Done', 'close']);
		expect(p.steps[1].op).toEqual({ op: 'close', issueId: 'A', reason: 'COMPLETED' });
		expect(p.summary).toMatch(/^Closed #\d+ as done$/);
	});
	it('out of Done reopens first, then sets Status', () => {
		expect(kinds(planBoardMove(c(), 'B', 'In Review'))).toEqual(['reopen', 'setStatus:In Review']);
	});
	it('a closed issue with a stale Status dropped in Done only fixes Status', () => {
		expect(kinds(planBoardMove(c(), 'C', 'Done'))).toEqual(['setStatus:Done']);
	});
	it('an open issue sitting in Done moved out: Status only', () => {
		expect(kinds(planBoardMove(c(), 'D', 'Todo'))).toEqual(['setStatus:Todo']);
	});
	it('same column: only a reorder, or nothing', () => {
		expect(kinds(planBoardMove(c(), 'A', 'Todo'))).toBe('Already here.');
		expect(kinds(planBoardMove(c(), 'D', 'Todo', 'PVTI_B'))).toEqual(['setStatus:Todo', 'position']);
	});
	it('undo restores state and Status', () => {
		const x = c();
		const p = ok(planBoardMove(x, 'B', 'In Progress'));
		const back = applyOps(applyOps(x.data, ops(p)), ops(inverse(p)));
		expect(state(back)).toEqual(state(x.data));
		expect(inverse(p).steps.at(-1)!.op).toEqual({ op: 'close', issueId: 'B', reason: 'COMPLETED' });
	});
});

describe('planState and stale statuses (spec §6.4, §6.6)', () => {
	const c = () => ctx([item(issue('A'), 's1', 'In Progress'), item(issue('B', { state: 'CLOSED' }), undefined, 'Backlog'), item(issue('C', { state: 'CLOSED' }), 's1', 'Done'), item(issue('D', { state: 'CLOSED' }), 's1')]);
	it('closing sets Done; not planned keeps the reason', () => {
		expect(ok(planState(c(), 'A', 'close')).steps.map((s) => s.op.op)).toEqual(['setStatus', 'close']);
		expect(ok(planState(c(), 'A', 'closeNotPlanned')).steps[1].op).toMatchObject({ reason: 'NOT_PLANNED' });
	});
	it('reopening: Todo in a sprint, Backlog outside', () => {
		expect(ok(planState(c(), 'C', 'reopen')).steps.map((s) => s.op)).toContainEqual({ op: 'setStatus', itemId: 'PVTI_C', fieldId: STATUS, optionId: 'Todo' });
		expect(ok(planState(c(), 'B', 'reopen')).steps.length).toBe(1); // already Backlog
		expect(isInvalid(planState(c(), 'A', 'reopen'))).toBe(true);
	});
	it('finds and fixes closed issues with an old Status', () => {
		const x = c();
		expect(staleClosed(x).map((i) => i.issue.id)).toEqual(['B', 'D']);
		const p = ok(planFixStale(x));
		expect(p.steps.map((s) => s.op)).toEqual([
			{ op: 'setStatus', itemId: 'PVTI_B', fieldId: STATUS, optionId: 'Done' },
			{ op: 'setStatus', itemId: 'PVTI_D', fieldId: STATUS, optionId: 'Done' },
		]);
		expect(p.steps[1].undo).toEqual({ op: 'clearField', itemId: 'PVTI_D', fieldId: STATUS });
	});
});

describe('re-parenting (spec §6.7)', () => {
	// E › [F › [T1, T2, T3], G]; X top level; C closed; all in the backlog.
	function tree() {
		const e = issue('E'), f = issue('F'), g = issue('G'), t1 = issue('T1'), t2 = issue('T2'), t3 = issue('T3'), x = issue('X'), cl = issue('C', { state: 'CLOSED' });
		link(e, f, g);
		link(f, t1, t2, t3);
		return ctx([item(e), item(f), item(t1), item(t2), item(t3), item(g), item(x), item(cl), item(issue('S'), 's1', 'Todo')]);
	}
	const get = (d: ProjectData, id: string) => d.items.find((i) => i.issue.id === id)!.issue;
	const shape = (d: ProjectData) => d.items.map((i) => `${i.issue.id}<${i.issue.parent?.id ?? ''}[${i.issue.subIssues.join(',')}]@${i.values[SPRINT] ?? ''}`).join(' ');

	it('onto a row: becomes its last sub-issue; undo restores parent and place', () => {
		const c = tree();
		const p = ok(planDrop(c, 'T2', { kind: 'onto', rowIssueId: 'G', section: 'backlog' }));
		expect(p.steps.map((s) => s.op.op)).toEqual(['setParent']);
		const d = after(c, p);
		expect(get(d, 'T2').parent?.id).toBe('G');
		expect(get(d, 'F').subIssues).toEqual(['T1', 'T3']);
		expect(shape(applyOps(d, ops(inverse(p))))).toBe(shape(c.data));
		expect(p.summary).toMatch(/^Made #\d+ a sub-issue of #\d+$/);
	});
	it('between rows under another parent: re-parents and places', () => {
		const c = tree();
		const p = ok(planDrop(c, 'X', { kind: 'sibling', rowIssueId: 'T2', parentId: 'F', zone: 'before', section: 'backlog' }));
		expect(p.steps.map((s) => s.op)).toEqual([
			{ op: 'setParent', parentId: 'F', childId: 'X' },
			{ op: 'reorderSub', parentId: 'F', childId: 'X', afterId: null, beforeId: 'T2' },
		]);
		expect(get(after(c, p), 'F').subIssues).toEqual(['T1', 'X', 'T2', 'T3']);
		expect(shape(applyOps(after(c, p), ops(inverse(p))))).toBe(shape(c.data));
	});
	it('between siblings under the same parent: only reorders', () => {
		const c = tree();
		const p = ok(planDrop(c, 'T3', { kind: 'sibling', rowIssueId: 'T1', parentId: 'F', zone: 'after', section: 'backlog' }));
		expect(p.steps.map((s) => s.op)).toEqual([{ op: 'reorderSub', parentId: 'F', childId: 'T3', afterId: 'T1', beforeId: null }]);
		expect(get(after(c, p), 'F').subIssues).toEqual(['T1', 'T3', 'T2']);
		expect(get(applyOps(after(c, p), ops(inverse(p))), 'F').subIssues).toEqual(['T1', 'T2', 'T3']);
		// Where it already is: nothing.
		expect(isInvalid(planDrop(c, 'T2', { kind: 'sibling', rowIssueId: 'T1', parentId: 'F', zone: 'after', section: 'backlog' }))).toBe(true);
	});
	it('between top-level rows: removes the parent and positions it', () => {
		const c = tree();
		const p = ok(planDrop(c, 'T1', { kind: 'sibling', rowIssueId: 'X', parentId: null, zone: 'after', section: 'backlog', afterItemId: 'PVTI_X' }));
		expect(p.steps.map((s) => s.op.op)).toEqual(['removeParent', 'position']);
		const d = after(c, p);
		expect(get(d, 'T1').parent).toBeNull();
		expect(shape(applyOps(d, ops(inverse(p)))).replace(/ /g, '')).toBe(shape(c.data).replace(/ /g, ''));
	});
	it('refuses cycles and closed parents', () => {
		const c = tree();
		expect(planDrop(c, 'E', { kind: 'onto', rowIssueId: 'T1', section: 'backlog' })).toEqual({ invalid: 'Can’t move an issue under its own sub-issue.' });
		expect(planDrop(c, 'F', { kind: 'sibling', rowIssueId: 'T1', parentId: 'F', zone: 'before', section: 'backlog' })).toEqual({ invalid: 'An issue can’t be its own sub-issue.' });
		expect(planDrop(c, 'X', { kind: 'onto', rowIssueId: 'C', section: 'backlog' })).toMatchObject({ invalid: expect.stringMatching(/is closed/) });
		expect(isInvalid(planDrop(c, 'X', { kind: 'onto', rowIssueId: 'X', section: 'backlog' }))).toBe(true);
	});
	it('onto a row in another section: re-parents and moves there (with open sub-issues)', () => {
		const c = tree();
		const p = ok(planDrop(c, 'F', { kind: 'onto', rowIssueId: 'S', section: 'sprint:s1' }));
		const d = after(c, p);
		expect(get(d, 'F').parent?.id).toBe('S');
		expect(['F', 'T1', 'T2', 'T3'].map((id) => d.items.find((i) => i.issue.id === id)!.values[SPRINT])).toEqual(['s1', 's1', 's1', 's1']);
		expect(p.summary).toMatch(/a sub-issue of #\d+ · moved with 3 sub-issues to Sprint 1$/);
		expect(shape(applyOps(d, ops(inverse(p))))).toBe(shape(c.data));
	});
	it('make top level', () => {
		const c = tree();
		expect(ok(planMakeTopLevel(c, 'G')).steps.map((s) => s.op)).toEqual([{ op: 'removeParent', parentId: 'E', childId: 'G' }]);
		expect(isInvalid(planMakeTopLevel(c, 'X'))).toBe(true);
	});
});

describe('detail panel plans', () => {
	function tree() {
		const e = issue('E'), f = issue('F'), t1 = issue('T1'), t2 = issue('T2'), x = issue('X');
		link(e, f);
		link(f, t1, t2);
		return ctx([item(e), item(f), item(t1), item(t2), item(x)]);
	}
	it('planSetParent: change, remove, refuse no-ops and cycles; undo restores', () => {
		const c = tree();
		const p = ok(planSetParent(c, 'T2', 'X'));
		expect(p.steps.map((s) => s.op)).toEqual([{ op: 'setParent', parentId: 'X', childId: 'T2' }]);
		const d = applyOps(c.data, ops(p));
		const back = applyOps(d, ops(inverse(p)));
		expect(back.items.find((i) => i.issue.id === 'F')!.issue.subIssues).toEqual(['T1', 'T2']);
		expect(ok(planSetParent(c, 'F', null)).summary).toMatch(/top level$/);
		expect(isInvalid(planSetParent(c, 'T1', 'F'))).toBe(true);
		expect(isInvalid(planSetParent(c, 'E', 'T1'))).toBe(true);
	});
	it('planSubOrder: reorders, and does nothing when already there', () => {
		const c = tree();
		expect(ok(planSubOrder(c, 'F', 'T2', { beforeId: 'T1' })).steps.map((s) => s.op)).toEqual([{ op: 'reorderSub', parentId: 'F', childId: 'T2', afterId: null, beforeId: 'T1' }]);
		expect(isInvalid(planSubOrder(c, 'F', 'T2', { afterId: 'T1' }))).toBe(true);
	});
});

describe('rollover (spec §6.5)', () => {
	function sprint1Done() {
		const a = issue('A'), b = issue('B'), c = issue('C', { state: 'CLOSED' }), d = issue('D');
		link(a, b);
		return ctx([item(a, 's1', 'Todo'), item(b, 's1', 'In Progress'), item(c, 's1', 'Done'), item(d, 's2', 'Todo')]);
	}
	it('moves only open issues, keeps their Status, and undoes in one step', () => {
		const c = sprint1Done();
		expect(unfinished(c, 's1').map((i) => i.issue.id)).toEqual(['A', 'B']);
		expect(rolloverTarget(c, '2026-12-15')).toBe('sprint:s2');
		const p = ok(planRollover(c, 's1', 'sprint:s2'));
		expect(ops(p)).toEqual([
			{ op: 'setSprint', itemId: 'PVTI_A', fieldId: SPRINT, iterationId: 's2' },
			{ op: 'setSprint', itemId: 'PVTI_B', fieldId: SPRINT, iterationId: 's2' },
		]);
		expect(p.summary).toBe('Moved 2 unfinished issues from Sprint 1 to Sprint 2');
		const d = after(c, p);
		expect(state(d)).toEqual(['A:s2:Todo:OPEN', 'B:s2:In Progress:OPEN', 'C:s1:Done:CLOSED', 'D:s2:Todo:OPEN']);
		expect(state(applyOps(d, ops(inverse(p))))).toEqual(state(c.data));
	});
	it('closing the current sprint early sends its open issues to the next one', () => {
		const c = sprint1Done();
		// On 10 Dec Sprint 1 is current: closing it sends them to Sprint 2.
		expect(rolloverTarget(c, '2026-12-10', 's1')).toBe('sprint:s2');
		// Closing Sprint 2 (current on 15 Dec, the last sprint): the backlog.
		expect(rolloverTarget(c, '2026-12-15', 's2')).toBe('backlog');
	});
	it('to the backlog: clears the sprint and sets Backlog', () => {
		const p = ok(planRollover(sprint1Done(), 's1', 'backlog'));
		expect(state(after(sprint1Done(), p)).slice(0, 2)).toEqual(['A:-:Backlog:OPEN', 'B:-:Backlog:OPEN']);
	});
	it('nothing to do', () => {
		expect(isInvalid(planRollover(sprint1Done(), 's2', 'sprint:s2'))).toBe(true);
		const done = ctx([item(issue('X', { state: 'CLOSED' }), 's1', 'Done')]);
		expect(planRollover(done, 's1', 'sprint:s2')).toEqual({ invalid: 'Nothing left to move.' });
		// After the last sprint, the target falls back to the backlog.
		expect(rolloverTarget(done, '2027-01-30')).toBe('backlog');
	});
});
