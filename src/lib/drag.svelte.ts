// The PR being dragged in the inbox, shared by every section (drops cross sections).
import type { Section } from './inbox';

export const drag = $state<{ current: { url: string; from: Section } | null }>({ current: null });
