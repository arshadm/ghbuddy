import { describe, expect, it } from 'vitest';
import { issue, item, link } from './fixtures';
import { comparePriority, detectRoles, epicOf, indexByIssue, priorityOf, resolve } from './roles';
import type { ProjectData, SelectField } from './types';

const status = (...names: string[]): SelectField => ({ kind: 'singleSelect', id: 'S', name: 'Status', options: names.map((n) => ({ id: n, name: n, color: '' })) });

describe('roles', () => {
	it('detects teenygrad roles', () => {
		expect(detectRoles(status('Backlog', 'Todo', 'In Progress', 'In Review', 'Done'))).toEqual({ backlog: 'Backlog', todo: 'Todo', done: 'Done' });
	});
	it('falls back sensibly', () => {
		expect(detectRoles(status('New', 'Doing', 'Shipped'))).toEqual({ backlog: null, todo: 'New', done: 'Shipped' });
		expect(detectRoles(status('Icebox Backlog', 'Ready', 'Complete'))).toEqual({ backlog: 'Icebox Backlog', todo: 'Ready', done: 'Complete' });
		expect(detectRoles(null)).toEqual({ backlog: null, todo: null, done: null });
	});
	it('resolves saved choices that still exist', () => {
		const p = {
			fields: [
				{ kind: 'iteration', id: 'I1', name: 'Sprint', duration: 7, startDay: 1, iterations: [] },
				{ kind: 'singleSelect', id: 'P', name: 'Priority', options: [] },
				status('Backlog', 'Todo', 'Done'),
			],
		} as unknown as ProjectData;
		const r = resolve(p, { roles: { todo: 'Backlog', done: 'gone' } });
		expect(r.sprint?.id).toBe('I1');
		expect(r.status?.id).toBe('S');
		expect(r.roles).toEqual({ backlog: 'Backlog', todo: 'Backlog', done: 'Done' });
		expect(resolve(p, { roles: { backlog: null } }).roles.backlog).toBeNull();
		expect(resolve(p, { statusFieldId: 'P' }).status?.id).toBe('P');
	});
	it('reads priority labels', () => {
		const i = issue('a', { labels: [{ id: '1', name: 'area/x', color: '' }, { id: '2', name: 'priority/high', color: '' }] });
		expect(priorityOf(i, 'priority/')).toBe('high');
		expect(priorityOf(issue('b'), 'priority/')).toBeNull();
		expect(['low', null, 'high', 'medium', 'zz'].sort(comparePriority)).toEqual(['high', 'medium', 'low', 'zz', null]);
	});
	it('finds the top-most epic', () => {
		const epic = issue('E', { issueType: { id: 't', name: 'Epic', color: 'PURPLE' } });
		const sub = issue('S2', { issueType: { id: 't', name: 'Epic', color: 'PURPLE' } });
		const f = issue('F');
		const t = issue('T');
		link(epic, sub);
		link(sub, f);
		link(f, t);
		const idx = indexByIssue([epic, sub, f, t].map((i) => item(i)));
		expect((epicOf(t, idx, 'Epic') as { issue: { id: string } }).issue.id).toBe('E');
		expect(epicOf(epic, idx, 'Epic')).toBeNull();
		// A parent outside the project still counts by its own type.
		const outside = indexByIssue([item(sub), item(f), item(t)]);
		expect((epicOf(t, outside, 'Epic') as { id: string }).id).toBe('E');
	});
});
