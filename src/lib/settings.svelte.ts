// App settings, kept in settings.json through tauri-plugin-store.
import { LazyStore } from '@tauri-apps/plugin-store';

export type Theme = 'system' | 'light' | 'dark';

type Settings = {
	ghPath: string;
	claudePath: string;
	claudeModel: string;
	theme: Theme;
	/** Repos last opened on the Actions page, most recent first. */
	recentRepos: string[];
};

const defaults: Settings = { ghPath: '', claudePath: '', claudeModel: '', theme: 'system', recentRepos: [] };

const store = new LazyStore('settings.json');

export const settings = $state<Settings & { loaded: boolean }>({ ...defaults, loaded: false });

export async function loadSettings() {
	for (const key of Object.keys(defaults) as (keyof Settings)[]) {
		const v = await store.get<Settings[typeof key]>(key);
		if (v !== undefined && v !== null) (settings as Record<string, unknown>)[key] = v;
	}
	settings.loaded = true;
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
	(settings as Settings)[key] = value;
	await store.set(key, value);
	await store.save();
}

export function rememberRepo(nameWithOwner: string) {
	const list = [nameWithOwner, ...settings.recentRepos.filter((r) => r !== nameWithOwner)].slice(0, 15);
	void saveSetting('recentRepos', list);
}
