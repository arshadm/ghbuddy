// Unified diff (GitHub's application/vnd.github.diff) into files, hunks and
// numbered lines: what the diff view renders and line comments anchor to.

export type DiffLine = {
	kind: 'add' | 'del' | 'ctx';
	text: string;
	/** Line in the old file (deleted and context lines). */
	old?: number;
	/** Line in the new file (added and context lines). */
	new?: number;
};

export type Hunk = { header: string; lines: DiffLine[] };

export type DiffFile = {
	/** New path (old path for a deletion). */
	path: string;
	oldPath: string;
	status: 'added' | 'deleted' | 'renamed' | 'modified';
	binary: boolean;
	hunks: Hunk[];
	additions: number;
	deletions: number;
};

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function stripPrefix(p: string) {
	return p.replace(/^[ab]\//, '');
}

export function parseDiff(text: string): DiffFile[] {
	const files: DiffFile[] = [];
	let file: DiffFile | null = null;
	let hunk: Hunk | null = null;
	let oldLn = 0;
	let newLn = 0;

	for (const line of text.split('\n')) {
		if (line.startsWith('diff --git ')) {
			const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
			file = {
				path: m?.[2] ?? '',
				oldPath: m?.[1] ?? '',
				status: 'modified',
				binary: false,
				hunks: [],
				additions: 0,
				deletions: 0,
			};
			files.push(file);
			hunk = null;
			continue;
		}
		if (!file) continue;

		if (!hunk) {
			if (line.startsWith('new file mode')) file.status = 'added';
			else if (line.startsWith('deleted file mode')) file.status = 'deleted';
			else if (line.startsWith('rename from ')) {
				file.status = 'renamed';
				file.oldPath = line.slice('rename from '.length);
			} else if (line.startsWith('rename to ')) file.path = line.slice('rename to '.length);
			else if (line.startsWith('Binary files ')) file.binary = true;
			else if (line.startsWith('--- ') && line !== '--- /dev/null') file.oldPath = stripPrefix(line.slice(4));
			else if (line.startsWith('+++ ') && line !== '+++ /dev/null') file.path = stripPrefix(line.slice(4));
			if (file.status === 'deleted') file.path = file.oldPath;
		}

		const h = HUNK.exec(line);
		if (h) {
			oldLn = Number(h[1]);
			newLn = Number(h[2]);
			hunk = { header: line, lines: [] };
			file.hunks.push(hunk);
			continue;
		}
		if (!hunk) continue;

		const c = line[0];
		if (c === '+') {
			hunk.lines.push({ kind: 'add', text: line.slice(1), new: newLn++ });
			file.additions++;
		} else if (c === '-') {
			hunk.lines.push({ kind: 'del', text: line.slice(1), old: oldLn++ });
			file.deletions++;
		} else if (c === ' ') {
			hunk.lines.push({ kind: 'ctx', text: line.slice(1), old: oldLn++, new: newLn++ });
		}
		// "\ No newline at end of file" and the trailing empty line: skipped.
	}
	return files;
}
