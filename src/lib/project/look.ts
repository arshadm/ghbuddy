// How issues look: issue type colours (GitHub's named colours) and label chips.
import type { IssueType, PrRef } from './types';

const TYPE: Record<string, string> = {
	GRAY: '#848d97',
	BLUE: '#4493f8',
	GREEN: '#3fb950',
	YELLOW: '#d29922',
	ORANGE: '#db6d28',
	RED: '#f85149',
	PINK: '#db61a2',
	PURPLE: '#ab7df8',
};
export const typeColor = (t: IssueType | null) => (t ? (TYPE[t.color?.toUpperCase()] ?? TYPE.GRAY) : 'transparent');

/** A label chip's inline style from GitHub's hex colour. */
export function labelStyle(hex: string): string {
	const c = /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : '#848d97';
	return `background: ${c}26; border-color: ${c}80`;
}

/** Priority chip colours (by name; others muted). */
export function priorityClass(p: string): string {
	const k = p.toLowerCase();
	if (k === 'critical' || k === 'urgent' || k === 'high') return 'text-bad border-bad/40';
	if (k === 'medium') return 'text-warn border-warn/40';
	return 'text-muted border-line';
}

export function prIcon(pr: PrRef): { icon: string; cls: string; label: string } {
	if (pr.state === 'MERGED') return { icon: 'icon-[lucide--git-merge]', cls: 'text-[#ab7df8]', label: 'merged' };
	if (pr.state === 'CLOSED') return { icon: 'icon-[lucide--git-pull-request-closed]', cls: 'text-bad', label: 'closed' };
	if (pr.isDraft) return { icon: 'icon-[lucide--git-pull-request-draft]', cls: 'text-muted', label: 'draft' };
	return { icon: 'icon-[lucide--git-pull-request]', cls: 'text-ok', label: 'open' };
}
