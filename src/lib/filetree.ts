// Changed files as a folder tree for the navigator. Folders with a single
// subfolder and no files are merged ("src/lib"), like GitHub's file tree.

export type TreeDir<F> = { kind: 'dir'; name: string; path: string; children: TreeNode<F>[] };
export type TreeFile<F> = { kind: 'file'; name: string; path: string; file: F };
export type TreeNode<F> = TreeDir<F> | TreeFile<F>;

export function fileTree<F>(files: F[], pathOf: (f: F) => string): TreeNode<F>[] {
	const root: TreeDir<F> = { kind: 'dir', name: '', path: '', children: [] };
	for (const f of files) {
		const parts = pathOf(f).split('/');
		let dir = root;
		for (const part of parts.slice(0, -1)) {
			const path = dir.path ? `${dir.path}/${part}` : part;
			let next = dir.children.find((c): c is TreeDir<F> => c.kind === 'dir' && c.name === part);
			if (!next) {
				next = { kind: 'dir', name: part, path, children: [] };
				dir.children.push(next);
			}
			dir = next;
		}
		dir.children.push({ kind: 'file', name: parts[parts.length - 1], path: pathOf(f), file: f });
	}
	return tidy(root).children;
}

function tidy<F>(dir: TreeDir<F>): TreeDir<F> {
	let children = dir.children.map((c) => (c.kind === 'dir' ? merge(tidy(c)) : c));
	children = children.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
	return { ...dir, children };
}

function merge<F>(dir: TreeDir<F>): TreeDir<F> {
	const only = dir.children.length === 1 ? dir.children[0] : null;
	if (only?.kind === 'dir') return merge({ ...only, name: `${dir.name}/${only.name}` });
	return dir;
}

/** Files in the order the tree shows them (for next/previous file). */
export function treeOrder<F>(nodes: TreeNode<F>[]): F[] {
	return nodes.flatMap((n) => (n.kind === 'file' ? [n.file] : treeOrder(n.children)));
}
