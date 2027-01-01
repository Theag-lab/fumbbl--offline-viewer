// FUMBBL groups (leagues): which league a team belongs to, group names and followed leagues.
import { api, type LiveMatch, type Match } from './api';
import { settings } from './settings';

const DAY = 24 * 3600 * 1000;

function cache<T>(key: string, ttl: number) {
  let data: Record<string, [T, number]> = {};
  try { data = JSON.parse(localStorage.getItem(key) || '{}'); } catch { /* ignore */ }
  return {
    get(k: string | number): T | undefined {
      const e = data[k];
      return e && Date.now() - e[1] < ttl ? e[0] : undefined;
    },
    set(k: string | number, v: T) {
      data[k] = [v, Date.now()];
      try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* quota */ }
    },
  };
}

const teamLeague = cache<number>('fv.teamLeague', 7 * DAY);
const groupNames = cache<string>('fv.groupName', 30 * DAY);
const groupTeamsMem = new Map<number, Promise<Set<number>>>();

export interface Group { id: number; name: string }

export async function leagueOfTeam(teamId: number): Promise<number> {
  const c = teamLeague.get(teamId);
  if (c !== undefined) return c;
  const t = await api.team(teamId);
  const league = Number(t.league) || 0;
  teamLeague.set(teamId, league);
  return league;
}

export async function groupName(id: number): Promise<string> {
  const c = groupNames.get(id);
  if (c) return c;
  const g = await api.group(id);
  groupNames.set(id, g.name);
  return g.name;
}

export function groupTeams(id: number): Promise<Set<number>> {
  let p = groupTeamsMem.get(id);
  if (!p) {
    p = api.groupTeams(id).then(r => new Set(r.teams.map(t => Number(t.team))));
    p.catch(() => groupTeamsMem.delete(id));
    groupTeamsMem.set(id, p);
  }
  return p;
}

/** Run async jobs with a small concurrency limit (be gentle with the FUMBBL API). */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

export interface Category { key: string; name: string; groupId?: number; followed: boolean; matches: LiveMatch[] }

/** Sort running matches into categories: one per league (FUMBBL group), otherwise by division. */
export async function categorize(matches: LiveMatch[]): Promise<Category[]> {
  const followed = settings.get().followedGroups;
  const cats = new Map<string, Category>();
  for (const g of followed) cats.set(`g${g.id}`, { key: `g${g.id}`, name: g.name, groupId: g.id, followed: true, matches: [] });

  const leagues = await pool(matches, 4, async m => {
    if (m.division !== 'League') return 0;
    try { return await leagueOfTeam(m.teams[0].id); } catch { return 0; }
  });
  const names = new Map<number, string>();
  await pool([...new Set(leagues.filter(Boolean))], 4, async id => {
    try { names.set(id, await groupName(id)); } catch { names.set(id, `Ligue ${id}`); }
  });

  matches.forEach((m, i) => {
    const gid = leagues[i];
    const key = gid ? `g${gid}` : `d${m.division}`;
    let c = cats.get(key);
    if (!c) {
      c = gid
        ? { key, name: names.get(gid) ?? `Ligue ${gid}`, groupId: gid, followed: false, matches: [] }
        : { key, name: m.division || 'Autres', followed: false, matches: [] };
      cats.set(key, c);
    }
    c.matches.push(m);
  });
  return [...cats.values()].sort((a, b) =>
    Number(b.followed) - Number(a.followed) || b.matches.length - a.matches.length || a.name.localeCompare(b.name));
}

export function isFollowed(id: number) {
  return settings.get().followedGroups.some(g => g.id === id);
}

export function setFollowed(g: Group, follow: boolean) {
  const list = settings.get().followedGroups.filter(x => x.id !== g.id);
  if (follow) list.push(g);
  settings.set({ followedGroups: list });
}

/** Accepts "18934" or "https://fumbbl.com/p/group?op=view&group=18934". */
export function parseGroupInput(v: string): number | null {
  const m = v.trim().match(/(?:group=)?(\d+)\s*$/) ?? v.match(/group=(\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * Latest finished matches of a group. There is no group match list in the API, so we walk the global
 * match list (250 per page, newest first) and keep matches involving the group's teams.
 */
export async function groupRecentMatches(id: number, opts: { want: number; beforeId?: number; maxPages: number }): Promise<{ matches: Match[]; nextBeforeId: number | null }> {
  const teams = await groupTeams(id);
  // group/teams lags behind for freshly created teams: check the league of unknown newer teams
  const maxKnown = Math.max(0, ...teams);
  const found: Match[] = [];
  let before = opts.beforeId;
  for (let page = 0; page < opts.maxPages && found.length < opts.want; page++) {
    const list = before ? await api.matchesBefore(before) : await api.recent();
    if (!list.length) return { matches: found, nextBeforeId: null };
    const unknown = new Set<number>();
    for (const m of list) {
      const div = typeof m.division === 'string' ? m.division : m.division?.name;
      if (div !== 'League') continue;
      for (const t of [m.team1.id, m.team2.id]) if (!teams.has(t) && t > maxKnown) unknown.add(t);
    }
    await pool([...unknown], 4, async t => { try { if (await leagueOfTeam(t) === id) teams.add(t); } catch { /* ignore */ } });
    for (const m of list) if (teams.has(m.team1.id) || teams.has(m.team2.id)) found.push(m);
    before = list[list.length - 1].id - 1;
  }
  return { matches: found, nextBeforeId: before ?? null };
}
