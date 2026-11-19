import { describe, expect, it } from 'vitest';
import { parseDiff } from './diff';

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
