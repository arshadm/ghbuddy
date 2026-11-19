import { describe, expect, it } from 'vitest';
import type { PrDetail } from './api';
import { fileReviewPrompt } from './review-prompt';

const pr = { number: 7, title: 'Add einsum', body: 'Implements einsum.' } as PrDetail;

describe('fileReviewPrompt', () => {
	it('includes what was asked for', () => {
		const p = fileReviewPrompt({ pr, path: 'src/a.rs', patch: '@@ -1 +1 @@\n-a\n+b', content: 'b\n', context: 'Check overflow', includePr: true });
		expect(p).toContain('Implements einsum.');
		expect(p).toContain('Check overflow');
		expect(p).toContain('The whole file after the change');
	});

	it('leaves out what was not', () => {
		const p = fileReviewPrompt({ pr, path: 'src/a.rs', patch: '+b', content: null, context: ' ', includePr: false });
		expect(p).not.toContain('Implements einsum.');
		expect(p).not.toContain('Context from the reviewer');
		expect(p).not.toContain('The whole file');
	});

	it('fences content containing backticks with a longer fence', () => {
		const content = 'doc:\n```rust\nlet x = 1;\n```\n';
		const p = fileReviewPrompt({ pr, path: 'README.md', patch: '+x', content, context: '', includePr: false });
		expect(p).toContain('````\n' + content + '\n````');
	});
});
