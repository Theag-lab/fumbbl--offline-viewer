import { downloadReplayGz, gunzipJson, gzipJson } from '../api';
import { GameInfo } from '../ffb/model';
import { fetchReplayViaWs } from '../ffb/net';
import type { ReplayFile } from '../ffb/types';
import { cacheAssets, library, requestPersistence, type SavedReplay } from './db';

export type ProgressFn = (msg: string, ratio?: number) => void;

function metaFor(key: string, file: ReplayFile, gz: Uint8Array, replayId?: number): SavedReplay {
  const g = file.game;
  const sh = g.gameResult?.teamResultHome?.score ?? 0;
  const sa = g.gameResult?.teamResultAway?.score ?? 0;
  return {
    key, replayId, gameId: g.gameId,
    title: `${g.teamHome.teamName} ${sh} - ${sa} ${g.teamAway.teamName}`,
    home: g.teamHome.teamName, away: g.teamAway.teamName,
    homeCoach: g.teamHome.coach, awayCoach: g.teamAway.coach,
    scoreHome: sh, scoreAway: sa,
    date: (g.finished || g.started || '').slice(0, 10),
    size: gz.length, savedAt: Date.now(),
  };
}

/**
 * Get a replay by FUMBBL replay id (= FFB game id). Tries the HTTP archive first (finished games),
 * then the FFB server over WebSocket (works for running games too).
 */
export async function fetchReplay(replayId: number, progress?: ProgressFn): Promise<{ file: ReplayFile; gz: Uint8Array }> {
  try {
    progress?.('Téléchargement du replay…');
    const gz = await downloadReplayGz(replayId, (l, t) => progress?.(`Téléchargement ${(l / 1024).toFixed(0)} Ko`, t ? l / t : undefined));
    progress?.('Décompression…');
    const file = await gunzipJson<ReplayFile>(gz);
    if (!file?.game || !file?.gameLog) throw new Error('Format inattendu');
    return { file, gz };
  } catch (httpErr) {
    progress?.('Archive HTTP indisponible, connexion au serveur de jeu…');
    try {
      const file = await fetchReplayViaWs(replayId, (l, t) => progress?.(`Réception ${l}/${t} actions`, t ? l / t : undefined));
      return { file, gz: await gzipJson(file) };
    } catch (wsErr) {
      throw new Error(`${(wsErr as Error).message} (HTTP : ${(httpErr as Error).message})`);
    }
  }
}

export async function saveReplay(file: ReplayFile, gz: Uint8Array, replayId?: number, key?: string): Promise<SavedReplay> {
  const meta = metaFor(key ?? (replayId ? `r${replayId}` : `g${file.game.gameId}`), file, gz, replayId);
  await requestPersistence();
  await library.save(meta, gz);
  await cacheAssets(new GameInfo(file.game).allIconUrls());
  return meta;
}

export async function downloadForOffline(replayId: number, progress?: ProgressFn): Promise<SavedReplay> {
  const { file, gz } = await fetchReplay(replayId, progress);
  progress?.('Enregistrement et images…');
  return saveReplay(file, gz, replayId);
}

export async function loadSaved(key: string): Promise<ReplayFile> {
  const gz = await library.data(key);
  if (!gz) throw new Error('Replay introuvable dans la bibliothèque');
  return gunzipJson<ReplayFile>(gz);
}

/** Import a .gz / .json replay file chosen by the user. */
export async function importFile(f: File): Promise<SavedReplay> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const raw = await gunzipJson<any>(bytes);
  // accept both the archive format and a raw dump of server messages
  let file: ReplayFile;
  if (raw.game && raw.gameLog) file = raw;
  else if (Array.isArray(raw)) {
    const gs = raw.find((m: any) => m.netCommandId === 'serverGameState');
    const cmds = raw.filter((m: any) => m.netCommandId === 'serverReplay').flatMap((m: any) => m.commandArray);
    if (!gs) throw new Error('Fichier non reconnu');
    file = { game: gs.game, gameLog: { commandArray: cmds } };
  } else throw new Error('Fichier non reconnu');
  const gz = bytes[0] === 0x1f ? bytes : await gzipJson(file);
  return saveReplay(file, gz, undefined, `f${file.game.gameId || Date.now()}`);
}

export async function exportSaved(meta: SavedReplay) {
  const gz = await library.data(meta.key);
  if (!gz) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([gz as BlobPart], { type: 'application/gzip' }));
  a.download = `fumbbl-${meta.replayId ?? meta.gameId}.json.gz`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
