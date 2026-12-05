import { describe, expect, it } from 'vitest';
import { addDays, nextSprint, boardSprint, classifySprints, covers, localToday, sprintRange, sprintWhen } from './sprints';
import type { Iteration } from './types';

const it7 = (id: string, startDate: string, completed = false): Iteration => ({ id, title: id, startDate, duration: 7, completed });
const S = [it7('s1', '2026-12-07'), it7('s2', '2026-12-14'), it7('s3', '2026-12-21'), it7('s4', '2026-12-28')];

describe('sprints', () => {
	it('adds days across months and years', () => {
		expect(addDays('2026-12-28', 6)).toBe('2027-01-03');
		expect(addDays('2026-03-28', 3)).toBe('2026-03-31');
	});
	it('covers start inclusive, end exclusive', () => {
		expect(covers(S[0], '2026-12-07')).toBe(true);
		expect(covers(S[0], '2026-12-13')).toBe(true);
		expect(covers(S[0], '2026-12-14')).toBe(false);
	});
	it('before the first sprint: no current, all upcoming', () => {
		const g = classifySprints(S, '2026-12-04');
		expect(g.current).toBeNull();
		expect(g.upcoming.map((i) => i.id)).toEqual(['s1', 's2', 's3', 's4']);
		expect(boardSprint(S, '2026-12-04')?.id).toBe('s1');
	});
	it('mid-sprint and on boundaries', () => {
		const g = classifySprints(S, '2026-12-14');
		expect(g.current?.id).toBe('s2');
		expect(g.past.map((i) => i.id)).toEqual(['s1']);
		expect(g.upcoming.map((i) => i.id)).toEqual(['s3', 's4']);
	});
	it('completed iterations are past, newest first', () => {
		const g = classifySprints([it7('a', '2026-11-23', true), it7('b', '2026-11-30', true), ...S], '2026-12-09');
		expect(g.past.map((i) => i.id)).toEqual(['b', 'a']);
		expect(g.current?.id).toBe('s1');
	});
	it('after the last sprint: board shows the most recent past', () => {
		expect(boardSprint(S, '2027-02-01')?.id).toBe('s4');
	});
	it('a gap between sprints: board shows the next one', () => {
		const gap = [it7('a', '2026-12-01'), it7('b', '2026-12-15')];
		expect(classifySprints(gap, '2026-12-10').current).toBeNull();
		expect(boardSprint(gap, '2026-12-10')?.id).toBe('b');
	});
	it('a saved board sprint wins while it exists', () => {
		expect(boardSprint(S, '2026-12-09', 's3')?.id).toBe('s3');
		expect(boardSprint(S, '2026-12-09', 'gone')?.id).toBe('s1');
	});
	it('local today uses the local calendar', () => {
		expect(localToday(new Date(2026, 11, 4, 23, 59))).toBe('2026-12-04');
		expect(localToday(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
	});
	it('formats ranges and timing', () => {
		expect(sprintRange(S[0])).toBe("7–13 Dec");
		expect(sprintRange(S[3])).toBe("28 Dec–3 Jan");
		expect(sprintWhen(S[0], '2026-12-04')).toBe("starts Mon 7 Dec");
		expect(sprintWhen(S[0], '2026-12-09')).toBe('ends in 4 days');
		expect(sprintWhen(S[0], '2026-12-12')).toBe('ends tomorrow');
		expect(sprintWhen(S[0], '2026-12-13')).toBe('ends today');
		expect(sprintWhen(S[0], '2026-12-16')).toBe('ended 3 days ago');
	});
});

describe('nextSprint', () => {
	it('follows the last sprint, numbered on', () => {
		expect(nextSprint([it7('Sprint 3', '2026-12-07'), it7('Sprint 4', '2026-12-28'), it7('Sprint 2', '2026-11-30')], 7, '2026-12-05')).toEqual({ title: 'Sprint 5', startDate: '2027-01-04', duration: 7 });
		expect(nextSprint([it7('Kickoff', '2026-01-01')], 7, 'x').title).toBe('Sprint 2');
		expect(nextSprint([], 14, '2026-12-05')).toEqual({ title: 'Sprint 1', startDate: '2026-12-05', duration: 14 });
	});
});
