// The sprint board's columns (spec §4.2, §6.6 display rules).
import type { Item, Roles, SelectField } from './types';

export type Card = {
	item: Item;
	/** Shown on the card when the column isn't what GitHub's Status says. */
	note: 'noStatus' | 'backlog' | 'openInDone' | { closedWithStatus: string } | null;
};
export type Column = { optionId: string; name: string; cards: Card[] };

/** Columns = Status options in order without the backlog one; cards in project order. */
export function boardColumns(items: Item[], sprintFieldId: string, iterationId: string, status: SelectField, roles: Roles): Column[] {
	const columns: Column[] = status.options.filter((o) => o.id !== roles.backlog).map((o) => ({ optionId: o.id, name: o.name, cards: [] }));
	const byId = new Map(columns.map((c) => [c.optionId, c]));
	const todo = byId.get(roles.todo ?? '') ?? columns[0];
	const done = byId.get(roles.done ?? '') ?? columns.at(-1);
	if (!todo || !done) return columns;
	for (const item of items) {
		if (item.values[sprintFieldId] !== iterationId) continue;
		const opt = item.values[status.id];
		const closed = item.issue.state === 'CLOSED';
		if (closed) {
			const name = status.options.find((o) => o.id === opt)?.name;
			done.cards.push({ item, note: opt === done.optionId || !name ? null : { closedWithStatus: name } });
		} else if (!opt || !byId.has(opt)) {
			todo.cards.push({ item, note: opt === roles.backlog && opt ? 'backlog' : 'noStatus' });
		} else {
			byId.get(opt)!.cards.push({ item, note: opt === done.optionId ? 'openInDone' : null });
		}
	}
	return columns;
}

/** A swimlane: one Epic's cards (or "No epic"), in the same columns. */
export type Lane = { id: string | null; title: string; number: number | null; color: string | null; columns: Column[]; done: number; total: number };

export type LaneEpic = { id: string; title: string; number: number; color: string; /** Sort key: the epic's project position. */ rank: number };

/** Split columns into lanes by each card's Epic (spec §4.2.7): an epic's own card
 *  goes in its lane; lanes in the epics' project order, "No epic" last. */
export function boardLanes(columns: Column[], epicFor: (item: Item) => LaneEpic | null, doneOptionId: string | null): Lane[] {
	const lanes = new Map<string | null, Lane & { rank: number }>();
	for (const col of columns) {
		for (const card of col.cards) {
			const e = epicFor(card.item);
			const key = e?.id ?? null;
			let lane = lanes.get(key);
			if (!lane) {
				lane = { id: key, title: e?.title ?? 'No epic', number: e?.number ?? null, color: e?.color ?? null, columns: columns.map((c) => ({ ...c, cards: [] })), done: 0, total: 0, rank: e?.rank ?? Infinity };
				lanes.set(key, lane);
			}
			lane.columns.find((c) => c.optionId === col.optionId)!.cards.push(card);
			lane.total++;
			if (col.optionId === doneOptionId) lane.done++;
		}
	}
	return [...lanes.values()].sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...lane }) => lane);
}
