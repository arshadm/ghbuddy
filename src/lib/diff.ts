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

/** Hunks of one file's patch (the `patch` field of GitHub's PR files: `@@` lines on). */
export function parseHunks(patch: string): Hunk[] {
	return parseDiff(`diff --git a/f b/f\n${patch}`)[0]?.hunks ?? [];
}

/** One row of a side-by-side view: the old line on the left, the new on the right. */
export type SplitRow = { left?: DiffLine; right?: DiffLine };

/** A hunk's lines as side-by-side rows: context on both sides, and each run of
 *  deletions paired line by line with the additions that follow it. */
export function splitRows(lines: DiffLine[]): SplitRow[] {
	const rows: SplitRow[] = [];
	let i = 0;
	while (i < lines.length) {
		const l = lines[i];
		if (l.kind === 'ctx') {
			rows.push({ left: l, right: l });
			i++;
			continue;
		}
		const dels: DiffLine[] = [];
		const adds: DiffLine[] = [];
		while (i < lines.length && lines[i].kind === 'del') dels.push(lines[i++]);
		while (i < lines.length && lines[i].kind === 'add') adds.push(lines[i++]);
		for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] });
	}
	return rows;
}

/** Files' patches back into one unified diff (what Claude reads). */
export function joinPatches(files: { path: string; oldPath?: string; patch?: string }[]): string {
	return files
		.map((f) => {
			const old = f.oldPath ?? f.path;
			const head = `diff --git a/${old} b/${f.path}\n--- a/${old}\n+++ b/${f.path}\n`;
			return head + (f.patch ?? '(diff not loaded: too large or binary)') + '\n';
		})
		.join('');
}

/** One rendered row of a diff view: a hunk header, a split row, or a unified line. */
export type ViewRow =
	| { k: 'hunk'; header: string }
	| { k: 'split'; row: SplitRow }
	| { k: 'line'; line: DiffLine };

/** The rows a file's diff shows, in order, for either layout. */
export function viewRows(hunks: Hunk[], mode: 'split' | 'unified'): ViewRow[] {
	const out: ViewRow[] = [];
	for (const h of hunks) {
		out.push({ k: 'hunk', header: h.header });
		if (mode === 'split') for (const row of splitRows(h.lines)) out.push({ k: 'split', row });
		else for (const line of h.lines) out.push({ k: 'line', line });
	}
	return out;
}

/** Comment anchors ("SIDE:line") a row carries: deleted lines are LEFT (old),
 *  added RIGHT (new), context lines both. */
export function rowAnchors(r: ViewRow): string[] {
	const of = (l: DiffLine | undefined, side?: 'LEFT' | 'RIGHT'): string[] => {
		if (!l) return [];
		if (side) return [side === 'LEFT' ? `LEFT:${l.old}` : `RIGHT:${l.new}`];
		if (l.kind === 'del') return [`LEFT:${l.old}`];
		if (l.kind === 'add') return [`RIGHT:${l.new}`];
		return [`LEFT:${l.old}`, `RIGHT:${l.new}`];
	};
	if (r.k === 'split') return [...of(r.row.right, 'RIGHT'), ...of(r.row.left, 'LEFT')];
	if (r.k === 'line') return of(r.line);
	return [];
}

/** `items` in consecutive chunks of `size`. */
export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/** A diff cell text is searched in: a split row's new or old side, or a unified line. */
export type FindCell = 'new' | 'old' | 'line';
export type FindMatch = { row: number; cell: FindCell; start: number };

/** Where `query` occurs in a diff's rows, in reading order (a split row's new side,
 *  then its old side; a context line, the same on both sides, counts once, on the
 *  new side). Hunk headers aren't searched. At most `cap` matches. */
export function findInRows(rows: ViewRow[], query: string, caseSensitive: boolean, cap = 5000): FindMatch[] {
	const out: FindMatch[] = [];
	if (!query) return out;
	const q = caseSensitive ? query : query.toLowerCase();
	const scan = (text: string, row: number, cell: FindCell) => {
		const t = caseSensitive ? text : text.toLowerCase();
		for (let i = t.indexOf(q); i >= 0 && out.length < cap; i = t.indexOf(q, i + q.length)) out.push({ row, cell, start: i });
	};
	for (let i = 0; i < rows.length && out.length < cap; i++) {
		const r = rows[i];
		if (r.k === 'line') scan(r.line.text, i, 'line');
		else if (r.k === 'split') {
			if (r.row.right) scan(r.row.right.text, i, 'new');
			if (r.row.left && r.row.left !== r.row.right) scan(r.row.left.text, i, 'old');
		}
	}
	return out;
}

/** `text` cut into plain and matching pieces (for highlighting). */
export function findPieces(text: string, query: string, caseSensitive: boolean): { text: string; hit: boolean }[] {
	if (!query) return [{ text, hit: false }];
	const t = caseSensitive ? text : text.toLowerCase();
	const q = caseSensitive ? query : query.toLowerCase();
	const out: { text: string; hit: boolean }[] = [];
	let at = 0;
	for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) {
		if (i > at) out.push({ text: text.slice(at, i), hit: false });
		out.push({ text: text.slice(i, i + q.length), hit: true });
		at = i + q.length;
	}
	if (at < text.length || !out.length) out.push({ text: text.slice(at), hit: false });
	return out;
}
