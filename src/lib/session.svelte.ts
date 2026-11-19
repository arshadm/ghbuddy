// Who is logged in (through gh), checked at start and from Settings.
import { errorText, gh, type Viewer } from './api';
import { settings } from './settings.svelte';

export const session = $state<{ viewer: Viewer | null; error: string; checking: boolean }>({
	viewer: null,
	error: '',
	checking: true,
});

export async function checkAuth() {
	session.checking = true;
	try {
		session.viewer = await gh.authStatus(settings.ghPath);
		session.error = '';
	} catch (e) {
		session.viewer = null;
		session.error = errorText(e);
	} finally {
		session.checking = false;
	}
}
