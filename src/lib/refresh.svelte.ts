// ⌘R / Ctrl+R (and the toolbar button): pages reload their data when `tick` changes.
export const refresh = $state({ tick: 0 });

export function requestRefresh() {
	refresh.tick++;
}
