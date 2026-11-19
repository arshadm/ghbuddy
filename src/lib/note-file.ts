// A note file: front matter naming the PR (so files read on their own in iCloud
// Drive or Finder make sense), then the note as Markdown.

export function noteFile(meta: { url: string; title: string }, markdown: string): string {
	if (!markdown.trim()) return '';
	return `---\npr: ${meta.url}\ntitle: ${JSON.stringify(meta.title)}\n---\n\n${markdown.trim()}\n`;
}

/** The note's Markdown, without the front matter. */
export function noteBody(file: string): string {
	const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(file);
	return (m ? file.slice(m[0].length) : file).trim();
}
