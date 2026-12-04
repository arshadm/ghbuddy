// Small builders for project tests.
import type { Issue, Item, ParentRef } from './types';

export const SPRINT = 'F_sprint';
export const STATUS = 'F_status';

let n = 0;
export function issue(id: string, over: Partial<Issue> = {}): Issue {
	return {
		id,
		number: ++n,
		title: id,
		url: `https://github.com/o/r/issues/${n}`,
		state: 'OPEN',
		stateReason: null,
		updatedAt: '2026-12-01T00:00:00Z',
		repo: 'o/r',
		repoId: 'R',
		issueType: null,
		labels: [],
		assignees: [],
		parent: null,
		subIssues: [],
		subTotal: 0,
		subCompleted: 0,
		pullRequests: [],
		...over,
	};
}

export const ref = (i: Issue): ParentRef => ({ id: i.id, number: i.number, title: i.title, url: i.url, state: i.state, repo: i.repo, issueType: i.issueType });

/** An item; `sprint`/`status` set the field values. */
export function item(i: Issue, sprint?: string, status?: string): Item {
	const values: Record<string, string> = {};
	if (sprint) values[SPRINT] = sprint;
	if (status) values[STATUS] = status;
	return { id: `PVTI_${i.id}`, values, issue: i };
}

/** Link parent → children (sets parent refs and the parent's sub-issue order). */
export function link(parent: Issue, ...children: Issue[]) {
	parent.subIssues = children.map((c) => c.id);
	parent.subTotal = children.length;
	for (const c of children) c.parent = ref(parent);
}
