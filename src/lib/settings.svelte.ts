// App settings, kept in settings.json through tauri-plugin-store.
import { LazyStore } from '@tauri-apps/plugin-store';
import type { ProjectPrefs } from './project/types';

export type Theme = 'system' | 'light' | 'dark';

type Settings = {
	ghPath: string;
	claudePath: string;
	claudeModel: string;
	theme: Theme;
	/** Users and orgs whose repos are monitored (inbox, Actions picker); empty: all. */
	owners: string[];
	/** Main nav folded to icons. */
	navCollapsed: boolean;
	/** PR page: the side panel (checks, your review, Claude) shown. */
	sidePanel: boolean;
	/** PR page: the Checks card open (its list shown). */
	checksOpen: boolean;
	/** Files tab: list files already marked reviewed (viewed) too. */
	showReviewed: boolean;
	/** Files tab: the file navigator's width (px). */
	fileNavWidth: number;
	/** Split diff: the left (new) side's share of the code width, 0.15–0.85. */
	splitRatio: number;
	/** Claude file review window size (px), once the user resized it. */
	reviewDialogSize: { width: number; height: number } | null;
	/** Files tab: side-by-side or unified diff. */
	diffMode: 'split' | 'unified';
	/** PRs moved to "Review in progress" (URLs, top first). */
	inProgress: string[];
	/** Inbox order per section (review, reviewed, mine): PR URLs, top first. */
	prOrder: Record<string, string[]>;
	/** Repos last opened on the Actions page, most recent first. */
	recentRepos: string[];
	/** Projects shown in Issues ("owner/number"), in switcher order. */
	projects: string[];
	/** The project Issues opens on at launch (else the first in `projects`). */
	defaultProject: string | null;
	/** Project titles by "owner/number", for the Issues project menu. */
	projectTitles: Record<string, string>;
	/** Per-project options and view state, by "owner/number". */
	projectPrefs: Record<string, ProjectPrefs>;
	/** Issues: the detail panel's width (px). */
	issuePanelWidth: number;
};

const defaults: Settings = { ghPath: '', claudePath: '', claudeModel: '', theme: 'system', owners: [], navCollapsed: false, sidePanel: true, checksOpen: true, showReviewed: false, fileNavWidth: 272, splitRatio: 0.5, reviewDialogSize: null, diffMode: 'split', prOrder: {}, inProgress: [], recentRepos: [], projects: [], defaultProject: null, projectTitles: {}, projectPrefs: {}, issuePanelWidth: 420 };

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

/** Whether `nameWithOwner` belongs to a monitored owner (all of them when none is set). */
export function monitored(nameWithOwner: string): boolean {
	if (settings.owners.length === 0) return true;
	const owner = nameWithOwner.split('/')[0].toLowerCase();
	return settings.owners.some((o) => o.toLowerCase() === owner);
}

/** Change some of a project's prefs (`undefined` values remove a pref). */
export function setProjectPrefs(key: string, patch: Partial<ProjectPrefs>) {
	const next: ProjectPrefs = { ...settings.projectPrefs[key], ...patch };
	for (const k of Object.keys(next) as (keyof ProjectPrefs)[]) if (next[k] === undefined) delete next[k];
	void saveSetting('projectPrefs', { ...settings.projectPrefs, [key]: next });
}

/** Remember projects' titles (for the Issues project menu); saves only on change. */
export function rememberProjectTitles(list: { owner: string; number: number; title: string }[]) {
	const next = { ...settings.projectTitles };
	for (const p of list) next[`${p.owner}/${p.number}`] = p.title;
	if (Object.entries(next).some(([k, t]) => settings.projectTitles[k] !== t)) void saveSetting('projectTitles', next);
}
