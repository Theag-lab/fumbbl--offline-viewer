import { baseState, FIELD_H, FIELD_W, isOnField, PS, PS_BIT, type GameInfo, type ViewState } from '../ffb/model';
import type { FieldEvent } from '../ffb/events';
import type { Coord } from '../ffb/types';
import { loadImage } from '../storage/db';

const HOME_COLOR = '#c0392b';
const AWAY_COLOR = '#2471a3';
const PITCH_GREEN = '#377e22';

export class PitchRenderer {
  private ctx: CanvasRenderingContext2D;
  private sq = 30;
  vertical = false;
  private state: ViewState | null = null;
  private drawn = new Map<string, Coord>();     // last drawn positions (for tweening)
  private from = new Map<string, Coord>();
  private anim = { start: 0, dur: 0 };
  private raf = 0;
  private sprites = new Map<string, HTMLImageElement | null>();
  selectedId: string | null = null;
  events: FieldEvent[] = [];
  /** official FFB block dice faces (christerk/ffb, MIT), indexed by die value */
  private diceImages: Record<number, HTMLImageElement | null> = {};

  constructor(readonly canvas: HTMLCanvasElement, readonly info: GameInfo) {
    this.ctx = canvas.getContext('2d')!;
    for (const id of info.players.keys()) this.ensureSprite(id);
    const face: Record<number, string> = { 1: '1', 2: '2', 3: '3_4', 4: '3_4', 5: '5', 6: '6' };
    for (const [v, f] of Object.entries(face)) {
      loadImage(`${import.meta.env.BASE_URL}ffb/block_${f}.png`).then(img => { this.diceImages[Number(v)] = img; this.redraw(); });
    }
  }

  private ensureSprite(id: string) {
    const icon = this.info.iconFor(id);
    if (!icon || this.sprites.has(icon.url)) return;
    this.sprites.set(icon.url, null);
    loadImage(icon.url).then(img => { this.sprites.set(icon.url, img); this.redraw(); });
  }

  /** Fit the canvas to the available width (and height when given). */
  resize(maxW: number, maxH: number, vertical: boolean) {
    this.vertical = vertical;
    const cols = vertical ? FIELD_H : FIELD_W;
    const rows = vertical ? FIELD_W : FIELD_H;
    this.sq = Math.max(12, Math.floor(Math.min(maxW / cols, maxH > 0 ? maxH / rows : Infinity)));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${cols * this.sq}px`;
    this.canvas.style.height = `${rows * this.sq}px`;
    this.canvas.width = Math.round(cols * this.sq * dpr);
    this.canvas.height = Math.round(rows * this.sq * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.redraw();
  }

  /** Screen position (top-left of the square) of a field coordinate. */
  private pos(x: number, y: number): [number, number] {
    return this.vertical ? [y * this.sq, (FIELD_W - 1 - x) * this.sq] : [x * this.sq, y * this.sq];
  }

  coordAt(px: number, py: number): Coord | null {
    const c = Math.floor(px / this.sq), r = Math.floor(py / this.sq);
    const coord: Coord = this.vertical ? [FIELD_W - 1 - r, c] : [c, r];
    return isOnField(coord) ? coord : null;
  }

  playerAt(px: number, py: number): string | null {
    const c = this.coordAt(px, py);
    if (!c || !this.state) return null;
    for (const [id, p] of Object.entries(this.state.players)) {
      if (p.coord && p.coord[0] === c[0] && p.coord[1] === c[1]) return id;
    }
    return null;
  }

  /** Show a new state. `animate` tweens player moves (used during playback / single steps). */
  setState(s: ViewState, animate: boolean, durationMs = 180, events: FieldEvent[] = []) {
    this.state = s;
    this.events = events;
    this.from.clear();
    if (animate) {
      for (const [id, p] of Object.entries(s.players)) {
        const prev = this.drawn.get(id);
        if (prev && p.coord && isOnField(prev) && isOnField(p.coord) && (prev[0] !== p.coord[0] || prev[1] !== p.coord[1])
          && Math.abs(prev[0] - p.coord[0]) <= 3 && Math.abs(prev[1] - p.coord[1]) <= 3) {
          this.from.set(id, prev);
        }
      }
    }
    for (const id of Object.keys(s.players)) if (!this.info.iconFor(id) || !this.sprites.has(this.info.iconFor(id)!.url)) this.ensureSprite(id);
    this.anim = { start: performance.now(), dur: this.from.size ? durationMs : 0 };
    this.redraw();
  }

  redraw() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(t => this.frame(t));
  }

  private frame(t: number) {
    const k = this.anim.dur ? Math.min(1, (t - this.anim.start) / this.anim.dur) : 1;
    this.draw(k);
    if (k < 1) this.raf = requestAnimationFrame(tt => this.frame(tt));
  }

  private draw(k: number) {
    const { ctx, sq } = this;
    const cols = this.vertical ? FIELD_H : FIELD_W;
    const rows = this.vertical ? FIELD_W : FIELD_H;
    ctx.clearRect(0, 0, cols * sq, rows * sq);
    this.drawPitch();
    const s = this.state;
    if (!s) return;

    for (const b of s.blood) this.blood(b.c, b.injury);
    for (const m of s.moveSquares) this.fillSquare(m, 'rgba(255,255,150,0.28)');
    for (const p of s.pushback) this.arrow(p.c, p.dir, p.selected);

    // players
    const ballCarrier = s.ball && Object.entries(s.players).find(([, p]) => p.coord && s.ball && p.coord[0] === s.ball[0] && p.coord[1] === s.ball[1] && isUpright(p.state))?.[0];
    this.drawn.clear();
    for (const [id, p] of Object.entries(s.players)) {
      if (!isOnField(p.coord)) continue;
      let c: Coord = p.coord;
      const f = this.from.get(id);
      if (f && k < 1) c = [f[0] + (c[0] - f[0]) * k, f[1] + (c[1] - f[1]) * k];
      this.drawn.set(id, p.coord);
      this.player(id, c, p.state, id === s.actingPlayerId, id === s.defenderId);
    }

    for (const tn of s.trackNumbers) this.trackNumber(tn.c, tn.n);
    for (const d of s.dice) this.diceDeco(d.c, d.n);

    if (s.ball && isOnField(s.ball)) this.ball(s.ball, !!ballCarrier, s.ballMoving || !s.ballInPlay);
    if (s.bomb && isOnField(s.bomb)) this.bomb(s.bomb);
    this.drawEvents();
  }

  private drawEvents() {
    const rollCount = new Map<string, number>();
    for (const e of this.events) {
      if (e.kind === 'block') this.blockDice(e.coord, e.dice, e.chosen);
      else if (e.kind === 'roll') {
        const k = e.coord.join(',');
        const n = rollCount.get(k) ?? 0;
        rollCount.set(k, n + 1);
        this.d6(e.coord, e.roll, e.ok, n);
      } else this.injuryLabel(e.coord, e.text, e.level);
    }
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  /** Block dice above the defender, the chosen one highlighted. */
  private blockDice(c: Coord, dice: number[], chosen: number | null) {
    const { ctx, sq } = this;
    const size = Math.max(14, sq * 0.66);
    const gap = size * 0.12;
    const total = dice.length * size + (dice.length - 1) * gap;
    const [px, py] = this.pos(c[0], c[1]);
    let x = px + sq / 2 - total / 2;
    const top = this.vertical ? py <= 0 : c[1] === 0;
    const y = top ? py + sq + gap : py - size - gap;
    dice.forEach((d, i) => {
      const img = this.diceImages[d];
      ctx.globalAlpha = chosen != null && chosen !== i ? 0.4 : 1;
      if (img) ctx.drawImage(img, x, y, size, size);
      else { ctx.fillStyle = '#222'; ctx.fillRect(x, y, size, size); }
      if (chosen === i) {
        ctx.strokeStyle = '#ffd400'; ctx.lineWidth = Math.max(2, size * 0.1);
        this.roundRect(x - 1, y - 1, size + 2, size + 2, size * 0.18); ctx.stroke();
      }
      x += size + gap;
    });
    ctx.globalAlpha = 1;
  }

  /** d6 result in the lower right corner of the square, green = success, red = failure. */
  private d6(c: Coord, value: number, ok: boolean, n: number) {
    const { ctx, sq } = this;
    const size = Math.max(11, sq * 0.42);
    const [px, py] = this.pos(c[0], c[1]);
    const x = px + sq - size - n * (size + 1), y = py + sq - size;
    this.roundRect(x, y, size, size, size * 0.2);
    ctx.fillStyle = ok ? '#2e9e3e' : '#d32f2f'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.round(size * 0.72)}px Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(value), x + size / 2, y + size / 2 + 0.5);
  }

  /** Armour / injury outcome (AV, Sonné, KO, BH, SI, MORT) on the square. */
  private injuryLabel(c: Coord, text: string, level: string) {
    const { ctx, sq } = this;
    const COLORS: Record<string, [string, string]> = {
      ok: ['rgba(40,40,40,0.85)', '#ddd'], stun: ['#f1c40f', '#111'], ko: ['#e67e22', '#fff'],
      cas: ['#c62828', '#fff'], dead: ['#111', '#ff5252'],
    };
    const [bg, fg] = COLORS[level] ?? COLORS.ok;
    const fs = Math.max(9, Math.round(sq * 0.36));
    ctx.font = `bold ${fs}px Arial, sans-serif`;
    const w = ctx.measureText(text).width + fs * 0.6;
    const h = fs * 1.3;
    const [cx, cy] = this.center(c);
    const x = cx - w / 2, y = cy - h / 2;
    this.roundRect(x, y, w, h, h * 0.3);
    ctx.fillStyle = bg; ctx.fill();
    ctx.strokeStyle = level === 'dead' ? '#ff5252' : 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
  }

  private drawPitch() {
    const { ctx, sq } = this;
    const cols = this.vertical ? FIELD_H : FIELD_W;
    const rows = this.vertical ? FIELD_W : FIELD_H;
    // FFB look: flat grass, white dots on the inner grid intersections, no square borders
    ctx.fillStyle = PITCH_GREEN;
    ctx.fillRect(0, 0, cols * sq, rows * sq);

    ctx.fillStyle = '#ffffff';
    const r = Math.max(1.2, sq * 0.045);
    for (let x = 2; x <= FIELD_W - 2; x++) {
      if (x === 13) continue;
      for (let y = 1; y <= FIELD_H - 1; y++) {
        if (y === 4 || y === 11) continue;
        const [px, py] = this.edge(x, y);
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
      }
    }

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.5, sq * 0.04);
    // endzone lines and line of scrimmage: solid
    for (const x of [1, 13, FIELD_W - 1]) this.line(this.edge(x, 0), this.edge(x, FIELD_H));
    // wide zones: dashed
    ctx.setLineDash([sq * 0.28, sq * 0.2]);
    for (const y of [4, 11]) this.line(this.edge(1, y), this.edge(FIELD_W - 1, y));
    ctx.setLineDash([]);

    // column numbers (distance to the endzone), home side red, away side blue
    ctx.font = `bold ${Math.round(sq * 0.5)}px "Arial Rounded MT Bold", Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let x = 1; x <= FIELD_W - 2; x++) {
      const home = x <= 12;
      ctx.fillStyle = home ? '#7b3624' : '#08136d';
      const n = String(home ? x : FIELD_W - 1 - x);
      for (const y of [0, FIELD_H - 1]) {
        const [cx, cy] = this.center([x, y]);
        ctx.fillText(n, cx, cy + (this.vertical ? 0 : (y === 0 ? -sq * 0.18 : sq * 0.18)));
      }
    }

    // team names written along the endzones
    this.endzoneName(this.info.home.teamName, 0, '#a6352f');
    this.endzoneName(this.info.away.teamName, FIELD_W - 1, '#2a35a0');
  }

  private endzoneName(name: string, x: number, color: string) {
    const { ctx, sq } = this;
    const [cx, cy] = this.center([x, 7]);
    const length = FIELD_H * sq * 0.92;
    let size = sq * 0.8;
    ctx.save();
    ctx.translate(cx, cy);
    if (!this.vertical) ctx.rotate(x === 0 ? -Math.PI / 2 : Math.PI / 2);
    ctx.font = `bold ${Math.round(size)}px "Arial Rounded MT Bold", Arial, sans-serif`;
    const w = ctx.measureText(name).width;
    if (w > length) { size *= length / w; ctx.font = `bold ${Math.round(size)}px "Arial Rounded MT Bold", Arial, sans-serif`; }
    ctx.fillStyle = color;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, 0, 1);
    ctx.restore();
  }

  /** Screen point of a grid line intersection (x, y in field units, edges included). */
  private edge(x: number, y: number): [number, number] {
    return this.vertical ? [y * this.sq, (FIELD_W - x) * this.sq] : [x * this.sq, y * this.sq];
  }

  private line(a: [number, number], b: [number, number]) {
    const { ctx } = this; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }

  private center(c: Coord): [number, number] {
    const [px, py] = this.pos(c[0], c[1]);
    return [px + this.sq / 2, py + this.sq / 2];
  }

  private fillSquare(c: Coord, color: string) {
    const [px, py] = this.pos(c[0], c[1]);
    this.ctx.fillStyle = color;
    this.ctx.fillRect(px + 1, py + 1, this.sq - 2, this.sq - 2);
  }

  private blood(c: Coord, injury: number) {
    const [cx, cy] = this.center(c);
    const { ctx, sq } = this;
    // deterministic spray of droplets (seeded by the square) like the FFB client
    let seed = (c[0] * 73856093) ^ (c[1] * 19349663) ^ injury;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    ctx.fillStyle = injury >= 8 ? '#5a0b08' : '#c4231b';
    ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(cx + (rnd() - 0.5) * sq * 0.2, cy + (rnd() - 0.5) * sq * 0.2, sq * 0.13, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 16; i++) {
      const a = rnd() * Math.PI * 2, d = rnd() * sq * 0.55, rr = sq * (0.02 + rnd() * 0.06);
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private player(id: string, c: Coord, state: number, acting: boolean, defender: boolean) {
    const { ctx, sq } = this;
    const info = this.info.players.get(id);
    const home = info?.home ?? true;
    const [px, py] = this.pos(c[0], c[1]);
    const base = baseState(state);
    const down = base === PS.PRONE || base === PS.STUNNED;
    const icon = this.info.iconFor(id);
    const img = icon ? this.sprites.get(icon.url) : null;

    const st = this.state;
    // players of the team on the move that already acted are greyed out with a check mark (FFB)
    const acted = !!st && st.half > 0 && st.turnMode === 'regular' && home === st.homePlaying
      && !acting && !(state & PS_BIT.ACTIVE) && (base === PS.STANDING || base === PS.PRONE || base === PS.STUNNED);
    ctx.save();
    ctx.translate(px + sq / 2, py + sq / 2);
    if (acted) ctx.globalAlpha = 0.5;
    if (img) {
      const size = img.width / 4;
      const col = (home ? 0 : 2) + (acting ? 1 : 0);
      ctx.drawImage(img, col * size, (icon!.index) * size, size, size, -sq / 2, -sq / 2, sq, sq);
    } else {
      ctx.fillStyle = home ? HOME_COLOR : AWAY_COLOR;
      ctx.beginPath(); ctx.arc(0, 0, sq * 0.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${Math.round(sq * 0.4)}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(info?.playerNr ?? ''), 0, 1);
    }
    ctx.restore();

    // FFB: prone = one slash, stunned = a cross
    if (down) this.slash(px, py, base === PS.STUNNED);
    if (acted) this.check(px, py);
    this.skillCodes(id, px, py);
    // declared Blitz / Foul on the acting player (vanishes when the action is cancelled or changed)
    if (acting && st) {
      const a = st.actingAction ?? '';
      if (a === 'blitz' || a === 'blitzMove') this.actionTag(px, py, 'BLITZ', '#f39c12', '#1a1205');
      else if (a === 'foul' || a === 'foulMove') this.actionTag(px, py, 'FOUL', '#d32f2f', '#fff');
    }
    // target picked for a blitz / block (PlayerState selection bits)
    if (state & (PS_BIT.BLITZ_TARGET | PS_BIT.BLOCK_TARGET)) this.target(px, py);

    if (acting || defender || id === this.selectedId) {
      ctx.strokeStyle = acting ? '#ffd400' : defender ? '#ff3b30' : '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 1.5, py + 1.5, sq - 3, sq - 3);
    }
    if (state & (PS_BIT.CONFUSED | PS_BIT.HYPNOTIZED)) this.badge(px, py, '?', '#e67e22');
    if (state & PS_BIT.ROOTED) this.badge(px, py, 'R', '#795548');
  }

  private actionTag(px: number, py: number, text: string, bg: string, fg: string) {
    const { ctx, sq } = this;
    const fs = Math.max(7, Math.round(sq * 0.27));
    ctx.font = `bold ${fs}px Arial, sans-serif`;
    const w = ctx.measureText(text).width + fs * 0.5, h = fs + 3;
    const x = px + (sq - w) / 2, y = py + sq - h + 1;
    this.roundRect(x, y, w, h, h / 2);
    ctx.fillStyle = bg; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, px + sq / 2, y + h / 2 + 0.5);
  }

  private target(px: number, py: number) {
    const { ctx, sq } = this;
    const cx = px + sq / 2, cy = py + sq / 2, r = sq * 0.44;
    ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = Math.max(1.5, sq * 0.06);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.beginPath(); ctx.moveTo(cx + dx * r * 0.7, cy + dy * r * 0.7); ctx.lineTo(cx + dx * r * 1.15, cy + dy * r * 1.15); ctx.stroke();
    }
  }

  private slash(px: number, py: number, cross: boolean) {
    const { ctx, sq } = this;
    const m = sq * 0.14;
    const strokes: [number, number, number, number][] = [[px + sq - m, py + m, px + m, py + sq - m]];
    if (cross) strokes.push([px + m, py + m, px + sq - m, py + sq - m]);
    ctx.lineCap = 'round';
    for (const [w, color] of [[Math.max(3, sq * 0.14), 'rgba(0,0,0,0.55)'], [Math.max(1.6, sq * 0.08), '#ffffff']] as const) {
      ctx.strokeStyle = color; ctx.lineWidth = w;
      for (const [x1, y1, x2, y2] of strokes) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    }
    ctx.lineCap = 'butt';
  }

  /** Letters for some gained skills (B, D, G, T, M, W, F, bt, ss, sb, dp) and a yellow dot for the others. */
  private skillCodes(id: string, px: number, py: number) {
    const { codes, other } = this.info.extraSkills(id);
    if (!codes.length && !other) return;
    const { ctx, sq } = this;
    if (other) {
      const r = Math.max(2, sq * 0.075);
      ctx.fillStyle = '#ffe000'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(px + sq / 2, py + sq - r - 1, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (!codes.length) return;
    const fs = Math.max(7, Math.round(sq * 0.3));
    ctx.font = `bold ${fs}px Arial, sans-serif`;
    ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    const text = codes.join('');
    const w = ctx.measureText(text).width + 3;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(px, py, w, fs + 2);
    // upper-case codes in yellow, lower-case pairs in cyan so "bt"/"ss"/"dp" stay readable
    let x = px + 1.5;
    for (const c of codes) {
      ctx.fillStyle = c === c.toUpperCase() ? '#ffe36a' : '#7fe0ff';
      ctx.fillText(c, x, py + 1.5);
      x += ctx.measureText(c).width;
    }
  }

  private check(px: number, py: number) {
    const { ctx, sq } = this;
    const r = Math.max(5, sq * 0.2);
    const cx = px + sq - r * 0.9, cy = py + r * 0.9;
    ctx.fillStyle = '#7bd05a';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, r * 0.28); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy); ctx.lineTo(cx - r * 0.1, cy + r * 0.38); ctx.lineTo(cx + r * 0.5, cy - r * 0.4); ctx.stroke();
    ctx.lineCap = 'butt';
  }

  private badge(px: number, py: number, text: string, color: string) {
    const { ctx, sq } = this;
    const r = Math.max(5, sq * 0.18);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(px + sq - r, py + r, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.round(r * 1.4)}px system-ui`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, px + sq - r, py + r + 0.5);
  }

  private ball(c: Coord, carried: boolean, loose: boolean) {
    const { ctx, sq } = this;
    let [cx, cy] = this.center(c);
    const r = carried ? sq * 0.17 : sq * 0.22;
    if (carried) { cx += sq * 0.28; cy += sq * 0.25; }
    ctx.globalAlpha = loose ? 0.8 : 1;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(-0.6);
    ctx.fillStyle = '#8a4b1c';
    ctx.strokeStyle = '#2b1505';
    ctx.lineWidth = Math.max(1, r * 0.18);
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.3, r * 0.85, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, r * 0.14);
    ctx.beginPath(); ctx.moveTo(-r * 0.5, 0); ctx.lineTo(r * 0.5, 0);
    for (const dx of [-0.3, 0, 0.3]) { ctx.moveTo(r * dx, -r * 0.22); ctx.lineTo(r * dx, r * 0.22); }
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private bomb(c: Coord) {
    const { ctx, sq } = this;
    const [cx, cy] = this.center(c);
    ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(cx, cy, sq * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f39c12'; ctx.fillRect(cx + sq * 0.1, cy - sq * 0.3, 3, 6);
  }

  private trackNumber(c: Coord, n: number) {
    const { ctx, sq } = this;
    const [cx, cy] = this.center(c);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(cx, cy, sq * 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#111'; ctx.font = `bold ${Math.round(sq * 0.3)}px system-ui`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), cx, cy + 0.5);
  }

  private diceDeco(c: Coord, n: number) {
    const { ctx, sq } = this;
    const [px, py] = this.pos(c[0], c[1]);
    ctx.fillStyle = n < 0 ? 'rgba(200,0,0,0.85)' : 'rgba(255,255,255,0.9)';
    ctx.fillRect(px + 2, py + 2, sq * 0.5, sq * 0.36);
    ctx.fillStyle = n < 0 ? '#fff' : '#111'; ctx.font = `bold ${Math.round(sq * 0.28)}px system-ui`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.abs(n)}D`, px + 2 + sq * 0.25, py + 2 + sq * 0.18);
  }

  private arrow(c: Coord, dir: string, selected: boolean) {
    const { ctx, sq } = this;
    const [cx, cy] = this.center(c);
    const D: Record<string, [number, number]> = {
      North: [0, -1], NorthEast: [1, -1], Northeast: [1, -1], East: [1, 0], SouthEast: [1, 1], Southeast: [1, 1],
      South: [0, 1], SouthWest: [-1, 1], Southwest: [-1, 1], West: [-1, 0], NorthWest: [-1, -1], Northwest: [-1, -1],
    };
    let [dx, dy] = D[dir] ?? [0, 0];
    if (this.vertical) [dx, dy] = [dy, -dx];
    const ang = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(ang);
    ctx.fillStyle = selected ? 'rgba(255,212,0,0.95)' : 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.moveTo(sq * 0.35, 0); ctx.lineTo(-sq * 0.2, -sq * 0.25); ctx.lineTo(-sq * 0.2, sq * 0.25); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}

function isUpright(state: number) {
  const b = baseState(state);
  return b === PS.STANDING || b === PS.MOVING || b === PS.BLOCKED;
}
