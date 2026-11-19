import { describe, expect, it } from 'vitest';
import { noteBody, noteFile } from './note-file';

const meta = { url: 'https://github.com/o/r/pull/1', title: 'Fix "quotes": and colons' };

describe('note files', () => {
	it('round-trips the body through the front matter', () => {
		const file = noteFile(meta, '# Plan\n\n- [ ] check tests\n');
		expect(file.startsWith('---\npr: https://github.com/o/r/pull/1\ntitle: "Fix \\"quotes\\": and colons"\n---\n')).toBe(true);
		expect(noteBody(file)).toBe('# Plan\n\n- [ ] check tests');
	});
	it('writes nothing for an empty note', () => {
		expect(noteFile(meta, '  \n')).toBe('');
	});
	it('reads files without front matter as they are', () => {
		expect(noteBody('just text\n')).toBe('just text');
		expect(noteBody('')).toBe('');
	});
	it('keeps a horizontal rule in the body', () => {
		expect(noteBody(noteFile(meta, 'a\n\n---\n\nb'))).toBe('a\n\n---\n\nb');
	});
});
