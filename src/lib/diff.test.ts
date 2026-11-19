import { describe, expect, it } from 'vitest';
import { joinPatches, parseDiff, parseHunks, splitRows } from './diff';

const sample = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@ export function a() {
 one
-two
+deux
+trois
 four
\\ No newline at end of file
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..333
--- /dev/null
+++ b/new.txt
@@ -0,0 +1 @@
+hello
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/x.png b/x.png
Binary files a/x.png and b/x.png differ
diff --git a/from.ts b/to.ts
similarity index 100%
rename from from.ts
rename to to.ts
`;

describe('parseDiff', () => {
	const files = parseDiff(sample);

	it('splits files with their status', () => {
		expect(files.map((f) => [f.path, f.status])).toEqual([
			['src/a.ts', 'modified'],
			['new.txt', 'added'],
			['old.txt', 'deleted'],
			['x.png', 'modified'],
			['to.ts', 'renamed'],
		]);
		expect(files[3].binary).toBe(true);
		expect(files[4].oldPath).toBe('from.ts');
	});

	it('numbers lines on each side', () => {
		const lines = files[0].hunks[0].lines;
		expect(lines).toEqual([
			{ kind: 'ctx', text: 'one', old: 1, new: 1 },
			{ kind: 'del', text: 'two', old: 2 },
			{ kind: 'add', text: 'deux', new: 2 },
			{ kind: 'add', text: 'trois', new: 3 },
			{ kind: 'ctx', text: 'four', old: 3, new: 4 },
		]);
		expect([files[0].additions, files[0].deletions]).toEqual([2, 1]);
	});

	it('handles added and deleted files', () => {
		expect(files[1].hunks[0].lines).toEqual([{ kind: 'add', text: 'hello', new: 1 }]);
		expect(files[2].hunks[0].lines).toEqual([{ kind: 'del', text: 'bye', old: 1 }]);
	});
});

describe('parseHunks', () => {
	it('parses a GitHub file patch', () => {
		const h = parseHunks('@@ -1,2 +1,2 @@\n a\n-b\n+c');
		expect(h).toHaveLength(1);
		expect(h[0].lines.map((l) => [l.kind, l.old, l.new])).toEqual([
			['ctx', 1, 1],
			['del', 2, undefined],
			['add', undefined, 2],
		]);
	});
});

describe('splitRows', () => {
	it('pairs deletions with the additions after them', () => {
		const lines = parseHunks('@@ -1,4 +1,3 @@\n a\n-b\n-c\n+B\n d\n+e')[0].lines;
		expect(splitRows(lines).map((r) => [r.left?.text, r.right?.text])).toEqual([
			['a', 'a'],
			['b', 'B'],
			['c', undefined],
			['d', 'd'],
			[undefined, 'e'],
		]);
	});
});

describe('joinPatches', () => {
	it('round-trips through parseDiff', () => {
		const text = joinPatches([{ path: 'x.ts', patch: '@@ -1 +1 @@\n-a\n+b' }, { path: 'n.ts', oldPath: 'o.ts', patch: '@@ -1 +1 @@\n-c\n+d' }]);
		expect(parseDiff(text).map((f) => [f.path, f.oldPath, f.additions])).toEqual([
			['x.ts', 'x.ts', 1],
			['n.ts', 'o.ts', 1],
		]);
	});
});
