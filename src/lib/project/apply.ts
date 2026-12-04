// Apply ops to the in-memory project (spec §8.1): how the screen changes at once,
// before GitHub answers, and how failed ops are rolled back. Never mutates its input.
import type { Issue, Item, Op, ProjectData } from './types';

const ref = (i: Issue) => ({ id: i.id, number: i.number, title: i.title, url: i.url, state: i.state, repo: i.repo, issueType: i.issueType });

export function applyOps(data: ProjectData, ops: Op[]): ProjectData {
	let items = data.items;
	const edit = (pred: (i: Item) => boolean, f: (i: Item) => Item) => (items = items.map((i) => (pred(i) ? f(i) : i)));
	const editIssue = (id: string, f: (i: Issue) => Issue) => edit((i) => i.issue.id === id, (i) => ({ ...i, issue: f(i.issue) }));
	const issueOf = (id: string) => items.find((i) => i.issue.id === id)?.issue;
	const detach = (parentId: string, childId: string) =>
		editIssue(parentId, (p) => (p.subIssues.includes(childId) ? { ...p, subIssues: p.subIssues.filter((s) => s !== childId), subTotal: Math.max(0, p.subTotal - 1) } : p));

	for (const op of ops) {
		switch (op.op) {
			case 'setSprint':
				edit((i) => i.id === op.itemId, (i) => ({ ...i, values: { ...i.values, [op.fieldId]: op.iterationId } }));
				break;
			case 'setStatus':
				edit((i) => i.id === op.itemId, (i) => ({ ...i, values: { ...i.values, [op.fieldId]: op.optionId } }));
				break;
			case 'clearField':
				edit((i) => i.id === op.itemId, (i) => {
					const values = { ...i.values };
					delete values[op.fieldId];
					return { ...i, values };
				});
				break;
			case 'position': {
				const moving = items.find((i) => i.id === op.itemId);
				if (!moving) break;
				const rest = items.filter((i) => i.id !== op.itemId);
				const at = op.afterId === null ? 0 : rest.findIndex((i) => i.id === op.afterId) + 1;
				items = [...rest.slice(0, at), moving, ...rest.slice(at)];
				break;
			}
			case 'close':
				editIssue(op.issueId, (i) => ({ ...i, state: 'CLOSED', stateReason: op.reason }));
				break;
			case 'reopen':
				editIssue(op.issueId, (i) => ({ ...i, state: 'OPEN', stateReason: 'REOPENED' }));
				break;
			case 'setParent': {
				const child = issueOf(op.childId);
				const parent = issueOf(op.parentId);
				if (!child || !parent) break;
				if (child.parent) detach(child.parent.id, op.childId);
				editIssue(op.parentId, (p) => ({ ...p, subIssues: [...p.subIssues.filter((s) => s !== op.childId), op.childId], subTotal: p.subTotal + 1 }));
				editIssue(op.childId, (c) => ({ ...c, parent: ref(issueOf(op.parentId)!) }));
				break;
			}
			case 'removeParent':
				detach(op.parentId, op.childId);
				editIssue(op.childId, (c) => (c.parent?.id === op.parentId ? { ...c, parent: null } : c));
				break;
			case 'reorderSub':
				editIssue(op.parentId, (p) => {
					const rest = p.subIssues.filter((s) => s !== op.childId);
					const at = op.afterId !== null ? rest.indexOf(op.afterId) + 1 : op.beforeId !== null ? Math.max(0, rest.indexOf(op.beforeId)) : rest.length;
					return { ...p, subIssues: [...rest.slice(0, at), op.childId, ...rest.slice(at)] };
				});
				break;
		}
	}
	return items === data.items ? data : { ...data, items };
}
