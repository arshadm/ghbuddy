// The open project and changes to it (spec §8): a plan is applied to the screen at
// once, sent to GitHub, and only the ops GitHub refused are rolled back. The last
// successful action can be undone.
import { errorText, projects } from '#lib/api.js';
import { applyOps } from './apply';
import { inverse, type Plan } from './plan';
import { undoOps, type Issue, type ProjectData, type Step } from './types';

export type Toast = { id: number; message: string; error: boolean; undo: Plan | null };

export class ProjectSession {
	data = $state.raw<ProjectData | null>(null);
	/** Requests in flight (a "saving" hint). */
	saving = $state(0);
	toast = $state<Toast | null>(null);
	private toastId = 0;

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
