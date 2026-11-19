import { describe, expect, it } from 'vitest';
import { applyOrder, move } from './order';

const id = (s: string) => s;

describe('applyOrder', () => {
	it('puts new items first, then the saved order', () => {
		expect(applyOrder(['a', 'b', 'c', 'd'], ['c', 'a'], id)).toEqual(['b', 'd', 'c', 'a']);
	});
	it('ignores saved keys that are gone', () => {
		expect(applyOrder(['a', 'b'], ['x', 'b', 'a'], id)).toEqual(['b', 'a']);
	});
	it('keeps incoming order with nothing saved', () => {
		expect(applyOrder(['a', 'b'], [], id)).toEqual(['a', 'b']);
	});
});

describe('move', () => {
	// `to` is a gap index: 0 is before the first item, length is after the last.
	it('moves down', () => expect(move(['a', 'b', 'c', 'd'], 0, 3)).toEqual(['b', 'c', 'a', 'd']));
	it('moves to the end', () => expect(move(['a', 'b', 'c'], 0, 3)).toEqual(['b', 'c', 'a']));
	it('moves up', () => expect(move(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']));
	it('no-op in place', () => expect(move(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']));
	it('no-op just after itself', () => expect(move(['a', 'b', 'c'], 1, 2)).toEqual(['a', 'b', 'c']));
});
