import { describe, expect, it } from 'vitest';
import { choices, isActive, matcher, noteHidden } from './filter';
import { issue, item } from './fixtures';
import type { Item, ProjectData } from './types';

const L = (name: string) => ({ id: name, name, color: '000000' });
const T = (name: string) => ({ id: name, name, color: 'BLUE' });
const U = (login: string) => ({ login, avatarUrl: '' });
const items: Item[] = [
	item(issue('A', { title: 'Fix the GELU lowering', number: 157, issueType: T('Bug'), labels: [L('area/kernels'), L('priority/high')], assignees: [U('arshadm')] })),
	item(issue('B', { title: 'Calibration observers', number: 250, issueType: T('Task'), labels: [L('area/quant'), L('area/kernels'), L('priority/low')] })),
	item(issue('C', { title: 'Technical debt', number: 191, issueType: null, labels: [L('cleanup')], assignees: [U('someone')] })),
];
const data = { items } as ProjectData;
const run = (f: Parameters<typeof matcher>[0]) => {
	const m = matcher(f, { me: 'arshadm', priorityPrefix: 'priority/' });
	return m ? items.filter(m).map((i) => i.issue.id).join('') : 'all';
};

describe('filters (spec §4.6)', () => {
	it('no filter matches everything', () => {
		expect([run(undefined), run({}), run({ q: '  ', types: [], labels: [] })]).toEqual(['all', 'all', 'all']);
		expect(isActive({ q: 'x' })).toBe(true);
	});
	it('search: #number or all words in the title', () => {
		expect([run({ q: '#250' }), run({ q: '191' }), run({ q: 'gelu fix' }), run({ q: 'gelu observers' })]).toEqual(['B', 'C', 'A', '']);
	});
	it('type (and no type), labels (all of them), assignee, priority (and none)', () => {
		expect(run({ types: ['Bug', 'Task'] })).toBe('AB');
		expect(run({ types: [''] })).toBe('C');
		expect(run({ labels: ['area/kernels'] })).toBe('AB');
		expect(run({ labels: ['area/kernels', 'area/quant'] })).toBe('B');
		expect([run({ assignee: 'me' }), run({ assignee: 'none' }), run({ assignee: 'someone' })]).toEqual(['A', 'B', 'C']);
		expect([run({ priorities: ['high'] }), run({ priorities: ['', 'low'] })]).toEqual(['A', 'BC']);
		expect(run({ labels: ['area/kernels'], priorities: ['low'] })).toBe('B');
	});
	it('choices come from the project, priority labels apart', () => {
		const c = choices(data, 'priority/');
		expect(c.types).toEqual(['Bug', 'Task']);
		expect(c.labels).toEqual([['area/', ['area/kernels', 'area/quant']], ['Other', ['cleanup']]]);
		expect(c.people.map((p) => p.login)).toEqual(['arshadm', 'someone']);
		expect(c.priorities).toEqual(['high', 'low']);
	});
	it('notes moved issues the filter hides', () => {
		const m = matcher({ q: '#157' }, { me: null, priorityPrefix: 'priority/' });
		const plan = { summary: 'Moved #157 and 2 sub-issues to Sprint 1', steps: items.map((i) => ({ op: { op: 'setSprint' as const, itemId: i.id, fieldId: 'S', iterationId: 's1' }, undo: { op: 'clearField' as const, itemId: i.id, fieldId: 'S' } })) };
		expect(noteHidden(plan, data, m).summary).toBe('Moved #157 and 2 sub-issues to Sprint 1 (2 hidden by the filter)');
		expect(noteHidden(plan, data, null)).toBe(plan);
	});
});
