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
