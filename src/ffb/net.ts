// FFB network protocol (christerk/ffb): JSON commands over WebSocket, compressed with LZString (UTF16).
import LZString from 'lz-string';
import { settings } from '../settings';
import { challengeResponse } from './auth';
import type { FfbGame, ReplayFile, ServerCommand } from './types';

export const DIRECT_WS = 'ws://fumbbl.com:22223/command';

/** WebSocket URL to use. Browsers block ws:// from https pages, so on https we go through the relay. */
export function wsUrl(): string {
  const custom = settings.get().wsUrl.trim();
  if (custom) return custom;
  if (location.protocol === 'https:') {
    return `wss://${location.host}${import.meta.env.BASE_URL}ffb-ws`;
  }
  return DIRECT_WS;
}

type Listener = (cmd: any) => void;
const utf8 = new TextDecoder('utf-8');

export class FfbConnection {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private pingTimer: number | undefined;
  onClose: ((ev: CloseEvent) => void) | null = null;

  connect(url = wsUrl()): Promise<void> {
    return new Promise((resolve, reject) => {
      let opened = false;
      const ws = new WebSocket(url);
      // the FFB server sends binary frames containing the UTF-8 encoded (LZString UTF16) text
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      ws.onopen = () => { opened = true; resolve(); };
      ws.onerror = () => { if (!opened) reject(new Error(`Connexion impossible à ${url}`)); };
      ws.onclose = ev => { window.clearInterval(this.pingTimer); this.onClose?.(ev); };
      ws.onmessage = ev => {
        const text = typeof ev.data === 'string' ? ev.data : utf8.decode(ev.data as ArrayBuffer);
        let json: any;
        try { json = JSON.parse(LZString.decompressFromUTF16(text) || text); } catch { try { json = JSON.parse(text); } catch { return; } }
        for (const l of this.listeners) l(json);
      };
    });
  }

  get isOpen() { return this.ws?.readyState === WebSocket.OPEN; }

  on(l: Listener) { this.listeners.add(l); return () => this.listeners.delete(l); }

  send(obj: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(LZString.compressToUTF16(JSON.stringify(obj)));
  }

  startPing(ms = 5000) {
    this.pingTimer = window.setInterval(() => this.send({ netCommandId: 'clientPing', timestamp: Date.now() }), ms);
  }

  close() {
    window.clearInterval(this.pingTimer);
    try { this.send({ netCommandId: 'clientCloseSession' }); } catch { /* ignore */ }
    this.ws?.close();
    this.ws = null;
  }
}

export interface Progress { (loaded: number, total: number): void }

/** Download a full replay (finished or running game) through the FFB server. No account needed. */
export async function fetchReplayViaWs(gameId: number, onProgress?: Progress, signal?: AbortSignal): Promise<ReplayFile> {
  const conn = new FfbConnection();
  await conn.connect();
  return new Promise((resolve, reject) => {
    let game: FfbGame | null = null;
    let done = false;
    const commands: ServerCommand[] = [];
    const timeout = window.setTimeout(() => fail(new Error('Délai dépassé')), 120_000);
    const fail = (e: Error) => { window.clearTimeout(timeout); conn.close(); reject(e); };
    signal?.addEventListener('abort', () => fail(new Error('Annulé')));
    conn.onClose = () => { if (!done) fail(new Error('Connexion fermée par le serveur')); };
    conn.on(cmd => {
      switch (cmd.netCommandId) {
        case 'serverGameState': game = cmd.game; break;
        case 'serverStatus':
          fail(new Error(`Serveur : ${cmd.serverStatus}${cmd.message ? ' — ' + cmd.message : ''}`)); break;
        case 'serverReplay':
          commands.push(...cmd.commandArray);
          onProgress?.(commands.length, cmd.totalNrOfCommands);
          if (cmd.lastCommand || commands.length >= cmd.totalNrOfCommands) {
            done = true;
            window.clearTimeout(timeout);
            conn.close();
            if (!game) return reject(new Error('État de partie manquant'));
            resolve({ game, gameLog: { commandArray: commands } });
          }
          break;
      }
    });
    conn.send({ netCommandId: 'clientRequestVersion' });
    conn.send({ netCommandId: 'clientReplay', gameId, replayToCommandNr: 0, coach: settings.get().coach || null });
  });
}

export { md5Hex } from './auth';

export interface SpectatorHandlers {
  onGame(game: FfbGame): void;
  onCommand(cmd: ServerCommand): void;
  onError(msg: string): void;
  onClose(): void;
}

/** Real-time spectating. Requires a FUMBBL account (coach name + password). */
export async function spectate(gameId: number, coach: string, md5Password: string, h: SpectatorHandlers): Promise<FfbConnection> {
  const conn = new FfbConnection();
  await conn.connect();
  conn.onClose = () => h.onClose();
  conn.on(cmd => {
    switch (cmd.netCommandId) {
      case 'serverVersion':
        conn.send({ netCommandId: 'clientPasswordChallenge', coach });
        break;
      case 'serverPasswordChallenge':
        conn.send({
          netCommandId: 'clientJoin', clientMode: 'spectator', coach,
          password: challengeResponse(cmd.challenge, md5Password),
          gameId, gameName: null, teamId: null, teamName: null,
          protocolVersion: null, clientName: 'fumbbl-viewer', clientVersion: '0.1.0',
        });
        break;
      case 'serverStatus':
        h.onError(String(cmd.serverStatus) + (cmd.message ? ' — ' + cmd.message : ''));
        break;
      case 'serverGameState':
        h.onGame(cmd.game);
        conn.startPing();
        break;
      case 'serverModelSync': case 'serverAddPlayer': case 'serverRemovePlayer': case 'serverZapPlayer':
      case 'serverTalk': case 'serverJoin': case 'serverLeave':
        h.onCommand(cmd);
        break;
    }
  });
  conn.send({ netCommandId: 'clientRequestVersion' });
  return conn;
}
