// Typed wrappers over the Rust commands (src-tauri/src/github.rs, claude.rs).
// GitHub's JSON is passed through as-is: these types name the fields the UI reads.
import { Channel, invoke } from '@tauri-apps/api/core';
import type { Op, OpResult, ProjectData, ProjectSummary } from './project/types';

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
	/** Branches: a PR whose base is another PR's head (same repo) is stacked on it. */
	baseRefName: string;
	headRefName: string;
	/** Head branch in a fork: never a base for a stacked PR. */
	isCrossRepository: boolean;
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
	baseRefOid: string;
	headRefOid: string;
	reviewDecision: ReviewDecision;
	author: Actor;
	reviewRequests: { nodes: { requestedReviewer: { login?: string; name?: string } | null }[] };
	reviews: { nodes: { author: Actor; state: string; body: string; submittedAt: string }[] };
	/** The viewer's draft review, if they have one (only they can see it). */
	pending: { nodes: { id: string; body: string }[] };
	reviewThreads: { nodes: ReviewThread[] };
	comments: { nodes: { author: Actor; body: string; createdAt: string }[] };
	files: { nodes: { path: string; additions: number; deletions: number; changeType: string }[] };
	commits: {
		nodes: { commit: { oid: string; statusCheckRollup: { state: CheckState; contexts: { nodes: CheckContext[] } } | null } }[];
	};
};

/** One changed file (REST `pulls/{n}/files`). No `patch`: too large for GitHub to diff, or binary. */
export type PrFile = {
	filename: string;
	previous_filename?: string;
	status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
	additions: number;
	deletions: number;
	changes: number;
	patch?: string;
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

export type ViewedState = 'VIEWED' | 'UNVIEWED' | 'DISMISSED';

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
export type DiffSide = 'LEFT' | 'RIGHT';

export type ThreadComment = {
	id: string;
	body: string;
	createdAt: string;
	/** PENDING: in the viewer's draft review, not published yet. */
	state: 'PENDING' | 'SUBMITTED' | string;
	url: string;
	viewerCanUpdate: boolean;
	viewerCanDelete: boolean;
	author: Actor;
};

export type ReviewThread = {
	id: string;
	path: string;
	/** Null when the thread's line is no longer in the diff (outdated). */
	line: number | null;
	startLine: number | null;
	diffSide: DiffSide;
	isOutdated: boolean;
	isResolved: boolean;
	viewerCanReply: boolean;
	viewerCanResolve: boolean;
	viewerCanUnresolve: boolean;
	comments: { nodes: ThreadComment[] };
};

export type Repo = { owner: string; name: string };

export function parseRepo(nameWithOwner: string): Repo {
	const [owner, name] = nameWithOwner.split('/');
	return { owner, name };
}

export const gh = {
	authStatus: (ghPath?: string) => invoke<Viewer>('auth_status', { ghPath: ghPath || null }),
	inbox: (owners: string[]) => invoke<Inbox>('inbox', { owners }),
	owners: () => invoke<string[]>('owners'),
	recentRepos: () => invoke<{ nameWithOwner: string }[]>('recent_repos'),
	prDetail: (r: Repo, number: number) => invoke<PrDetail>('pr_detail', { owner: r.owner, repo: r.name, number }),
	prFiles: (r: Repo, number: number) => invoke<PrFile[]>('pr_files', { owner: r.owner, repo: r.name, number }),
	/** path → VIEWED | UNVIEWED | DISMISSED (viewed, then changed since). */
	viewedStates: (r: Repo, number: number) => invoke<Record<string, ViewedState>>('viewed_states', { owner: r.owner, repo: r.name, number }),
	setViewed: (prId: string, path: string, viewed: boolean) => invoke<void>('set_viewed', { prId, path, viewed }),
	fileContent: (r: Repo, path: string, rev: string) => invoke<string>('file_content', { owner: r.owner, repo: r.name, path, rev }),
	/** `base`: the PR's base commit (the merge base is found from it). */
	fileDiff: (r: Repo, path: string, oldPath: string | null, base: string, head: string) =>
		invoke<string>('file_diff', { owner: r.owner, repo: r.name, path, oldPath, base, head }),
	// Reviews go through the viewer's pending (draft) review on GitHub; these return its id.
	reviewComment: (c: { prId: string; reviewId: string | null; commit: string; path: string; line: number; side: DiffSide; body: string }) =>
		invoke<string>('review_comment', { comment: c }),
	reviewReply: (prId: string, reviewId: string | null, commit: string, threadId: string, body: string) =>
		invoke<string>('review_reply', { prId, reviewId, commit, threadId, body }),
	reviewEditComment: (commentId: string, body: string) => invoke<void>('review_edit_comment', { commentId, body }),
	reviewDeleteComment: (commentId: string) => invoke<void>('review_delete_comment', { commentId }),
	reviewSaveBody: (reviewId: string, body: string) => invoke<void>('review_save_body', { reviewId, body }),
	reviewSubmit: (prId: string, reviewId: string | null, commit: string, event: ReviewEvent, body: string) =>
		invoke<void>('review_submit', { prId, reviewId, commit, event, body }),
	reviewDiscard: (reviewId: string) => invoke<void>('review_discard', { reviewId }),
	threadResolve: (threadId: string, resolved: boolean) => invoke<void>('thread_resolve', { threadId, resolved }),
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

export type NotesLocation = { dir: string; defaultDir: string; isDefault: boolean; icloud: boolean };

/** Per-PR notes: Markdown files in GHBuddy's data folder (iCloud Drive on macOS by default). */
export const notes = {
	load: (r: Repo, number: number) => invoke<{ text: string; updated: number | null }>('note_load', { owner: r.owner, repo: r.name, number }),
	save: (r: Repo, number: number, text: string) => invoke<void>('note_save', { owner: r.owner, repo: r.name, number, text }),
	location: () => invoke<NotesLocation>('notes_location'),
	setLocation: (dir: string | null) => invoke<NotesLocation>('notes_set_location', { dir }),
};

export const projects = {
	/** Open projects of these owners (orgs or users). */
	list: (owners: string[]) => invoke<ProjectSummary[]>('projects_list', { owners }),
	/** One project's fields and issue items. */
	load: (owner: string, number: number) => invoke<ProjectData>('project_load', { owner, number }),
	/** Apply ops in order; one result per op (GitHub runs later ops even if one fails). */
	apply: (projectId: string, ops: Op[]) => invoke<OpResult[]>('project_apply', { projectId, ops }),
	/** Add the next sprint to an iteration field (after the last, same length); its sprints after. */
	addSprint: (fieldId: string, today: string) => invoke<import('./project/types').Iteration[]>('sprint_add', { fieldId, today }),
};

export type IssueComment = { id: string; body: string; createdAt: string; url: string; author: { login: string; avatarUrl: string } | null; viewerCanUpdate: boolean };
export type IssueDetail = {
	id: string;
	number: number;
	title: string;
	url: string;
	state: 'OPEN' | 'CLOSED';
	stateReason: string | null;
	body: string;
	createdAt: string;
	author: { login: string; avatarUrl: string } | null;
	repository: { id: string; nameWithOwner: string };
	issueType: { id: string; name: string; color: string } | null;
	labels: { nodes: { id: string; name: string; color: string }[] };
	assignees: { nodes: { id: string; login: string; avatarUrl: string }[] };
	parent: { id: string; number: number; title: string; url: string; state: string } | null;
	subIssues: { nodes: { id: string; number: number; title: string; url: string; state: 'OPEN' | 'CLOSED'; issueType: { id: string; name: string; color: string } | null; repository: { nameWithOwner: string } }[] };
	closedByPullRequestsReferences: { nodes: { number: number; title: string; url: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; isDraft: boolean; repository: { nameWithOwner: string } }[] };
	comments: { totalCount: number; pageInfo: { hasPreviousPage: boolean; startCursor: string | null }; nodes: IssueComment[] };
};
export type RepoMeta = {
	id: string;
	nameWithOwner: string;
	labels: { nodes: { id: string; name: string; color: string; description: string | null }[] };
	issueTypes: { nodes: { id: string; name: string; color: string; description: string | null }[] };
	assignableUsers: { nodes: { id: string; login: string; name: string | null; avatarUrl: string }[] };
};

export type NewIssueExtra = { body?: string; labelIds?: string[]; assigneeIds?: string[] };

export const issues = {
	detail: (id: string, before: string | null = null) => invoke<IssueDetail>('issue_detail', { id, before }),
	repoMeta: (r: Repo) => invoke<RepoMeta>('repo_meta', { owner: r.owner, name: r.name }),
	update: (id: string, edit: { title?: string; body?: string }) => invoke<void>('issue_update', { id, title: edit.title ?? null, body: edit.body ?? null }),
	setType: (id: string, typeId: string | null) => invoke<void>('issue_set_type', { id, typeId }),
	labels: (id: string, add: string[], remove: string[]) => invoke<void>('issue_labels', { id, add, remove }),
	assignees: (id: string, add: string[], remove: string[]) => invoke<void>('issue_assignees', { id, add, remove }),
	comment: (id: string, body: string) => invoke<IssueComment>('issue_comment', { id, body }),
	/** Create an issue in the project; `extra` is what the create dialog adds. */
	create: (projectId: string, repoId: string, title: string, typeId: string | null, parentId: string | null, extra?: NewIssueExtra) =>
		invoke<import('./project/types').Item>('issue_create', { projectId, repoId, title, typeId, parentId, extra: extra ?? null }),
};
