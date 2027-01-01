export interface Settings {
  coach: string;            // FUMBBL coach name (live spectating)
  md5Password: string;      // MD5 of the password, only if "remember" was ticked
  wsUrl: string;            // custom FFB WebSocket URL ('' = automatic)
  speed: number;            // replay speed multiplier
  orientation: 'auto' | 'horizontal' | 'vertical';
  followedGroups: { id: number; name: string }[];   // leagues shown first in the live list
}

const DEFAULTS: Settings = { coach: '', md5Password: '', wsUrl: '', speed: 1, orientation: 'auto', followedGroups: [{ id: 18934, name: 'WC27 Training' }] };
const KEY = 'fumbbl-viewer.settings';

function load(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}

let current = load();

export const settings = {
  get: () => current,
  set(patch: Partial<Settings>) {
    current = { ...current, ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode */ }
  },
};
