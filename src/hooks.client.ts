// Unexpected frontend errors: logged, and their message shown on the error page
// (SvelteKit's default for them is a bare "Internal Error").
import type { HandleClientError } from '@sveltejs/kit/hooks';

export const handleError: HandleClientError = (caught) => {
	if (caught.kind !== 'unknown') return;
	const e = caught.error;
	console.error(e);
	return { message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
};
