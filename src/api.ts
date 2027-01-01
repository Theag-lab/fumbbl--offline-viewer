// FUMBBL public REST API (https://fumbbl.com/apidoc). All endpoints used here allow CORS.
import type { ReplayFile } from './ffb/types';

const API = 'https://fumbbl.com/api';

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API}/${path}`);
  if (!r.ok) throw new Error(`FUMBBL ${r.status}`);
  const data = await r.json();
  if (typeof data === 'string') throw new Error(data);
  return data as T;
}

export interface LiveTeam { id: number; side: 'home' | 'away'; name: string; coach: string; race: string; tv: string; score: number; logo?: string }
export interface LiveMatch { id: number; half: number; turn: number; division: string; scheduler: string; teams: LiveTeam[] }

export interface MatchTeam {
  id: number; name: string; score: number;
  roster: { id: number; name: string } | string;
  coach?: { id: number; name: string };
  casualties?: { bh: number; si: number; rip: number };
  logo?: number;
}
export interface Match {
  id: number; replayId: number; date: string; time: string;
  division: string | { name: string }; scheduler?: string; conceded?: string;
  team1: MatchTeam; team2: MatchTeam;
}

export const api = {
  current: () => get<LiveMatch[]>('match/current'),
  recent: () => get<Match[]>('match/list'),
  /** global list of finished matches, newest first, up to and including `id` (250 per page) */
  matchesBefore: (id: number) => get<Match[]>(`match/list/${id}`),
  team: (id: number) => get<{ id: number; name: string; league: number | string; division: string }>(`team/get/${id}`),
  group: (id: number) => get<{ id: number; name: string; type?: string; status?: string }>(`group/get/${id}`),
  groupTeams: (id: number) => get<{ id: number; teams: { team: string }[] }>(`group/teams/${id}`),
  match: (id: number) => get<Match>(`match/get/${id}`),
  teamMatches: (teamId: number) => get<Match[]>(`team/matches/${teamId}`),
  /** Latest matches of a coach, newest first (up to 250 per page; pass the last id to get older ones). */
  coachMatches: (coach: string, beforeId?: number) =>
    get<Match[]>(`match/list/${encodeURIComponent(coach)}${beforeId ? `/${beforeId}` : ''}`),
  searchCoach: (name: string) => get<{ id: number; name: string }[]>(`coach/search/${encodeURIComponent(name)}`),
  coachTeams: (coach: string | number) => get<{ id: number; name: string; teams: { id: number; name: string; race: string; teamValue: number; status?: string }[] }>(`coach/teams/${encodeURIComponent(String(coach))}`),
};

export const divisionName = (m: Match) => typeof m.division === 'string' ? m.division : m.division?.name ?? '';
export const rosterName = (t: MatchTeam) => typeof t.roster === 'string' ? t.roster : t.roster?.name ?? '';

/** Download the gzipped replay of a finished game. Returns the raw gzip bytes. */
export async function downloadReplayGz(replayId: number, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const r = await fetch(`${API}/replay/get/${replayId}/gz`);
  if (!r.ok) throw new Error(`Replay indisponible (${r.status})`);
  const type = r.headers.get('content-type') || '';
  if (!type.includes('gzip') && !type.includes('octet')) {
    const t = await r.text();
    throw new Error(t.slice(0, 120) || 'Replay indisponible');
  }
  const total = Number(r.headers.get('content-length')) || 0;
  if (!r.body) return new Uint8Array(await r.arrayBuffer());
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.length;
    onProgress?.(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function gunzipJson<T = ReplayFile>(bytes: Uint8Array): Promise<T> {
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const stream = new Blob([bytes as BlobPart]).stream();
  const text = await new Response(isGzip ? stream.pipeThrough(new DecompressionStream('gzip')) : stream).text();
  return JSON.parse(text) as T;
}

export async function gzipJson(obj: unknown): Promise<Uint8Array> {
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
