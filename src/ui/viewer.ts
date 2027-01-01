import { baseState, BOX, boxOf, PS, type ViewState } from '../ffb/model';
import { Replayer, type Banner } from '../ffb/replayer';
import { PitchRenderer } from '../render/pitch';
import { settings } from '../settings';
import { loadImage } from '../storage/db';
import { clear, h, longPress, toast } from './dom';

const BOX_LABEL: Record<number, string> = {
  [BOX.RSV]: 'Réserves', [BOX.KO]: 'K.O.', [BOX.BH]: 'Blessés', [BOX.SI]: 'Blessures graves',
  [BOX.RIP]: 'Morts', [BOX.BAN]: 'Exclus', [BOX.MNG]: 'Absents',
};
const STATE_LABEL: Record<number, string> = {
  [PS.STANDING]: 'Debout', [PS.MOVING]: 'En mouvement', [PS.PRONE]: 'À terre', [PS.STUNNED]: 'Sonné',
  [PS.KNOCKED_OUT]: 'K.O.', [PS.BADLY_HURT]: 'Blessé', [PS.SERIOUS_INJURY]: 'Blessure grave', [PS.RIP]: 'Mort',
  [PS.RESERVE]: 'Réserve', [PS.MISSING]: 'Absent', [PS.BANNED]: 'Exclu', [PS.FALLING]: 'Chute',
};
const WEATHER: Record<string, string> = {
  'Nice Weather': '⛅', 'Sweltering Heat': '🔥', 'Very Sunny': '☀️', 'Pouring Rain': '🌧️', 'Blizzard': '❄️',
};
const BOX_REASON: Record<string, string> = {
  blocked: 'bloqué', fouled: 'agressé', crowdPushed: 'poussé dans la foule', crowdKicked: 'botté dans la foule',
  dodgeFail: 'esquive ratée', gfiFail: 'foncer raté', foulBan: 'expulsé pour agression', secretWeaponBan: 'expulsé (arme secrète)',
  kicked: 'botté', leapFail: 'saut raté', stabbed: 'poignardé', hitByRock: 'touché par un rocher', eaten: 'dévoré',
  hitByThrownPlayer: 'percuté par un joueur lancé', landingFail: 'atterrissage raté', piledOn: 'écrasé (Piling On)',
  chainsaw: 'tronçonné', bitten: 'mordu par un coéquipier', nurglesRot: 'infecté (Nurgle)', lightning: 'foudroyé',
  fireball: 'touché par une boule de feu', koOnPilingOn: 'KO en Piling On', bomb: 'touché par une bombe',
  ballAndChain: 'touché par un boulet', projectileVomit: 'vomi dessus', trapDoorFall: 'tombé dans une trappe',
  officiousRef: 'expulsé par l’arbitre', thrownKeg: 'touché par un tonneau', breatheFire: 'brûlé (souffle de feu)',
  mng: 'convalescent', quickBite: 'mordu', saboteur: 'KO en sabotant', sabotaged: 'arme sabotée',
};
const INJ_TYPE: Record<string, string> = {
  block: 'bloqué par', foul: 'agressé par', crowdpush: 'poussé dans la foule par', dropDodge: 'esquive ratée',
  dropGfi: 'foncer raté', dropLeap: 'saut raté', stab: 'poignardé par', chainsaw: 'tronçonné par',
};
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

export interface ViewerOptions {
  live?: boolean;
  onSave?: () => Promise<void>;
  saved?: boolean;
  startAtEnd?: boolean;
  /** live: send a message to the spectator chat */
  onSendChat?: (text: string) => void;
}

export class Viewer {
  private renderer: PitchRenderer;
  private playing = false;
  private timer: number | undefined;
  private els: Record<string, HTMLElement> = {};
  private logRows: HTMLElement[] = [];
  private lastLogCount = 0;
  private lastTurnCount = -1;
  private speed = settings.get().speed;
  private destroyed = false;
  private liveStatus = '';
  private onKey = (e: KeyboardEvent) => this.key(e);
  private onResize = () => this.layout();

  constructor(private root: HTMLElement, readonly replayer: Replayer, private opts: ViewerOptions = {}) {
    const canvas = h('canvas.pitch', { 'aria-label': 'Terrain' }) as HTMLCanvasElement;
    this.renderer = new PitchRenderer(canvas, replayer.info);
    this.build(canvas);
    this.bindPointer(canvas);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('resize', this.onResize);
    this.layout();
    this.replayer.seek(opts.startAtEnd ? replayer.length : 0);
    this.update(false);
    // the turn strip is only filled by the first update: measure again
    requestAnimationFrame(() => { if (!this.destroyed) this.layout(); });
  }

  /** Long press (touch) or click (mouse) on a player opens its card; a short tap closes it. */
  private bindPointer(canvas: HTMLCanvasElement) {
    let timer: number | undefined;
    let start: { x: number; y: number } | null = null;
    let long = false;
    const playerAt = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return this.renderer.playerAt(e.clientX - r.left, e.clientY - r.top);
    };
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      start = { x: e.clientX, y: e.clientY }; long = false;
      window.clearTimeout(timer);
      if (e.pointerType !== 'mouse') {
        timer = window.setTimeout(() => {
          const id = playerAt(e);
          if (id) { long = true; navigator.vibrate?.(15); this.showPlayer(id); }
        }, 420);
      }
    });
    canvas.addEventListener('pointermove', e => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) window.clearTimeout(timer);
    });
    const end = (e: PointerEvent) => {
      window.clearTimeout(timer);
      if (!start) return;
      start = null;
      if (long) return;
      if (e.pointerType === 'mouse') this.showPlayer(playerAt(e));
      else if (this.selected) this.showPlayer(null);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', () => { window.clearTimeout(timer); start = null; });
  }

  destroy() {
    this.destroyed = true;
    window.clearTimeout(this.bannerTimer);
    this.pause();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('resize', this.onResize);
    document.body.classList.remove('compact-viewer', 'portrait-viewer');
  }

  private build(canvas: HTMLCanvasElement) {
    const info = this.replayer.info;
    const team = (home: boolean) => {
      const t = info.team(home);
      const logo = info.logoFor(home);
      const img = h('img.logo', { alt: '' }) as HTMLImageElement;
      if (logo) loadImage(logo).then(i => { if (i) img.src = i.src; else img.remove(); }); else img.remove();
      return h('div.sb-team' + (home ? '.home' : '.away'), null, img,
        h('div', null, h('strong', null, t.teamName), h('small', null, `${t.coach} · ${t.race}`)));
    };
    const rr = (home: boolean) => h('span.sb-rr' + (home ? '.home' : '.away'), { title: 'Relances' }, h('i.rr-icon'), h('b', null, '0'));
    const e = this.els;
    e.home = team(true);
    e.away = team(false);
    e.playing = h('span.sb-playing');
    e.turn = h('span.sb-turn');
    e.weather = h('span.sb-weather');
    e.rrHome = rr(true);
    e.rrAway = rr(false);
    e.score = h('span.sb-score', null, h('span.sh'), h('span.sep', null, '-'), h('span.sa'));
    e.status = h('div.sb-status');
    e.slider = h('input.timeline', { type: 'range', min: 0, max: this.replayer.length, value: 0, 'aria-label': 'Position' });
    e.slider.addEventListener('input', () => { this.pause(); this.replayer.seek(Number((e.slider as HTMLInputElement).value)); this.update(false); });
    e.pos = h('span.pos');
    e.play = h('button.ctrl.play', { onclick: () => this.toggle(), title: 'Lecture/Pause (Espace)' }, '▶');
    const btn = (label: string, title: string, fn: () => void) => h('button.ctrl', { onclick: () => { this.pause(); fn(); this.update(true); }, title }, label);
    e.speed = h('button.ctrl.speed', { onclick: () => this.cycleSpeed(), title: 'Vitesse' }, `×${this.speed}`);
    e.turns = h('div.turns');
    e.log = h('div.log');
    e.dugHome = h('div.dugout');
    e.dugAway = h('div.dugout');
    e.card = h('div.player-card', { hidden: true });
    e.liveBadge = h('span.live-badge', { hidden: !this.opts.live }, 'EN DIRECT');
    e.save = this.opts.onSave ? h('button.btn.small', {
      disabled: this.opts.saved,
      onclick: async () => {
        const b = e.save as HTMLButtonElement; b.disabled = true; b.textContent = 'Enregistrement…';
        try { await this.opts.onSave!(); b.textContent = '✓ Hors ligne'; toast('Disponible hors connexion'); }
        catch (err) { b.disabled = false; b.textContent = '⬇ Hors ligne'; toast((err as Error).message, 5000); }
      },
    }, this.opts.saved ? '✓ Hors ligne' : '⬇ Hors ligne') : h('span');
    e.banner = h('div.banner', { 'aria-live': 'polite' });
    e.pitchWrap = h('div.pitch-wrap', null, h('div.pitch-box', null, canvas, e.banner,
      h('div.float-ctrl', null,
        h('button', { onclick: () => { this.pause(); this.replayer.step(-1); this.update(false); }, 'aria-label': 'Action précédente' }, '◀'),
        e.play2 = h('button', { onclick: () => this.toggle(), 'aria-label': 'Lecture/Pause' }, '▶'),
        h('button', { onclick: () => { this.pause(); this.replayer.step(1); this.update(true); }, 'aria-label': 'Action suivante' }, '▶|')),
      h('button.back-pill', { onclick: () => (history.length > 1 ? history.back() : (location.hash = '#/live')), 'aria-label': 'Retour' }, '‹ Retour'),
      e.card));

    const panelTabs = h('div.panel-tabs', null,
      h('button.active', { onclick: (ev: Event) => this.panel('log', ev) }, 'Actions & chat'),
      e.benchTab = h('button', { onclick: (ev: Event) => this.panel('bench', ev) }, 'Bancs'));
    // FFB mobile layout: actions and chat side by side, latest lines at the bottom
    e.chat = h('div.log.chat');
    const chatInput = h('input', { type: 'text', placeholder: 'Message aux spectateurs…', maxlength: 500, enterkeyhint: 'send' }) as HTMLInputElement;
    const chatForm = this.opts.onSendChat ? h('form.chat-form', {
      onsubmit: (ev: Event) => { ev.preventDefault(); if (chatInput.value.trim()) { this.opts.onSendChat!(chatInput.value); chatInput.value = ''; } },
    }, chatInput, h('button.btn.small', { type: 'submit' }, 'Envoyer')) : null;
    if (!this.opts.live) e.chat.appendChild(h('div.log-line.muted', null, 'Le chat n’est pas enregistré dans les replays.'));
    e.panelLog = h('div.panel.log-panel', null,
      h('div.pane', null, h('div.pane-title', null, 'Actions'), e.log),
      h('div.pane', null, h('div.pane-title', null, 'Chat', this.opts.live ? (e.specBtn = h('button.spec-count', { title: 'Appui long : voir les spectateurs' }, '👁 0')) : null,
        e.people = h('div.people', { hidden: true })), e.chat, chatForm));
    if (e.specBtn) this.bindPeopleButton(e.specBtn);
    for (const box of [e.log, e.chat]) box.addEventListener('scroll', () => {
      box.dataset.pinned = String(box.scrollTop + box.clientHeight >= box.scrollHeight - 24);
    });
    e.benchHomeHead = h('h4.bench-head.home');
    e.benchAwayHead = h('h4.bench-head.away');
    e.panelBench = h('div.panel.bench-panel', { hidden: true }, e.benchHomeHead, e.dugHome, e.benchAwayHead, e.dugAway);

    clear(this.root,
      h('div.viewer' + (this.opts.live ? '.live' : ''), null,
        h('header.scoreboard', null, e.home,
          h('div.sb-mid', null,
            h('div.sb-line', null, e.playing, e.turn, e.weather, e.liveBadge),
            h('div.sb-line.big', null, e.rrHome, e.score, e.rrAway),
            e.status),
          e.away),
        h('div.stage', null,
          h('div.main-col', null,
            e.pitchWrap,
            e.controls = h('div.controls', null,
              h('div.ctrl-row', null,
                btn('⏮', 'Début', () => this.replayer.seek(0)),
                btn('⏪', 'Tour précédent (PgUp)', () => this.replayer.seek(this.replayer.prevTurnIndex())),
                btn('◀', 'Action précédente (←)', () => this.replayer.step(-1)),
                e.play,
                btn('▶|', 'Action suivante (→)', () => this.replayer.step(1)),
                btn('⏩', 'Tour suivant (PgDn)', () => { const n = this.replayer.nextTurnIndex(); this.replayer.seek(n ?? this.replayer.length); }),
                btn('⏭', 'Fin', () => this.replayer.seek(this.replayer.length)),
                e.speed),
              h('div.ctrl-row', null, e.slider, e.pos, e.save)),
            e.turns),
          e.side = h('aside.side', null, panelTabs, e.panelLog, e.panelBench))));
    e.header = this.root.querySelector('header.scoreboard') as HTMLElement;
    e.viewer = this.root.querySelector('.viewer') as HTMLElement;
  }

  private panel(which: 'log' | 'bench', ev: Event) {
    const tabs = (ev.currentTarget as HTMLElement).parentElement!.children;
    for (const t of tabs) t.classList.toggle('active', t === ev.currentTarget);
    this.els.panelLog.hidden = which !== 'log';
    this.els.panelBench.hidden = which !== 'bench';
  }

  private layout() {
    const e = this.els;
    // phone: pitch first and as big as possible, compact score bar right under it (like the FFB mobile client)
    const compact = window.innerWidth < 760;
    document.body.classList.toggle('compact-viewer', compact);
    // portrait desktop screen: panels go under the pitch so it can use the full width
    const portrait = !compact && window.innerHeight > window.innerWidth * 1.1;
    document.body.classList.toggle('portrait-viewer', portrait);
    // score bar: under the pitch on phones / portrait screens, top of the side column on landscape desktop
    if (compact || portrait) { if (e.header.previousElementSibling !== e.pitchWrap) e.pitchWrap.after(e.header); }
    else if (e.header.parentElement !== e.side) e.side.prepend(e.header);
    e.header.classList.toggle('in-side', !compact && !portrait);
    const w = e.pitchWrap.clientWidth || this.root.clientWidth;
    let maxH: number;
    if (compact) {
      // phone: pitch + score bar fill the screen, controls and panels are below (or floating)
      maxH = window.innerHeight - 56;
    } else {
      // desktop: everything that must stay visible under the pitch (controls, turn strip) is subtracted
      const top = e.pitchWrap.getBoundingClientRect().top + window.scrollY;
      const below = (this.opts.live ? 12 : (e.controls.offsetHeight + e.turns.offsetHeight + 24)) + (portrait ? e.header.offsetHeight + 6 : 0);
      maxH = Math.max(260, window.innerHeight - top - below);
    }
    // automatic orientation: whichever gives the biggest squares (portrait screens get a vertical pitch)
    const o = settings.get().orientation;
    const sqH = Math.min(w / 26, maxH / 15), sqV = Math.min(w / 15, maxH / 26);
    const vertical = o === 'vertical' || (o === 'auto' && sqV > sqH * 1.05);
    this.renderer.resize(w, maxH, vertical);
    e.pitchWrap.classList.toggle('vertical', vertical);
    // banner font sizes are relative to the pitch width
    (e.pitchWrap.firstElementChild as HTMLElement).style.setProperty('--pw', (this.renderer.canvas as HTMLCanvasElement).style.width);
  }

  private key(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || this.opts.live) return;
    const map: Record<string, () => void> = {
      ' ': () => this.toggle(),
      ArrowRight: () => { this.pause(); this.replayer.step(1); this.update(true); },
      ArrowLeft: () => { this.pause(); this.replayer.step(-1); this.update(false); },
      PageDown: () => { this.pause(); this.replayer.seek(this.replayer.nextTurnIndex() ?? this.replayer.length); this.update(false); },
      PageUp: () => { this.pause(); this.replayer.seek(this.replayer.prevTurnIndex()); this.update(false); },
      Home: () => { this.pause(); this.replayer.seek(0); this.update(false); },
      End: () => { this.pause(); this.replayer.seek(this.replayer.length); this.update(false); },
    };
    const fn = map[e.key];
    if (fn) { e.preventDefault(); fn(); }
  }

  toggle() { this.playing ? this.pause() : this.play(); }

  play() {
    if (this.replayer.position >= this.replayer.length) {
      if (this.opts.live) return; else this.replayer.seek(0);
    }
    this.playing = true;
    this.els.play.textContent = '⏸';
    this.els.play2.textContent = '⏸';
    this.tick();
  }

  pause() {
    this.playing = false;
    window.clearTimeout(this.timer);
    if (this.els.play) this.els.play.textContent = '▶';
    if (this.els.play2) this.els.play2.textContent = '▶';
  }

  private tick() {
    if (!this.playing || this.destroyed) return;
    if (this.replayer.position >= this.replayer.length) { this.pause(); return; }
    // skip "empty" commands without waiting
    let delay = 0;
    do {
      this.replayer.step(1);
      delay = this.replayer.delayFor(this.replayer.position);
    } while (delay < 50 && this.replayer.position < this.replayer.length);
    // when lagging far behind in live mode, catch up faster
    const behind = this.replayer.length - this.replayer.position;
    const speed = this.opts.live && behind > 40 ? Math.max(this.speed, 8) : this.speed;
    this.update(true, Math.min(250, delay / speed));
    this.timer = window.setTimeout(() => this.tick(), delay / speed);
  }

  private cycleSpeed() {
    const i = SPEEDS.indexOf(this.speed);
    this.speed = SPEEDS[(i + 1) % SPEEDS.length];
    settings.set({ speed: this.speed });
    this.els.speed.textContent = `×${this.speed}`;
  }

  /** Live: a new action arrived, show it right away (no rewind in live mode). */
  liveAction() {
    this.replayer.seek(this.replayer.length);
    this.update(true);
  }

  setLiveStatus(status: string, spectators?: number) {
    if (spectators != null) { this.spectators = spectators; if (this.els.specBtn) this.els.specBtn.textContent = `👁 ${spectators}`; }
    this.liveStatus = status + (this.spectators ? ` · ${this.spectators} spectateur${this.spectators > 1 ? 's' : ''}` : '');
    this.renderStatus(this.replayer.state);
  }
  private spectators = 0;

  private peopleList: [string[], string[]] = [[], []];

  /** Players and spectators connected to the live game (from serverJoin / serverLeave). */
  setPeople(players: string[], spectators: string[]) {
    this.peopleList = [players, spectators];
    if (this.els.specBtn) this.els.specBtn.textContent = `👁 ${spectators.length}`;
    if (!this.els.people.hidden) this.renderPeople();
  }

  private renderPeople() {
    const [players, specs] = this.peopleList;
    clear(this.els.people,
      h('button.close', { onclick: () => { this.els.people.hidden = true; }, 'aria-label': 'Fermer' }, '×'),
      h('b', null, 'Joueurs'), h('div', null, players.length ? players.join(', ') : '—'),
      h('b', null, `Spectateurs (${specs.length})`),
      h('ul', null, specs.length ? specs.map(n => h('li', null, n)) : h('li.muted', null, 'aucun')));
  }

  /** Long press (or click) on the spectator count shows who is watching. */
  private bindPeopleButton(btn: HTMLElement) {
    let timer: number | undefined;
    let longOpened = false;
    const open = () => { this.renderPeople(); this.els.people.hidden = false; navigator.vibrate?.(15); };
    btn.addEventListener('contextmenu', e => e.preventDefault());
    btn.addEventListener('pointerdown', () => { longOpened = false; timer = window.setTimeout(() => { longOpened = true; open(); }, 450); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, () => window.clearTimeout(timer));
    // the click that follows a long press must not close the list again
    btn.addEventListener('click', () => {
      if (longOpened) { longOpened = false; return; }
      if (this.els.people.hidden) open(); else this.els.people.hidden = true;
    });
  }

  addChat(coach: string | null, text: string, kind: 'talk' | 'staff' | 'info') {
    const box = this.els.chat;
    const pinned = box.dataset.pinned !== 'false';
    box.appendChild(h('div.log-line.chat-' + kind, null, coach ? h('b', null, `${coach} : `) : null, text));
    while (box.children.length > 300) box.firstChild!.remove();
    if (pinned) box.scrollTop = box.scrollHeight;
  }

  private prevPos = -1;
  private bannerQueue: Banner[] = [];
  private bannerTimer: number | undefined;

  /** Announce kick-off results and weather that were just reached (playback, step or live). */
  private checkBanners() {
    const pos = this.replayer.position, prev = this.prevPos;
    this.prevPos = pos;
    if (prev < 0 || pos === prev) return;
    const forward = pos > prev && pos - prev <= 60;
    const fresh = this.replayer.banners.filter(b => forward ? b.index > prev && b.index <= pos : b.index === pos);
    if (!fresh.length) return;
    this.bannerQueue.push(...fresh);
    if (this.bannerTimer === undefined) this.nextBanner();
  }

  private nextBanner() {
    const b = this.bannerQueue.shift();
    const el = this.els.banner;
    if (!b) { this.bannerTimer = undefined; el.replaceChildren(); return; }
    // re-create the node so the CSS animation restarts
    el.replaceChildren(h('div.banner-text.' + b.kind + (b.title.length > 13 ? '.long' : ''), null, h('small', null, b.subtitle), h('strong', null, b.title)));
    this.bannerTimer = window.setTimeout(() => this.nextBanner(), 2600);
  }

  update(animate: boolean, animMs = 180) {
    const s = this.replayer.state;
    this.checkBanners();
    this.renderer.setState(s, animate, animMs, this.replayer.visibleEvents());
    const slider = this.els.slider as HTMLInputElement;
    slider.max = String(this.replayer.length);
    slider.value = String(this.replayer.position);
    this.els.pos.textContent = `${this.replayer.position}/${this.replayer.length}`;
    (this.els.score.querySelector('.sh') as HTMLElement).textContent = String(s.scoreHome);
    (this.els.score.querySelector('.sa') as HTMLElement).textContent = String(s.scoreAway);
    this.els.rrHome.querySelector('b')!.textContent = String(s.rerollsHome);
    this.els.rrAway.querySelector('b')!.textContent = String(s.rerollsAway);
    this.renderStatus(s);
    this.els.home.classList.toggle('active', s.homePlaying && s.half > 0);
    this.els.away.classList.toggle('active', !s.homePlaying && s.half > 0);
    this.renderLog();
    this.renderTurns();
    this.renderDugouts(s);
    if (this.selected) this.showPlayer(this.selected, this.cardFloating);
  }

  private renderStatus(s: ViewState) {
    const info = this.replayer.info;
    const playing = this.els.playing;
    if (s.finished && !this.opts.live) { playing.textContent = 'Terminé'; playing.className = 'sb-playing'; }
    else if (s.half === 0) { playing.textContent = 'Avant-match'; playing.className = 'sb-playing'; }
    else {
      playing.textContent = `${info.team(s.homePlaying).teamName} joue`;
      playing.className = 'sb-playing ' + (s.homePlaying ? 'home' : 'away');
    }
    // FFB style: "H2 T 4 - 3" = half, home turn - away turn
    clear(this.els.turn, s.half ? [`H${s.half > 2 ? 'P' : s.half} T `, h('b', null, String(s.turnHome)), ` - ${s.turnAway}`] : '');
    if (s.half && !s.homePlaying) clear(this.els.turn, `H${s.half > 2 ? 'P' : s.half} T ${s.turnHome} - `, h('b', null, String(s.turnAway)));
    this.els.weather.textContent = WEATHER[s.weather] ?? '';
    this.els.weather.title = s.weather;
    this.els.status.textContent = this.liveStatus;
    this.els.status.hidden = !this.liveStatus;
    this.els.status.classList.toggle('warn', /perdue|pause|reconnexion|déconnecté|essai/.test(this.liveStatus));
  }

  private renderTurns() {
    const turns = this.replayer.turns;
    if (turns.length !== this.lastTurnCount) {
      this.lastTurnCount = turns.length;
      const info = this.replayer.info;
      clear(this.els.turns, turns.map(t => h('button.turn' + (t.home ? '.home' : '.away'), {
        title: `${t.half}e mi-temps, tour ${t.turn} — ${info.team(t.home).teamName}`,
        onclick: () => { this.pause(); this.replayer.seek(t.index); this.update(false); },
        'data-index': t.index,
      }, `${t.half > 2 ? 'P' : t.half}·${t.turn}`)));
    }
    const cur = this.replayer.currentTurn();
    for (const b of this.els.turns.children) {
      const active = cur != null && Number((b as HTMLElement).dataset.index) === cur.index;
      if (active && !b.classList.contains('current')) {
        const strip = this.els.turns, el = b as HTMLElement;
        strip.scrollLeft = el.offsetLeft - strip.offsetLeft - strip.clientWidth / 2 + el.clientWidth / 2;
      }
      b.classList.toggle('current', active);
    }
  }

  private renderLog() {
    const log = this.replayer.log;
    for (let i = this.lastLogCount; i < log.length; i++) {
      const l = log[i];
      const row = h('div.log-line.' + l.kind + (l.home === true ? '.home' : l.home === false ? '.away' : ''), {
        onclick: () => { if (this.opts.live) return; this.pause(); this.replayer.seek(l.index); this.update(false); },
      }, l.text);
      this.logRows.push(row);
      this.els.log.appendChild(row);
    }
    this.lastLogCount = log.length;
    const pos = this.replayer.position;
    let last: HTMLElement | null = null;
    for (let i = 0; i < log.length; i++) {
      const done = log[i].index <= pos;
      this.logRows[i].classList.toggle('future', !done);
      if (done) last = this.logRows[i];
    }
    this.logRows.forEach(r => r.classList.remove('current'));
    last?.classList.add('current');
    // only the latest lines are in view; scroll up for older ones
    const box = this.els.log;
    if (box.dataset.pinned !== 'false' || !this.playing) box.scrollTop = box.scrollHeight;
  }

  /** Injury rolls suffered so far, and the current reason for being in a box. */
  private playerHistory(id: string) {
    const info = this.replayer.info;
    const inj = this.replayer.injuriesOf(id);
    const st = this.replayer.state.players[id];
    const inBox = !!boxOf(st?.coord);
    const why = inBox ? this.outReason(id) : '';
    if (!inj.length && !why) return null;
    const b = this.replayer.state.boxInfo[id];
    const left = inBox && b?.reason ? [BOX_REASON[b.reason] ?? b.reason, b.by ? `par ${info.playerName(b.by)}` : '', b.turn ? `· T${b.turn}${b.half ? ` (MT${b.half > 2 ? 'P' : b.half})` : ''}` : ''].filter(Boolean).join(' ') : '';
    return h('div.pc-hist', null,
      left ? h('div.pc-left', null, h('b', null, 'Sortie : '), left) : null,
      inj.length ? h('b', null, 'Blessures : ') : null,
      h('ul', null,
        inj.map(i => h('li', null, `T${i.turn}${i.half ? ` MT${i.half > 2 ? 'P' : i.half}` : ''} — ${i.result}`,
          i.attackerId ? ` (${INJ_TYPE[i.type] ?? 'par'} ${info.playerName(i.attackerId)})` : i.type ? ` (${INJ_TYPE[i.type] ?? i.type})` : '',
          h('small', null, ` ${i.detail}`))),
        why && !inj.length && !left ? h('li', null, why) : null));
  }

  private benchSig = '';

  private renderDugouts(s: ViewState) {
    const info = this.replayer.info;
    const groups: Record<string, string[]> = {};
    const onField = { h: 0, a: 0 };
    for (const [id, p] of Object.entries(s.players)) {
      const b = boxOf(p.coord);
      const home = info.players.get(id)?.home ?? true;
      if (!b) { if (p.coord) onField[home ? 'h' : 'a']++; continue; }
      (groups[`${b.home ? 'h' : 'a'}${b.box}`] ??= []).push(id);
    }
    const OUT = [BOX.KO, BOX.BH, BOX.SI, BOX.RIP, BOX.BAN];
    const count = (side: string, boxes: number[]) => boxes.reduce((n, b) => n + (groups[side + b]?.length ?? 0), 0);
    const stats = (side: 'h' | 'a') => ({ field: onField[side], reserve: count(side, [BOX.RSV]), out: count(side, OUT) });
    const sh = stats('h'), sa = stats('a');

    // tab label: reserves-out per team, home in red, away in blue
    const sig = JSON.stringify([groups, sh, sa, OUT.flatMap(b => [...(groups['h' + b] ?? []), ...(groups['a' + b] ?? [])].map(id => [s.boxInfo[id], this.replayer.injuriesOf(id).length]))]);
    if (sig === this.benchSig) return;
    this.benchSig = sig;
    clear(this.els.benchTab, 'Bancs ',
      h('span.bench-score.home', { title: `${info.home.teamName} : réserves - sortis` }, `${sh.reserve}-${sh.out}`), ' ',
      h('span.bench-score.away', { title: `${info.away.teamName} : réserves - sortis` }, `${sa.reserve}-${sa.out}`));
    for (const home of [true, false]) {
      const st = home ? sh : sa;
      clear(home ? this.els.benchHomeHead : this.els.benchAwayHead,
        h('span', null, info.team(home).teamName),
        h('small', null, `${st.field} sur le terrain · ${st.reserve} en réserve · ${st.out} sorti${st.out > 1 ? 's' : ''}`));
      const el = home ? this.els.dugHome : this.els.dugAway;
      clear(el, Object.values(BOX).map(box => {
        const ids = (groups[`${home ? 'h' : 'a'}${box}`] ?? []).sort((a, b) => (info.players.get(a)?.playerNr ?? 0) - (info.players.get(b)?.playerNr ?? 0));
        if (!ids.length) return null;
        return h('div.box' + (OUT.includes(box as any) ? '.out' : ''), null, h('span.box-label', null, `${BOX_LABEL[box]} (${ids.length})`),
          h('div.chips', null, ids.map(id => this.benchChip(id, home))));
      }));
    }
  }

  /** How and when a player left the pitch, e.g. "bloqué par Kozov · T3 (MT1) · AV 9 · Inj 8". */
  private outReason(id: string): string {
    const info = this.replayer.info;
    const b = this.replayer.state.boxInfo[id];
    const parts: string[] = [];
    if (b?.reason) parts.push(BOX_REASON[b.reason] ?? b.reason);
    if (b?.by) parts[parts.length - 1] = `${parts[parts.length - 1] ?? ''} par ${info.playerName(b.by)}`.trim();
    if (b?.turn) parts.push(`T${b.turn}${b.half ? ` (MT${b.half > 2 ? 'P' : b.half})` : ''}`);
    const inj = this.replayer.injuriesOf(id).at(-1);
    if (inj) parts.push(inj.detail);
    else if (b?.seriousInjury) parts.push(b.seriousInjury);
    return parts.join(' · ');
  }

  /** Compact bench icon; details (skills, how he left the pitch) on click / long press. */
  private benchChip(id: string, home: boolean) {
    const p = this.replayer.info.players.get(id);
    const btn = h('button.chip-btn', { title: `#${p?.playerNr ?? ''} ${p?.playerName ?? ''}`, 'aria-label': p?.playerName ?? id },
      this.chip(id, home, true), h('small', null, String(p?.playerNr ?? '')));
    longPress(btn, () => this.showPlayer(id, true), () => this.showPlayer(id, true));
    return btn;
  }

  private chip(id: string, home: boolean, codes = false) {
    const p = this.replayer.info.players.get(id);
    const S = 34, dpr = window.devicePixelRatio || 1;
    const c = h('canvas.chip', { width: S * dpr, height: S * dpr }) as HTMLCanvasElement;
    const icon = this.replayer.info.iconFor(id);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const overlay = () => {
      if (!codes) return;
      const x = this.replayer.info.extraSkills(id);
      if (x.other) {
        ctx.fillStyle = '#ffe000'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(S / 2, S - 3.5, 2.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (!x.codes.length) return;
      ctx.font = 'bold 9px Arial, sans-serif'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      const w = ctx.measureText(x.codes.join('')).width + 3;
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0, 0, w, 11);
      let cx = 1.5;
      for (const code of x.codes) {
        ctx.fillStyle = code === code.toUpperCase() ? '#ffe36a' : '#7fe0ff';
        ctx.fillText(code, cx, 1.5); cx += ctx.measureText(code).width;
      }
    };
    const fallback = () => {
      ctx.fillStyle = home ? '#c0392b' : '#2471a3'; ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 2, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(p?.playerNr ?? ''), S / 2, S / 2 + 1);
      overlay();
    };
    if (icon) loadImage(icon.url).then(img => {
      if (!img) return fallback();
      const size = img.width / 4;
      ctx.drawImage(img, (home ? 0 : 2) * size, icon.index * size, size, size, 0, 0, S, S);
      overlay();
    }); else fallback();
    return c;
  }

  private selected: string | null = null;
  private cardFloating = false;

  private showPlayer(id: string | null, floating = false) {
    this.selected = id;
    this.renderer.selectedId = id;
    this.renderer.redraw();
    const card = this.els.card;
    if (!id) { card.hidden = true; return; }
    this.cardFloating = floating;
    card.classList.toggle('floating', floating);
    const info = this.replayer.info;
    const p = info.players.get(id);
    if (!p) { card.hidden = true; return; }
    const st = this.replayer.state.players[id];
    const state = st ? STATE_LABEL[baseState(st.state)] ?? '' : '';
    const pos = info.position(id);
    const extra = info.extraSkills(id).skills;
    const value = (sk: string) => {
      const v = p.skillValuesMap?.[sk] ?? pos?.skillValues?.[pos.skillArray?.indexOf(sk) ?? -1];
      return v && /^[+\d]/.test(v) ? ` (${v})` : '';
    };
    const skills = [...(p.skillArray ?? [])].sort((a, b) => Number(extra.has(b)) - Number(extra.has(a)));
    clear(card,
      h('button.close', { onclick: () => this.showPlayer(null), 'aria-label': 'Fermer' }, '×'),
      h('div.pc-name' + (p.home ? '.home' : '.away'), null, p.playerName),
      h('div.pc-sub', null, `#${p.playerNr} - ${info.positionName(id)}${state ? ' · ' + state : ''}`),
      h('table.stats', null,
        h('tr', null, ['MA', 'ST', 'AG', 'PA', 'AV'].map(x => h('th', null, x))),
        h('tr', null, [p.movement, p.strength, `${p.agility}+`, p.passing ? `${p.passing}+` : '-', `${p.armour}+`].map(x => h('td', null, String(x))))),
      h('div.pc-skills', null, h('b', null, 'Compétences : '),
        skills.map((sk, i) => [h(extra.has(sk) ? 'span.gained' : 'span', null, sk + value(sk)), i < skills.length - 1 ? ', ' : ''])),
      pos?.keywords?.length ? h('div.pc-kw', null, h('b', null, 'Mots-clés : '), pos.keywords.join(', ')) : null,
      this.playerHistory(id));
    card.hidden = false;
  }
}
