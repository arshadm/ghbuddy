// GitHub-flavoured markdown to sanitized HTML (PR bodies, reviews, Claude's output).
import DOMPurify from 'dompurify';
import { marked } from 'marked';

marked.setOptions({ gfm: true, breaks: false });

export function markdown(src: string | null | undefined): string {
	if (!src) return '';
	return DOMPurify.sanitize(marked.parse(src, { async: false }), { FORBID_TAGS: ['style', 'form', 'input'] });
}
