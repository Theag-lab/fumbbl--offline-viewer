import { stateFromGame } from './ffb/model';
import { FfbConnection, spectate } from './ffb/net';
import { Replayer } from './ffb/replayer';
import { settings } from './settings';

export interface ChatLine { coach: string | null; text: string; kind: 'talk' | 'staff' | 'info' }

export interface LiveCallbacks {
  /** a fresh game state arrived (join or reconnect) */
  onReady(r: Replayer): void;
  /** a game action arrived and was appended to the replayer */
  onAction(): void;
  onChat(line: ChatLine): void;
  onStatus(msg: string, spectators?: number): void;
  /** who is connected: coaches playing and spectators */
  onPeople(players: string[], spectators: string[]): void;
  onError(msg: string): void;
}

/**
 * Real-time spectating of a running game: joins the FFB server as a spectator (FUMBBL account
 * required) and shows every action as it happens. Spectators can also write in the spectator chat.
 */
export class LiveSession {
  private stopped = false;
  private conn: FfbConnection | null = null;
  private retries = 0;
  private players: string[] = [];
  private timer: number | undefined;
  replayer: Replayer | null = null;

  constructor(private gameId: number, private cb: LiveCallbacks) {}

  static hasCredentials() {
    const s = settings.get();
    return !!(s.coach && s.md5Password);
  }

  private everJoined = false;
  private gen = 0;
  private lastMessage = 0;
  private connecting = false;
  private watchdog: number | undefined;
  private wakeLock: { release(): Promise<void> } | null = null;
  private onVisibility = () => this.resume('visible');
  private onOnline = () => this.resume('online');

  /**
   * Connect and keep the game followed: mobile browsers suspend background pages and drop the
   * WebSocket, so we reconnect as soon as the page is visible again, and a watchdog (server pongs
   * every 5 s) detects silently dead connections.
   */
  async start() {
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pageshow', this.onVisibility);
    window.addEventListener('online', this.onOnline);
    this.watchdog = window.setInterval(() => this.check(), 5000);
    this.keepScreenOn();
    await this.connect(true);
  }

  private get alive() {
    return !!this.conn?.isOpen && Date.now() - this.lastMessage < 20_000;
  }

  private check() {
    if (this.stopped || document.hidden || !this.everJoined || this.connecting) return;
    if (!this.alive) { this.cb.onStatus('connexion perdue, reconnexion…'); this.connect(false); }
  }

  private resume(why: string) {
    if (this.stopped || document.hidden) return;
    this.keepScreenOn();
    if (!this.everJoined || this.connecting) return;
    // back from background: the socket is usually dead, reconnect right away
    if (!this.conn?.isOpen || Date.now() - this.lastMessage > 8000 || why === 'online') {
      this.retries = 0;
      this.cb.onStatus('reconnexion…');
      this.connect(false);
    }
  }

  private scheduleRetry() {
    window.clearTimeout(this.timer);
    if (this.stopped) return;
    if (document.hidden) { this.cb.onStatus('en pause (application en arrière-plan)'); return; }
    const delay = Math.min(15_000, 1000 * 2 ** this.retries++);
    this.cb.onStatus(`connexion perdue, nouvel essai dans ${Math.round(delay / 1000)} s…`);
    this.timer = window.setTimeout(() => this.connect(false), delay);
  }

  private async connect(first: boolean) {
    if (this.stopped || this.connecting) return;
    const { coach, md5Password } = settings.get();
    if (!coach || !md5Password) throw new Error('Compte FUMBBL requis');
    this.connecting = true;
    window.clearTimeout(this.timer);
    const gen = ++this.gen;
    const old = this.conn;
    this.conn = null;
    old?.close();
    if (first) this.cb.onStatus('connexion…');
    let conn: FfbConnection;
    try {
      conn = await spectate(this.gameId, coach, md5Password, {
        onGame: game => {
          if (gen !== this.gen) return;
          this.everJoined = true;
          this.retries = 0;
          this.replayer = new Replayer(game, [], stateFromGame(game));
          this.cb.onReady(this.replayer);
          this.cb.onStatus('en direct');
        },
        onCommand: cmd => { if (gen === this.gen) this.handle(cmd); },
        onError: msg => {
          if (gen !== this.gen) return;
          if (!this.everJoined) this.cb.onError(/password/i.test(msg) ? 'Identifiants FUMBBL refusés (coach ou mot de passe incorrect)' : msg);
          else this.cb.onStatus(msg);
        },
        onClose: () => {
          if (gen !== this.gen || this.stopped) return;
          if (!this.everJoined) { this.cb.onStatus('déconnecté'); return; }
          this.scheduleRetry();
        },
      });
    } catch (e) {
      this.connecting = false;
      if (first && !this.everJoined) throw e;
      this.scheduleRetry();
      return;
    }
    this.connecting = false;
    if (gen !== this.gen || this.stopped) { conn.close(); return; }
    this.conn = conn;
    this.lastMessage = Date.now();
    conn.on(() => { this.lastMessage = Date.now(); });
  }

  private handle(cmd: any) {
    switch (cmd.netCommandId) {
      case 'serverTalk':
        for (const t of cmd.talks ?? []) this.cb.onChat({ coach: cmd.coach ?? null, text: t, kind: cmd.talkMode && cmd.talkMode !== 'REGULAR' ? 'staff' : 'talk' });
        break;
      case 'serverJoin': case 'serverLeave':
        if (cmd.coach && cmd.clientMode === 'spectator') this.cb.onChat({ coach: null, text: `${cmd.coach} ${cmd.netCommandId === 'serverJoin' ? 'a rejoint' : 'est parti'}`, kind: 'info' });
        else if (cmd.coach) this.cb.onChat({ coach: null, text: `${cmd.coach} (joueur) ${cmd.netCommandId === 'serverJoin' ? 'est connecté' : 's’est déconnecté'}`, kind: 'info' });
        if (Array.isArray(cmd.playerNames)) this.players = cmd.playerNames;
        if (Array.isArray(cmd.spectatorNames)) this.cb.onPeople(this.players, cmd.spectatorNames);
        this.cb.onStatus('en direct', cmd.spectators);
        break;
      default:
        if (this.replayer?.append([cmd])) this.cb.onAction();
    }
  }

  /** Keep the screen on while watching (the OS would otherwise sleep and cut the connection). */
  private async keepScreenOn() {
    try {
      if (this.wakeLock || document.hidden) return;
      const wl = await (navigator as any).wakeLock?.request('screen');
      if (!wl) return;
      this.wakeLock = wl;
      wl.addEventListener?.('release', () => { this.wakeLock = null; });
    } catch { /* not supported or refused */ }
  }

  sendChat(text: string) {
    text = text.trim();
    if (text) this.conn?.send({ netCommandId: 'clientTalk', talk: text.slice(0, 500) });
  }

  stop() {
    this.stopped = true;
    window.clearTimeout(this.timer);
    window.clearInterval(this.watchdog);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pageshow', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    this.wakeLock?.release().catch(() => {});
    this.gen++;
    this.conn?.close();
  }
}
