// What Claude is asked when reviewing a PR.
import type { PrDetail } from './api';

/** Diffs past this many characters are cut (with a note), to keep the prompt reasonable. */
const MAX_DIFF = 400_000;

export const reviewSystemPrompt = `You are reviewing a GitHub pull request for the user, who will decide what to post.
Be concrete and brief. Lead with anything that would block merging (bugs, security issues, data loss, broken behaviour),
then risks and questions, then optional suggestions. Cite locations as \`path:line\` using new-file line numbers.
Skip praise and restating what the PR does unless it helps. Use GitHub-flavoured markdown.`;

export function reviewPrompt(pr: PrDetail, diff: string, focus: string): string {
	const cut = diff.length > MAX_DIFF;
	return [
		`# Pull request ${pr.number}: ${pr.title}`,
		`Branch: ${pr.headRefName} → ${pr.baseRefName}, by ${pr.author?.login ?? 'unknown'}`,
		'',
		'## Description',
		pr.body?.trim() || '(none)',
		'',
		focus.trim() ? `## What the reviewer wants you to focus on\n${focus.trim()}\n` : '',
		'## Diff',
		'```diff',
		cut ? diff.slice(0, MAX_DIFF) : diff,
		'```',
		cut ? `\n(The diff was cut at ${MAX_DIFF} characters; say so if that limits the review.)` : '',
	].join('\n');
}

export const fileReviewSystemPrompt = `You are reviewing one file of a GitHub pull request for the user, who will decide what to post.
Focus on this file's changes. Be concrete and brief: bugs, security issues and broken behaviour first, then risks and questions,
then optional suggestions. Cite new-file line numbers as \`L<n>\`. Skip praise and restating the change. Use GitHub-flavoured markdown.`;

/** Full file contents past this many characters are cut (with a note). */
const MAX_FILE = 300_000;

export function fileReviewPrompt(o: {
	pr: PrDetail;
	path: string;
	patch: string;
	/** The file's new version, if included. */
	content: string | null;
	context: string;
	includePr: boolean;
}): string {
	const cut = o.content !== null && o.content.length > MAX_FILE;
	const fence = (s: string) => '`'.repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
	const content = o.content === null ? null : cut ? o.content.slice(0, MAX_FILE) : o.content;
	return [
		`# Review of \`${o.path}\` in pull request ${o.pr.number}: ${o.pr.title}`,
		o.includePr ? `\n## Pull request description\n${o.pr.body?.trim() || '(none)'}\n` : '',
		o.context.trim() ? `## Context from the reviewer\n${o.context.trim()}\n` : '',
		'## Diff of this file',
		fence(o.patch) + 'diff',
		o.patch,
		fence(o.patch),
		content === null
			? ''
			: ['', `## The whole file after the change${cut ? ` (cut at ${MAX_FILE} characters)` : ''}`, fence(content), content, fence(content)].join('\n'),
	].join('\n');
}
