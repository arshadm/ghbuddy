// Typed wrappers over the Rust commands (src-tauri/src/github.rs, claude.rs).
// GitHub's JSON is passed through as-is: these types name the fields the UI reads.
import { Channel, invoke } from '@tauri-apps/api/core';

export type Viewer = { login: string; name: string | null; avatarUrl: string };
export type Actor = { login: string; avatarUrl?: string } | null;
export type CheckState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;
export type ReviewDecision = 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;

export type PrSummary = {
	number: number;
	title: string;
	url: string;
	isDraft: boolean;
	createdAt: string;
	updatedAt: string;
	additions: number;
	deletions: number;
	reviewDecision: ReviewDecision;
	author: Actor;
	repository: { nameWithOwner: string };
	commits: { nodes: { commit: { statusCheckRollup: { state: CheckState } | null } }[] };
};

export type Inbox = {
	review: { nodes: PrSummary[] };
	reviewed: { nodes: PrSummary[] };
	mine: { nodes: PrSummary[] };
};

export type CheckContext =
	| { __typename: 'CheckRun'; name: string; conclusion: string | null; status: string; detailsUrl: string | null }
	| { __typename: 'StatusContext'; context: string; state: string; targetUrl: string | null };

export type PrDetail = {
	id: string;
	number: number;
	title: string;
	body: string;
	url: string;
	state: 'OPEN' | 'CLOSED' | 'MERGED';
	isDraft: boolean;
	mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
	createdAt: string;
	updatedAt: string;
	additions: number;
	deletions: number;
	changedFiles: number;
	baseRefName: string;
	headRefName: string;
	headRefOid: string;
	reviewDecision: ReviewDecision;
	author: Actor;
	reviewRequests: { nodes: { requestedReviewer: { login?: string; name?: string } | null }[] };
	reviews: { nodes: { author: Actor; state: string; body: string; submittedAt: string }[] };
	comments: { nodes: { author: Actor; body: string; createdAt: string }[] };
	files: { nodes: { path: string; additions: number; deletions: number; changeType: string }[] };
	commits: {
		nodes: { commit: { oid: string; statusCheckRollup: { state: CheckState; contexts: { nodes: CheckContext[] } } | null } }[];
	};
};

export type WorkflowRun = {
	id: number;
	name: string;
	display_title: string;
	run_number: number;
	event: string;
	status: string;
	conclusion: string | null;
	head_branch: string;
	head_sha: string;
	html_url: string;
	created_at: string;
	updated_at: string;
	actor: { login: string; avatar_url: string } | null;
};

export type Job = {
	id: number;
	name: string;
	status: string;
	conclusion: string | null;
	started_at: string | null;
	completed_at: string | null;
	html_url: string;
	steps?: { name: string; status: string; conclusion: string | null; number: number }[];
};

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
export type ReviewComment = { path: string; line: number; side: 'LEFT' | 'RIGHT'; body: string };

export type Repo = { owner: string; name: string };

export function parseRepo(nameWithOwner: string): Repo {
	const [owner, name] = nameWithOwner.split('/');
	return { owner, name };
}

export const gh = {
	authStatus: (ghPath?: string) => invoke<Viewer>('auth_status', { ghPath: ghPath || null }),
	inbox: () => invoke<Inbox>('inbox'),
	recentRepos: () => invoke<{ nameWithOwner: string }[]>('recent_repos'),
	prDetail: (r: Repo, number: number) => invoke<PrDetail>('pr_detail', { owner: r.owner, repo: r.name, number }),
	prDiff: (r: Repo, number: number) => invoke<string>('pr_diff', { owner: r.owner, repo: r.name, number }),
	prReview: (r: Repo, number: number, event: ReviewEvent, body: string, commitId: string | null, comments: ReviewComment[]) =>
		invoke('pr_review', { review: { owner: r.owner, repo: r.name, number, event, body, commitId, comments } }),
	runs: (r: Repo, branch?: string) => invoke<WorkflowRun[]>('runs', { owner: r.owner, repo: r.name, branch: branch || null }),
	runJobs: (r: Repo, runId: number) => invoke<Job[]>('run_jobs', { owner: r.owner, repo: r.name, runId }),
	jobLog: (r: Repo, jobId: number) => invoke<string>('job_log', { owner: r.owner, repo: r.name, jobId }),
	runAction: (r: Repo, runId: number, action: 'rerun' | 'rerun-failed' | 'cancel') =>
		invoke('run_action', { owner: r.owner, repo: r.name, runId, action }),
};

export type ClaudeEvent = { type: string; [k: string]: unknown };

export const claude = {
	locate: (path?: string) => invoke<{ path: string; version: string }>('claude_locate', { path: path || null }),
	review(opts: { id: string; prompt: string; system?: string; model?: string; path?: string; onEvent: (e: ClaudeEvent) => void }) {
		const channel = new Channel<ClaudeEvent>();
		channel.onmessage = opts.onEvent;
		return invoke<void>('claude_review', {
			id: opts.id,
			prompt: opts.prompt,
			system: opts.system || null,
			model: opts.model || null,
			path: opts.path || null,
			onEvent: channel,
		});
	},
	cancel: (id: string) => invoke<void>('claude_cancel', { id }),
};

/** Error from a command (a plain string) or anything else, as text. */
export function errorText(e: unknown): string {
	return typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
