import { describe, expect, it } from 'vitest';
import { boardColumns, boardLanes, type LaneEpic } from './board';
import { issue, item, SPRINT, STATUS } from './fixtures';
import type { SelectField } from './types';

const status: SelectField = { kind: 'singleSelect', id: STATUS, name: 'Status', options: ['Backlog', 'Todo', 'In Progress', 'In Review', 'Done'].map((n) => ({ id: n, name: n, color: '' })) };
const roles = { backlog: 'Backlog', todo: 'Todo', done: 'Done' };

describe('boardColumns', () => {
	it('places cards by status, closed always in Done, odd ones flagged', () => {
		const items = [
			item(issue('a'), 's1', 'Todo'),
			item(issue('b'), 's1', 'In Progress'),
			item(issue('c', { state: 'CLOSED' }), 's1', 'In Review'),
			item(issue('d'), 's1', 'Backlog'),
			item(issue('e'), 's1'),
			item(issue('f'), 's1', 'Done'),
			item(issue('g', { state: 'CLOSED' }), 's1', 'Done'),
			item(issue('h'), 's2', 'Todo'),
		];
		const cols = boardColumns(items, SPRINT, 's1', status, roles);
		expect(cols.map((c) => c.name)).toEqual(['Todo', 'In Progress', 'In Review', 'Done']);
		const at = (n: string) => cols.find((c) => c.name === n)!.cards.map((c) => [c.item.issue.id, c.note]);
		expect(at('Todo')).toEqual([['a', null], ['d', 'backlog'], ['e', 'noStatus']]);
		expect(at('In Progress')).toEqual([['b', null]]);
		expect(at('In Review')).toEqual([]);
		expect(at('Done')).toEqual([['c', { closedWithStatus: 'In Review' }], ['f', 'openInDone'], ['g', null]]);
	});
});

describe('boardLanes', () => {
	it('groups by epic in epic order, No epic last, keeping columns', () => {
		const items = [item(issue('x'), 's1', 'Todo'), item(issue('y'), 's1', 'Done'), item(issue('z'), 's1', 'In Progress'), item(issue('w'), 's1', 'Todo')];
		const cols = boardColumns(items, SPRINT, 's1', status, roles);
		const epics: Record<string, LaneEpic | null> = {
			x: { id: 'E2', title: 'Second', number: 2, color: '#000', rank: 5 },
			y: { id: 'E1', title: 'First', number: 1, color: '#000', rank: 1 },
			z: null,
			w: { id: 'E2', title: 'Second', number: 2, color: '#000', rank: 5 },
		};
		const lanes = boardLanes(cols, (i) => epics[i.issue.id], 'Done');
		expect(lanes.map((l) => `${l.title}:${l.done}/${l.total}`)).toEqual(['First:1/1', 'Second:0/2', 'No epic:0/1']);
		expect(lanes[1].columns.map((c) => c.cards.map((k) => k.item.issue.id))).toEqual([['x', 'w'], [], [], []]);
	});
});
