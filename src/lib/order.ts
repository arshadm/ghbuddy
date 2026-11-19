// The user's own order for a list (the inbox sections), by stable key.

/**
 * `items` in the saved `order`. Items not in it yet (new PRs) come first, in
 * their incoming order, so they get noticed.
 */
export function applyOrder<T>(items: T[], order: string[], key: (t: T) => string): T[] {
	const rank = new Map(order.map((k, i) => [k, i]));
	const fresh = items.filter((t) => !rank.has(key(t)));
	const placed = items.filter((t) => rank.has(key(t))).sort((a, b) => rank.get(key(a))! - rank.get(key(b))!);
	return [...fresh, ...placed];
}

/** `list` with the item at `from` moved to index `to` (as counted before the move). */
export function move<T>(list: T[], from: number, to: number): T[] {
	const out = [...list];
	const [item] = out.splice(from, 1);
	out.splice(to > from ? to - 1 : to, 0, item);
	return out;
}
