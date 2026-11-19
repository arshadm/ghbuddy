// The viewer's review of one PR, kept on GitHub as a pending (draft) review:
// every comment is saved there as it's written (only the viewer sees it, also
// on github.com) and published with "Submit review". After each change the PR
// is reloaded, so what's shown is what GitHub has.
import { errorText, gh, type DiffSide, type PrDetail, type ReviewEvent, type ReviewThread } from './api';

export class ReviewSession {
	pr = $state<PrDetail | null>(null);
	/** A change in flight (buttons disable). */
	busy = $state(false);
	error = $state('');

	constructor(private reload: () => Promise<void>) {}

	get pendingId(): string | null {
		return this.pr?.pending.nodes[0]?.id ?? null;
	}
	get pendingBody(): string {
		return this.pr?.pending.nodes[0]?.body ?? '';
	}
	get threads(): ReviewThread[] {
		return this.pr?.reviewThreads.nodes ?? [];
	}
	/** Comments in the draft review, not published yet. */
	get pendingCount(): number {
		return this.threads.reduce((n, t) => n + t.comments.nodes.filter((c) => c.state === 'PENDING').length, 0);
	}

	/** Run a change, then reload; false (and `error` set) if it failed. */
	private async run(change: (pr: PrDetail) => Promise<unknown>): Promise<boolean> {
		if (!this.pr) return false;
		this.busy = true;
		this.error = '';
		try {
			await change(this.pr);
			await this.reload();
			return true;
		} catch (e) {
			this.error = errorText(e);
			return false;
		} finally {
			this.busy = false;
		}
	}

	comment(path: string, line: number, side: DiffSide, body: string) {
		return this.run((pr) => gh.reviewComment({ prId: pr.id, reviewId: this.pendingId, commit: pr.headRefOid, path, line, side, body }));
	}
	reply(threadId: string, body: string) {
		return this.run((pr) => gh.reviewReply(pr.id, this.pendingId, pr.headRefOid, threadId, body));
	}
	edit(commentId: string, body: string) {
		return this.run(() => gh.reviewEditComment(commentId, body));
	}
	remove(commentId: string) {
		return this.run(() => gh.reviewDeleteComment(commentId));
	}
	resolve(threadId: string, resolved: boolean) {
		return this.run(() => gh.threadResolve(threadId, resolved));
	}
	/** Save the summary into the draft (no-op without one: it's sent on submit). */
	async saveBody(body: string) {
		const id = this.pendingId;
		if (!id || body === this.pendingBody) return;
		try {
			await gh.reviewSaveBody(id, body);
		} catch (e) {
			this.error = errorText(e);
		}
	}
	submit(event: ReviewEvent, body: string) {
		return this.run((pr) => gh.reviewSubmit(pr.id, this.pendingId, pr.headRefOid, event, body));
	}
	discard() {
		const id = this.pendingId;
		return id ? this.run(() => gh.reviewDiscard(id)) : Promise.resolve(true);
	}
}
