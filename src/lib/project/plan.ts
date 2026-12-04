// Plan user actions as ops plus their inverses (spec §6). Pure: the session
// applies a plan optimistically, sends it, and keeps it for Undo.
import type { Resolved } from './roles';
import { sectionOf, type SectionKey } from './tree';
import type { Item, Op, ProjectData, Step } from './types';

export type Plan = { steps: Step[]; summary: string };
export type Invalid = { invalid: string };

export type MoveOptions = {
	/** Move only this issue, not its open sub-issues (Alt/Option, spec §6.3). */
	onlyParent?: boolean;
	/** For a top-level issue: the item to place it after (null = first); undefined = keep its position. */
	afterItemId?: string | null;
};

export type Ctx = { data: ProjectData; r: Resolved };

const label = (ctx: Ctx, key: SectionKey) =>
	key === 'backlog' ? 'the backlog' : (ctx.r.sprint?.iterations.find((i) => `sprint:${i.id}` === key)?.title ?? 'a sprint');

/** The inverse of setting `fieldId` on `item`: restore its old value, or clear it. */
function restore(item: Item, fieldId: string, kind: 'sprint' | 'status'): Op {
	const old = item.values[fieldId];
	if (!old) return { op: 'clearField', itemId: item.id, fieldId };
	return kind === 'sprint' ? { op: 'setSprint', itemId: item.id, fieldId, iterationId: old } : { op: 'setStatus', itemId: item.id, fieldId, optionId: old };
}

/** Open descendants in the project, depth-first in sub-issue order. */
export function openDescendants(ctx: Ctx, item: Item): Item[] {
	const byIssue = new Map(ctx.data.items.map((i) => [i.issue.id, i]));
	const out: Item[] = [];
	const seen = new Set([item.issue.id]);
	const walk = (i: Item) => {
		for (const id of i.issue.subIssues) {
			const c = byIssue.get(id);
			if (!c || seen.has(id)) continue;
			seen.add(id);
			if (c.issue.state === 'OPEN') out.push(c);
			walk(c);
		}
	};
	walk(item);
	return out;
}

/** The section-change steps for one item (spec §6.2 table). */
function sectionSteps(ctx: Ctx, item: Item, to: SectionKey): Step[] {
	const { sprint, status, roles } = ctx.r;
	if (!sprint) return [];
	const steps: Step[] = [];
	const iterationIds = new Set(sprint.iterations.map((i) => i.id));
	const from = sectionOf(item, sprint.id, iterationIds);
	if (from === to) return [];
	if (to === 'backlog') {
		steps.push({ op: { op: 'clearField', itemId: item.id, fieldId: sprint.id }, undo: restore(item, sprint.id, 'sprint') });
		if (status && roles.backlog && item.values[status.id] !== roles.backlog)
			steps.push({ op: { op: 'setStatus', itemId: item.id, fieldId: status.id, optionId: roles.backlog }, undo: restore(item, status.id, 'status') });
	} else {
		const iterationId = to.slice('sprint:'.length);
		steps.push({ op: { op: 'setSprint', itemId: item.id, fieldId: sprint.id, iterationId }, undo: restore(item, sprint.id, 'sprint') });
		const cur = status ? item.values[status.id] : undefined;
		if (status && roles.todo && from === 'backlog' && (!cur || cur === roles.backlog))
			steps.push({ op: { op: 'setStatus', itemId: item.id, fieldId: status.id, optionId: roles.todo }, undo: restore(item, status.id, 'status') });
	}
	return steps;
}

/** Move an issue (and, by default, its open sub-issues in the same section) to a section (spec §6.2, §6.3). */
export function planSectionMove(ctx: Ctx, issueId: string, to: SectionKey, opts: MoveOptions = {}): Plan | Invalid {
	const { sprint } = ctx.r;
	const item = ctx.data.items.find((i) => i.issue.id === issueId);
	if (!item) return { invalid: 'This issue is not in the project.' };
	if (!sprint) return { invalid: 'This project has no sprint field.' };
	const iterationIds = new Set(sprint.iterations.map((i) => i.id));
	const from = sectionOf(item, sprint.id, iterationIds);
	if (to === 'backlog' && item.issue.state === 'CLOSED' && from !== 'backlog') return { invalid: 'Reopen it to put it back in the backlog.' };

	const steps = sectionSteps(ctx, item, to);
	let moved = 0;
	let stayed = 0;
	if (!opts.onlyParent && from !== to) {
		for (const d of openDescendants(ctx, item)) {
			if (sectionOf(d, sprint.id, iterationIds) === from) {
				steps.push(...sectionSteps(ctx, d, to));
				moved++;
			} else if (sectionOf(d, sprint.id, iterationIds) !== to) stayed++;
		}
	}

	// Position: only for top-level issues (sub-issues follow their parent's order).
	if (opts.afterItemId !== undefined && !item.issue.parent && opts.afterItemId !== item.id) {
		const idx = ctx.data.items.indexOf(item);
		const before = idx > 0 ? ctx.data.items[idx - 1].id : null;
		if (before !== opts.afterItemId) steps.push({ op: { op: 'position', itemId: item.id, afterId: opts.afterItemId }, undo: { op: 'position', itemId: item.id, afterId: before } });
	}

	if (!steps.length) return { invalid: from === to ? 'Already here.' : 'Nothing to change.' };
	const n = item.issue.number;
	let summary =
		from === to
			? `Moved #${n}`
			: `Moved #${n}${moved ? ` and ${moved} sub-issue${moved === 1 ? '' : 's'}` : ''} to ${label(ctx, to)}`;
	if (stayed) summary += ` · ${stayed} planned elsewhere stayed`;
	return { steps, summary };
}

/** A plan that undoes `plan` (its steps reversed, each op swapped with its undo). */
export function inverse(plan: Plan): Plan {
	return { steps: [...plan.steps].reverse().map((s) => ({ op: s.undo, undo: s.op })), summary: `Undid: ${plan.summary}` };
}

export const isInvalid = (p: Plan | Invalid): p is Invalid => 'invalid' in p;

// ---- Board and issue state (spec §6.4, §6.6).

const optionName = (ctx: Ctx, id: string | null) => ctx.r.status?.options.find((o) => o.id === id)?.name ?? 'no status';

/** Position steps placing `item` after `afterItemId` (null = first), or none if it's already there. */
function positionSteps(ctx: Ctx, item: Item, afterItemId: string | null | undefined): Step[] {
	if (afterItemId === undefined || afterItemId === item.id) return [];
	const idx = ctx.data.items.indexOf(item);
	const before = idx > 0 ? ctx.data.items[idx - 1].id : null;
	if (before === afterItemId) return [];
	return [{ op: { op: 'position', itemId: item.id, afterId: afterItemId }, undo: { op: 'position', itemId: item.id, afterId: before } }];
}

const closeStep = (item: Item, reason: 'COMPLETED' | 'NOT_PLANNED'): Step => ({ op: { op: 'close', issueId: item.issue.id, reason }, undo: { op: 'reopen', issueId: item.issue.id } });
const reopenStep = (item: Item): Step => {
	const r = item.issue.stateReason;
	const reason = r === 'NOT_PLANNED' || r === 'DUPLICATE' ? r : 'COMPLETED';
	return { op: { op: 'reopen', issueId: item.issue.id }, undo: { op: 'close', issueId: item.issue.id, reason } };
};
function statusStep(ctx: Ctx, item: Item, optionId: string): Step | null {
	const status = ctx.r.status!;
	if (item.values[status.id] === optionId) return null;
	return { op: { op: 'setStatus', itemId: item.id, fieldId: status.id, optionId }, undo: restore(item, status.id, 'status') };
}

/** Drop a card in a board column (spec §6.4): Status, plus close/reopen across Done. */
export function planBoardMove(ctx: Ctx, issueId: string, toOptionId: string, afterItemId?: string | null): Plan | Invalid {
	const { status, roles } = ctx.r;
	const item = ctx.data.items.find((i) => i.issue.id === issueId);
	if (!item) return { invalid: 'This issue is not in the project.' };
	if (!status) return { invalid: 'This project has no Status field.' };
	const n = item.issue.number;
	const closed = item.issue.state === 'CLOSED';
	const toDone = toOptionId === roles.done;
	const steps: Step[] = [];
	let summary: string;
	if (toDone) {
		const s = statusStep(ctx, item, toOptionId);
		if (s) steps.push(s);
		if (!closed) steps.push(closeStep(item, 'COMPLETED'));
		summary = closed ? `Moved #${n} to ${optionName(ctx, toOptionId)}` : `Closed #${n} as done`;
	} else {
		if (closed) steps.push(reopenStep(item));
		const s = statusStep(ctx, item, toOptionId);
		if (s) steps.push(s);
		summary = closed ? `Reopened #${n} in ${optionName(ctx, toOptionId)}` : `Moved #${n} to ${optionName(ctx, toOptionId)}`;
	}
	const pos = positionSteps(ctx, item, afterItemId);
	steps.push(...pos);
	if (!steps.length) return { invalid: 'Already here.' };
	if (steps.length === pos.length) summary = `Moved #${n}`;
	return { steps, summary };
}

/** Close or reopen from a menu or the detail panel (spec §6.4): closing sets Status done;
 *  reopening sets todo in a sprint, backlog outside one. */
export function planState(ctx: Ctx, issueId: string, action: 'close' | 'closeNotPlanned' | 'reopen'): Plan | Invalid {
	const { status, roles, sprint } = ctx.r;
	const item = ctx.data.items.find((i) => i.issue.id === issueId);
	if (!item) return { invalid: 'This issue is not in the project.' };
	const n = item.issue.number;
	const closed = item.issue.state === 'CLOSED';
	const steps: Step[] = [];
	if (action === 'reopen') {
		if (!closed) return { invalid: 'It is already open.' };
		steps.push(reopenStep(item));
		const inSprint = !!(sprint && item.values[sprint.id] && sprint.iterations.some((i) => i.id === item.values[sprint.id]));
		const to = inSprint ? roles.todo : (roles.backlog ?? roles.todo);
		const s = status && to ? statusStep(ctx, item, to) : null;
		if (s) steps.push(s);
		return { steps, summary: `Reopened #${n}` };
	}
	if (closed) return { invalid: 'It is already closed.' };
	const s = status && roles.done ? statusStep(ctx, item, roles.done) : null;
	if (s) steps.push(s);
	steps.push(closeStep(item, action === 'close' ? 'COMPLETED' : 'NOT_PLANNED'));
	return { steps, summary: action === 'close' ? `Closed #${n} as done` : `Closed #${n} as not planned` };
}

/** Closed issues whose Status isn't done (closed outside GHBuddy, spec §6.6). */
export function staleClosed(ctx: Ctx): Item[] {
	const { status, roles } = ctx.r;
	if (!status || !roles.done) return [];
	return ctx.data.items.filter((i) => i.issue.state === 'CLOSED' && i.values[status.id] !== roles.done);
}

/** Set those issues' Status to done. */
export function planFixStale(ctx: Ctx): Plan | Invalid {
	const items = staleClosed(ctx);
	if (!items.length) return { invalid: 'Nothing to fix.' };
	const steps = items.map((i) => statusStep(ctx, i, ctx.r.roles.done!)!).filter(Boolean);
	return { steps, summary: `Set ${steps.length} closed issue${steps.length === 1 ? '' : 's'} to ${optionName(ctx, ctx.r.roles.done)}` };
}
