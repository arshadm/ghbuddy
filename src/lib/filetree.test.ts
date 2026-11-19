import { describe, expect, it } from 'vitest';
import { fileTree, treeOrder, type TreeNode } from './filetree';

const show = (nodes: TreeNode<string>[]): unknown => nodes.map((n) => (n.kind === 'file' ? n.name : { [n.name]: show(n.children) }));

describe('fileTree', () => {
	const files = ['src/lib/a.ts', 'src/lib/b/c.ts', 'README.md', 'src/main.ts', 'docs/x/y/z.md'];
	const tree = fileTree(files, (f) => f);

	it('nests folders, folders first, merging single-folder chains', () => {
		expect(show(tree)).toEqual([{ 'docs/x/y': ['z.md'] }, { src: [{ lib: [{ b: ['c.ts'] }, 'a.ts'] }, 'main.ts'] }, 'README.md']);
	});

	it('lists files in display order', () => {
		expect(treeOrder(tree)).toEqual(['docs/x/y/z.md', 'src/lib/b/c.ts', 'src/lib/a.ts', 'src/main.ts', 'README.md']);
	});
});
