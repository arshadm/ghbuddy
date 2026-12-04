import { describe, expect, it } from 'vitest';
import { projectLabels, startProject } from './types';

describe('projectLabels', () => {
	it('uses titles, falling back to owner #n', () => {
		expect(projectLabels(['t/2', 't/3'], { 't/2': 'teenygrad' })).toEqual({ 't/2': 'teenygrad', 't/3': 't #3' });
	});
	it('disambiguates clashing titles', () => {
		expect(projectLabels(['a/1', 'b/1'], { 'a/1': 'Roadmap', 'b/1': 'Roadmap' })).toEqual({ 'a/1': 'Roadmap (a #1)', 'b/1': 'Roadmap (b #1)' });
	});
});

describe('startProject', () => {
	it('prefers the default while it is shown', () => {
		expect(startProject(['t/3', 't/2'], 't/2')).toBe('t/2');
		expect(startProject(['t/3', 't/2'], 't/9')).toBe('t/3');
		expect(startProject([], 't/2')).toBe(null);
	});
});
