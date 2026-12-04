import { describe, expect, it } from 'vitest';
import { applyOps } from './apply';
import { defaultRepo, defaultType, parentSection, planNewItem, projectRepos, withNewItem } from './create';
import { issue, item, link, SPRINT, STATUS } from './fixtures';
import { resolve } from './roles';
import type { Item, ProjectData } from './types';

const ITS = [
	{ id: 's1', title: 'Sprint 1', startDate: '2026-12-07', duration: 7, completed: false },
	{ id: 's2', title: 'Sprint 2', startDate: '2026-12-14', duration: 7, completed: false },
];
function projectData(items: Item[]): ProjectData {
	return {
		id: 'P', owner: 'o', number: 1, title: 't', url: 'u', pullRequests: 0, drafts: 0, hidden: 0, items,
		fields: [
			{ kind: 'iteration', id: SPRINT, name: 'Sprint', duration: 7, startDay: 1, iterations: ITS },
			{ kind: 'singleSelect', id: STATUS, name: 'Status', options: ['Backlog', 'Todo', 'In Progress', 'Done'].map((n) => ({ id: n, name: n, color: '' })) },
		],
	};
}

describe('creating issues', () => {
	const base = () => {
		const a = issue('A'), b = issue('B'), p = issue('P'), c = issue('C', { repo: 'o/other', repoId: 'R2' });
		link(p, issue('P1'));
		return projectData([item(a, 's1', 'Todo'), item(b), item(p, 's1', 'Todo'), item(c)]);
	};
	const ctxOf = (d: ProjectData) => ({ data: d, r: resolve(d) });

	it('defaults: most used repo unless saved; Task for sub-issues, Feature at top', () => {
		const d = base();
		expect(projectRepos(d).map((r) => r.repo)).toEqual(['o/r', 'o/other']);
		expect(defaultRepo(d)?.repo).toBe('o/r');
		expect(defaultRepo(d, 'o/other')?.repoId).toBe('R2');
		expect(defaultRepo(d, 'gone/repo')?.repo).toBe('o/r');
		const types = [{ id: 'b', name: 'Bug' }, { id: 't', name: 'Task' }, { id: 'f', name: 'Feature' }];
		expect([defaultType(types, true), defaultType(types, false), defaultType([{ id: 'x', name: 'X' }], true), defaultType([], false)]).toEqual(['t', 'f', 'x', null]);
	});

	it('in a sprint: sets the sprint and Todo, and goes to the top of the sprint', () => {
		const d0 = base();
		const n = item(issue('N'));
		const d = withNewItem(d0, n);
		const plan = planNewItem(ctxOf(d), n, 'sprint:s1');
		expect(plan.steps.map((s) => s.op.op)).toEqual(['setSprint', 'setStatus', 'position']);
		const after = applyOps(d, plan.steps.map((s) => s.op));
		const row = after.items.find((i) => i.id === n.id)!;
		expect(row.values[SPRINT]).toBe('s1');
		expect(row.values[STATUS]).toBe(STATUS_ID('Todo'));
		expect(after.items[0].id).toBe(n.id);
		expect(plan.summary).toMatch(/^Created #/);
	});

	it('in the backlog: Backlog status at the top of the backlog', () => {
		const d = withNewItem(base(), item(issue('N')));
		const n = d.items.at(-1)!;
		const plan = planNewItem(ctxOf(d), n, 'backlog');
		expect(plan.steps.map((s) => s.op)).toEqual([
			{ op: 'setStatus', itemId: n.id, fieldId: STATUS, optionId: STATUS_ID('Backlog') },
			{ op: 'position', itemId: n.id, afterId: 'PVTI_A' },
		]);
	});

	it('as a sub-issue: in the parent section, linked under it, no position', () => {
		const d0 = base();
		const parent = d0.items.find((i) => i.issue.id === 'P')!.issue;
		const n = item(issue('N', { parent: { id: 'P', number: parent.number, title: 'P', url: '', state: 'OPEN', repo: 'o/r', issueType: null } }));
		const d = withNewItem(d0, n);
		expect(d.items.find((i) => i.issue.id === 'P')!.issue.subIssues.at(-1)).toBe('N');
		expect(d.items.find((i) => i.issue.id === 'P')!.issue.subTotal).toBe(2);
		const section = parentSection(ctxOf(d), 'P');
		expect(section).toBe('sprint:s1');
		expect(planNewItem(ctxOf(d), n, section).steps.map((s) => s.op.op)).toEqual(['setSprint', 'setStatus']);
		// Added twice (e.g. a reload raced): not duplicated.
		expect(withNewItem(d, n).items.length).toBe(d.items.length);
	});
});

function STATUS_ID(name: string) {
	return name;
}
