import type { Theme } from './settings.svelte';

export function applyTheme(theme: Theme) {
	const root = document.documentElement;
	if (theme === 'system') delete root.dataset.theme;
	else root.dataset.theme = theme;
}
