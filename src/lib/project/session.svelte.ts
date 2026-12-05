// The open project and changes to it (spec §8): a plan is applied to the screen at
// once, sent to GitHub, and only the ops GitHub refused are rolled back. The last
// successful action can be undone.
import { errorText, issues, projects, type NewIssueExtra } from '#lib/api.js';
import { applyOps } from './apply';
import { inverse, type Plan } from './plan';
import { planNewItem, withNewItem } from './create';
import { sprintRange } from './sprints';
import type { Resolved } from './roles';
import type { SectionKey } from './tree';
import { undoOps, type Issue, type Item, type ProjectData, type Step } from './types';

/** A quick-created issue on its way to GitHub (spec §8.1.4): shown with a spinner. */
export type Pending = { key: number; title: string; section: SectionKey; parentId: string | null };
export type NewIssue = { repoId: string; title: string; typeId: string | null; parentId: string | null; section: SectionKey; extra?: NewIssueExtra };

export type Toast = { id: number; message: string; error: boolean; undo: Plan | null };

export class ProjectSession {
	data = $state.raw<ProjectData | null>(null);
	/** Requests in flight (a "saving" hint). */
	saving = $state(0);
	toast = $state<Toast | null>(null);
	pending = $state<Pending[]>([]);
	private toastId = 0;
	private pendingKey = 0;

	private show(message: string, error: boolean, undo: Plan | null) {
		this.toast = { id: ++this.toastId, message, error, undo };
	}
	dismiss() {
		this.toast = null;
	}

	/** Apply a plan now and send it; `undoable` offers Undo afterwards. */
	async run(plan: Plan, undoable = true): Promise<boolean> {
		const data = this.data;
		if (!data || !plan.steps.length) return false;
		const projectId = data.id;
		const revert = (steps: Step[]) => {
			if (this.data?.id === projectId) this.data = applyOps(this.data, [...steps].reverse().flatMap(undoOps));
		};
		this.data = applyOps(data, plan.steps.map((s) => s.op));
		this.saving++;
		try {
			const results = await projects.apply(projectId, plan.steps.map((s) => s.op));
			const failed = plan.steps.filter((_, i) => !results[i]?.ok);
			if (!failed.length) {
				this.show(plan.summary, false, undoable ? inverse(plan) : null);
				return true;
			}
			revert(failed);
			const done = plan.steps.filter((_, i) => results[i]?.ok);
			const why = results.find((r) => !r.ok)?.error ?? 'GitHub refused the change';
			const partial: Plan | null = done.length && undoable ? inverse({ steps: done, summary: plan.summary }) : null;
			this.show(`Couldn't finish: ${why}${done.length ? ` (${done.length} of ${plan.steps.length} changes were made)` : ''}`, true, partial);
			return false;
		} catch (e) {
			revert(plan.steps);
			this.show(`Couldn't save: ${errorText(e)}`, true, null);
			return false;
		} finally {
			this.saving--;
		}
	}

	/** Create an issue in the project where it was asked for (spec §4.4): GitHub creates it
	 *  and adds it to the project, then its sprint, Status and place are set. Returns the
	 *  new issue's id, or null if it failed (with a message). */
	async create(n: NewIssue, r: Resolved): Promise<string | null> {
		const data = this.data;
		if (!data) return null;
		const projectId = data.id;
		const p: Pending = { key: ++this.pendingKey, title: n.title.trim(), section: n.section, parentId: n.parentId };
		this.pending = [...this.pending, p];
		this.saving++;
		let item: Item;
		try {
			item = await issues.create(projectId, n.repoId, p.title, n.typeId, n.parentId, n.extra);
		} catch (e) {
			this.show(`Couldn't create "${p.title}": ${errorText(e)}`, true, null);
			return null;
		} finally {
			this.pending = this.pending.filter((x) => x.key !== p.key);
			this.saving--;
		}
		if (this.data?.id !== projectId) return null;
		this.data = withNewItem(this.data, item);
		const plan = planNewItem({ data: this.data, r }, item, n.section);
		if (plan.steps.length) await this.run(plan, false);
		else this.show(plan.summary, false, null);
		return item.issue.id;
	}

	/** Add the next sprint on GitHub (spec §6.7); true if it worked. Not undoable. */
	async addSprint(fieldId: string, today: string): Promise<boolean> {
		const projectId = this.data?.id;
		if (!projectId) return false;
		this.saving++;
		try {
			const iterations = await projects.addSprint(fieldId, today);
			const d = this.data;
			if (d?.id !== projectId) return false;
			const added = iterations.find((i) => !d.fields.some((f) => f.kind === 'iteration' && f.id === fieldId && f.iterations.some((o) => o.id === i.id)));
			this.data = { ...d, fields: d.fields.map((f) => (f.kind === 'iteration' && f.id === fieldId ? { ...f, iterations } : f)) };
			this.show(added ? `Added ${added.title} (${sprintRange(added)})` : 'Sprints updated', false, null);
			return true;
		} catch (e) {
			this.show(`Couldn't add a sprint: ${errorText(e)}`, true, null);
			return false;
		} finally {
			this.saving--;
		}
	}

	/** Change an issue in the loaded project after a direct edit (title, labels…). */
	patchIssue(issueId: string, f: (i: Issue) => Issue) {
		const d = this.data;
		if (!d) return;
		this.data = { ...d, items: d.items.map((it) => (it.issue.id === issueId ? { ...it, issue: f(it.issue) } : it)) };
	}

	/** Show a message (e.g. a failed direct edit). */
	notify(message: string, error = false) {
		this.show(message, error, null);
	}

	/** Undo the action a toast offers (not itself undoable). */
	async undo(plan: Plan) {
		this.dismiss();
		await this.run(plan, false);
	}
}
