// Plan user actions as ops plus their inverses (spec §6). Pure: the session
// applies a plan optimistically, sends it, and keeps it for Undo.
import type { Resolved } from './roles';
import { classifySprints } from './sprints';
import { sectionOf, type SectionKey } from './tree';
import { undoOps, type Item, type Op, type ProjectData, type Step } from './types';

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
export function restore(item: Item, fieldId: string, kind: 'sprint' | 'status'): Op {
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
	// Each undo op becomes a step; its own undo (only used to roll back a failed
	// undo) re-applies the original op.
	const steps = [...plan.steps].reverse().flatMap((s) => undoOps(s).map((u) => ({ op: u, undo: s.op })));
	return { steps, summary: `Undid: ${plan.summary}` };
}

export const isInvalid = <T,>(p: T | Invalid): p is Invalid => typeof p === 'object' && p !== null && !Array.isArray(p) && 'invalid' in p;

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

// ---- Re-parenting (spec §6.7).

/** Where a sub-issue goes among its new siblings. */
export type SubPlace = { afterId: string } | { beforeId: string } | null;

const byIssueId = (ctx: Ctx) => new Map(ctx.data.items.map((i) => [i.issue.id, i]));

/** Whether `id` is `rootId` or one of its descendants (in the project). */
export function isSelfOrDescendant(ctx: Ctx, rootId: string, id: string): boolean {
	const idx = byIssueId(ctx);
	const seen = new Set<string>();
	const walk = (cur: string): boolean => {
		if (cur === id) return true;
		if (seen.has(cur)) return false;
		seen.add(cur);
		return (idx.get(cur)?.issue.subIssues ?? []).some(walk);
	};
	return walk(rootId);
}

/** The reorderSub op that puts `childId` back where it is now among `parentId`'s sub-issues. */
function restorePlace(ctx: Ctx, parentId: string, childId: string): Op | null {
	const parent = byIssueId(ctx).get(parentId)?.issue;
	if (!parent) return null;
	const subs = parent.subIssues;
	const i = subs.indexOf(childId);
	if (i < 0) return null;
	if (i > 0) return { op: 'reorderSub', parentId, childId, afterId: subs[i - 1], beforeId: null };
	if (subs.length > 1) return { op: 'reorderSub', parentId, childId, afterId: null, beforeId: subs[1] };
	return null;
}

const placeOp = (parentId: string, childId: string, place: SubPlace): Op | null =>
	place ? { op: 'reorderSub', parentId, childId, afterId: 'afterId' in place ? place.afterId : null, beforeId: 'beforeId' in place ? place.beforeId : null } : null;

/** Steps that give `childId` the parent `newParentId` (null = top level), placed among its siblings. */
export function reparentSteps(ctx: Ctx, childId: string, newParentId: string | null, place: SubPlace): Step[] | Invalid {
	const idx = byIssueId(ctx);
	const child = idx.get(childId);
	if (!child) return { invalid: 'This issue is not in the project.' };
	const oldParentId = child.issue.parent?.id ?? null;
	if (newParentId) {
		if (isSelfOrDescendant(ctx, childId, newParentId)) return { invalid: newParentId === childId ? 'An issue can’t be its own sub-issue.' : 'Can’t move an issue under its own sub-issue.' };
		const parent = idx.get(newParentId);
		if (parent?.issue.state === 'CLOSED') return { invalid: `#${parent.issue.number} is closed.` };
	}
	const steps: Step[] = [];
	const back = oldParentId ? restorePlace(ctx, oldParentId, childId) : null;
	if (newParentId === oldParentId) {
		// Same parent: only the order changes.
		if (!newParentId) return [];
		const op = placeOp(newParentId, childId, place);
		if (!op) return [];
		// Placing it where it already is does nothing.
		const subs = idx.get(newParentId)?.issue.subIssues ?? [];
		const i = subs.indexOf(childId);
		if (place && 'afterId' in place && subs[i - 1] === place.afterId) return [];
		if (place && 'beforeId' in place && subs[i + 1] === place.beforeId) return [];
		if (place && ('afterId' in place ? place.afterId : place.beforeId) === childId) return [];
		return back ? [{ op, undo: back }] : [];
	}
	const undoParent: Op = oldParentId ? { op: 'setParent', parentId: oldParentId, childId } : { op: 'removeParent', parentId: newParentId!, childId };
	if (newParentId) {
		steps.push({ op: { op: 'setParent', parentId: newParentId, childId }, undo: undoParent, undoAlso: back ? [back] : undefined });
		const p = placeOp(newParentId, childId, place);
		// Its undo is covered by the parent step's undo (it leaves this parent).
		if (p) steps.push({ op: p, undo: { op: 'reorderSub', parentId: newParentId, childId, afterId: null, beforeId: null } });
	} else {
		steps.push({ op: { op: 'removeParent', parentId: oldParentId!, childId }, undo: { op: 'setParent', parentId: oldParentId!, childId }, undoAlso: back ? [back] : undefined });
	}
	return steps;
}

export type DropTarget =
	| { kind: 'onto'; rowIssueId: string; section: SectionKey }
	/** Before/after a row: the dragged issue becomes its sibling (takes the row's parent). */
	| { kind: 'sibling'; rowIssueId: string; parentId: string | null; zone: 'before' | 'after'; section: SectionKey; afterItemId?: string | null }
	| { kind: 'header'; section: SectionKey; afterItemId?: string | null };

const num = (ctx: Ctx, id: string | null) => (id ? (byIssueId(ctx).get(id)?.issue.number ?? '?') : null);

/** Plan a drop in the Sprints view (spec §6.7): re-parenting plus any section move. */
export function planDrop(ctx: Ctx, dragId: string, target: DropTarget, onlyParent = false): Plan | Invalid {
	const drag = ctx.data.items.find((i) => i.issue.id === dragId);
	if (!drag) return { invalid: 'This issue is not in the project.' };
	if (target.kind === 'header') return planSectionMove(ctx, dragId, target.section, { onlyParent, afterItemId: target.afterItemId });

	const newParent = target.kind === 'onto' ? target.rowIssueId : target.parentId;
	if (target.rowIssueId === dragId) return { invalid: 'Already here.' };
	const place: SubPlace = target.kind === 'sibling' && newParent ? (target.zone === 'before' ? { beforeId: target.rowIssueId } : { afterId: target.rowIssueId }) : null;
	const parentSteps = reparentSteps(ctx, dragId, newParent, place);
	if (isInvalid(parentSteps)) return parentSteps;

	// The section move (if any); top-level placement uses the project order.
	const afterItemId = target.kind === 'sibling' && !newParent ? target.afterItemId : undefined;
	const move = planSectionMove(ctx, dragId, target.section, { onlyParent, afterItemId });
	// planSectionMove skips positions for issues that have a parent now; made top level, place it.
	let moveSteps = isInvalid(move) ? [] : move.steps;
	if (!newParent && drag.issue.parent && afterItemId !== undefined) {
		const idx = ctx.data.items.indexOf(drag);
		const before = idx > 0 ? ctx.data.items[idx - 1].id : null;
		if (before !== afterItemId && afterItemId !== drag.id)
			moveSteps = [...moveSteps, { op: { op: 'position', itemId: drag.id, afterId: afterItemId }, undo: { op: 'position', itemId: drag.id, afterId: before } }];
	}
	if (isInvalid(move) && move.invalid !== 'Already here.' && move.invalid !== 'Nothing to change.') return move;
	const steps = [...parentSteps, ...moveSteps];
	if (!steps.length) return { invalid: 'Already here.' };

	const n = drag.issue.number;
	const parentChanged = newParent !== (drag.issue.parent?.id ?? null);
	let summary: string;
	if (parentChanged) summary = newParent ? `Made #${n} a sub-issue of #${num(ctx, newParent)}` : `Made #${n} top level`;
	else summary = isInvalid(move) || !move.steps.some((s) => s.op.op !== 'position') ? `Moved #${n}` : move.summary;
	if (parentChanged && !isInvalid(move) && move.steps.some((s) => s.op.op !== 'position')) summary += ` · ${move.summary.replace(/^Moved #\d+/, 'moved').replace(/^moved and/, 'moved with')}`;
	return { steps, summary };
}

/** "Make top level" (menu / detail panel). */
export function planMakeTopLevel(ctx: Ctx, issueId: string): Plan | Invalid {
	const item = ctx.data.items.find((i) => i.issue.id === issueId);
	if (!item?.issue.parent) return { invalid: 'It is already top level.' };
	const steps = reparentSteps(ctx, issueId, null, null);
	if (isInvalid(steps)) return steps;
	return { steps, summary: `Made #${item.issue.number} top level` };
}

/** Change an issue's parent from the detail panel (null = top level), last among new siblings. */
export function planSetParent(ctx: Ctx, childId: string, parentId: string | null): Plan | Invalid {
	const item = ctx.data.items.find((i) => i.issue.id === childId);
	if (!item) return { invalid: 'This issue is not in the project.' };
	if ((item.issue.parent?.id ?? null) === parentId) return { invalid: 'Already its parent.' };
	const steps = reparentSteps(ctx, childId, parentId, null);
	if (isInvalid(steps)) return steps;
	const n = item.issue.number;
	return { steps, summary: parentId ? `Made #${n} a sub-issue of #${num(ctx, parentId)}` : `Made #${n} top level` };
}

/** Reorder a sub-issue among its siblings (detail panel). */
export function planSubOrder(ctx: Ctx, parentId: string, childId: string, place: SubPlace): Plan | Invalid {
	const steps = reparentSteps(ctx, childId, parentId, place);
	if (isInvalid(steps)) return steps;
	if (!steps.length) return { invalid: 'Already here.' };
	return { steps, summary: `Moved #${num(ctx, childId)}` };
}

// ---- Rollover (spec §6.5).

/** Open issues left in a sprint. */
export function unfinished(ctx: Ctx, iterationId: string): Item[] {
	const { sprint } = ctx.r;
	if (!sprint) return [];
	return ctx.data.items.filter((i) => i.values[sprint.id] === iterationId && i.issue.state === 'OPEN');
}

/** Where a closed sprint's open issues go by default: the current sprint, else the next
 *  one, never the sprint being closed (closing the current one sends them to the next);
 *  the backlog when there's none. */
export function rolloverTarget(ctx: Ctx, today: string, fromIterationId?: string): SectionKey {
	const g = classifySprints(ctx.r.sprint?.iterations ?? [], today);
	const to = [...(g.current ? [g.current] : []), ...g.upcoming].find((i) => i.id !== fromIterationId);
	return to ? `sprint:${to.id}` : 'backlog';
}

/** Move a sprint's open issues (sub-issues included) to another sprint, keeping their
 *  Status, or to the backlog by its rule; one plan, so one Undo. */
export function planRollover(ctx: Ctx, fromIterationId: string, to: SectionKey): Plan | Invalid {
	const open = unfinished(ctx, fromIterationId);
	if (!open.length) return { invalid: 'Nothing left to move.' };
	if (to === `sprint:${fromIterationId}`) return { invalid: 'Already here.' };
	const steps = open.flatMap((i) => sectionSteps(ctx, i, to));
	const from = ctx.r.sprint?.iterations.find((i) => i.id === fromIterationId)?.title ?? 'the sprint';
	const where = to === 'backlog' ? 'Backlog' : (ctx.r.sprint?.iterations.find((i) => `sprint:${i.id}` === to)?.title ?? 'another sprint');
	return { steps, summary: `Moved ${open.length} unfinished issue${open.length === 1 ? '' : 's'} from ${from} to ${where}` };
}
