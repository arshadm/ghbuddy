// The project data from `project_load` (src-tauri/src/projects.rs), and the
// view models built from it. Spec: docs/specs/issues-and-projects.md.

export type Iteration = { id: string; title: string; startDate: string; duration: number; completed: boolean };
export type SelectOption = { id: string; name: string; color: string };

export type IterationField = { kind: 'iteration'; id: string; name: string; duration: number; startDay: number; iterations: Iteration[] };
export type SelectField = { kind: 'singleSelect'; id: string; name: string; options: SelectOption[] };
export type Field = IterationField | SelectField;

export type IssueType = { id: string | null; name: string; color: string };
export type Label = { id: string; name: string; color: string };
export type User = { login: string; avatarUrl: string };
export type ParentRef = { id: string; number: number; title: string; url: string; state: string; repo: string; issueType: IssueType | null };
export type PrRef = { number: number; url: string; state: 'OPEN' | 'CLOSED' | 'MERGED'; isDraft: boolean; repo: string };

export type Issue = {
	id: string;
	number: number;
	title: string;
	url: string;
	state: 'OPEN' | 'CLOSED';
	stateReason: string | null;
	updatedAt: string;
	repo: string;
	repoId: string;
	issueType: IssueType | null;
	labels: Label[];
	assignees: User[];
	parent: ParentRef | null;
	/** Sub-issue ids in GitHub's order (some may be outside the project). */
	subIssues: string[];
	subTotal: number;
	subCompleted: number;
	pullRequests: PrRef[];
};

export type Item = {
	/** The project item id. */
	id: string;
	/** Field id → iteration id or option id. */
	values: Record<string, string>;
	issue: Issue;
};

export type ProjectData = {
	id: string;
	owner: string;
	number: number;
	title: string;
	url: string;
	fields: Field[];
	/** Issue items in project order. */
	items: Item[];
	pullRequests: number;
	drafts: number;
	hidden: number;
};

export type ProjectSummary = { owner: string; number: number; id: string; title: string; url: string; items: number };

/** Status option ids by role (spec §2.3). */
export type Roles = { backlog: string | null; todo: string | null; done: string | null };

/** Per-project options and view state (settings `projectPrefs`, spec §5). */
export type ProjectPrefs = {
	sprintFieldId?: string;
	statusFieldId?: string;
	roles?: Partial<Roles>;
	epicType?: string;
	priorityPrefix?: string;
	defaultRepo?: string;
	tab?: 'sprints' | 'board';
	boardSprint?: string | null;
	swimlanes?: 'none' | 'epic';
	/** Collapsed rows ("row:<issueId>@<section>") and board lanes ("lane:<issueId>"). */
	collapsed?: string[];
	/** Sprints view sections opened or closed by the user ("sprint:<id>", "backlog"); others use the default. */
	sectionOpen?: Record<string, boolean>;
	/** Sprints view: list closed issues in the backlog too. */
	showClosed?: boolean;
	filters?: Filters;
};

/** "owner/number": how settings name a project. */
export const projectKey = (p: { owner: string; number: number }) => `${p.owner}/${p.number}`;
export function parseProjectKey(key: string): { owner: string; number: number } | null {
	const m = /^([A-Za-z0-9-]+)\/(\d+)$/.exec(key);
	return m ? { owner: m[1], number: Number(m[2]) } : null;
}

/** Menu labels for projects: the title, plus "owner #n" when titles clash or are unknown. */
export function projectLabels(keys: string[], titles: Record<string, string>): Record<string, string> {
	const count = new Map<string, number>();
	for (const k of keys) if (titles[k]) count.set(titles[k], (count.get(titles[k]) ?? 0) + 1);
	const plain = (k: string) => k.replace('/', ' #');
	return Object.fromEntries(keys.map((k) => [k, !titles[k] ? plain(k) : count.get(titles[k])! > 1 ? `${titles[k]} (${plain(k)})` : titles[k]]));
}

/** The project Issues opens on: the default if still shown, else the first. */
export const startProject = (keys: string[], preferred: string | null) => (preferred && keys.includes(preferred) ? preferred : (keys[0] ?? null));

/** One change to GitHub (spec §6.1); mirrors `Op` in src-tauri/src/projects.rs. */
export type Op =
	| { op: 'setSprint'; itemId: string; fieldId: string; iterationId: string }
	| { op: 'setStatus'; itemId: string; fieldId: string; optionId: string }
	| { op: 'clearField'; itemId: string; fieldId: string }
	| { op: 'position'; itemId: string; afterId: string | null }
	| { op: 'close'; issueId: string; reason: 'COMPLETED' | 'NOT_PLANNED' | 'DUPLICATE' }
	| { op: 'reopen'; issueId: string }
	| { op: 'setParent'; parentId: string; childId: string }
	| { op: 'removeParent'; parentId: string; childId: string }
	| { op: 'reorderSub'; parentId: string; childId: string; afterId: string | null; beforeId: string | null };

export type OpResult = { ok: boolean; error: string | null };

/** An op and the op that undoes it (computed from the state before); `undoAlso`
 *  runs after `undo` when one op isn't enough (e.g. restoring a sub-issue's place). */
export type Step = { op: Op; undo: Op; undoAlso?: Op[] };

/** The ops that undo a step, in order. */
export const undoOps = (s: Step): Op[] => [s.undo, ...(s.undoAlso ?? [])];

/** The filter bar (spec §4.6), remembered per project. Empty or missing = no filter. */
export type Filters = {
	/** "#123", or words that must all be in the title. */
	q?: string;
	/** Issue type names; "" = no type. */
	types?: string[];
	/** Label names; an issue must have all of them. */
	labels?: string[];
	/** "me", "none" (unassigned), or a login. */
	assignee?: string;
	/** Priority suffixes ("high"); "" = no priority. */
	priorities?: string[];
};
