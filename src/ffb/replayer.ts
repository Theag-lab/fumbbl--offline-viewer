import { eventsFor, type FieldEvent } from './events';
import { applyCommand, cloneState, GameInfo, initialState, isOnField, type ViewState } from './model';
import { formatReports, uniqueReports, type LogLine } from './reports';
import type { FfbGame, ServerCommand } from './types';

const SNAPSHOT_EVERY = 100;

export interface TurnMarker { index: number; half: number; home: boolean; turn: number }
/** Big announcements shown across the pitch (kick-off result, weather). */
/** One armour / injury roll against a player, to explain how he left the pitch. */
export interface InjuryRecord { index: number; playerId: string; result: string; detail: string; type: string; attackerId: string | null; half: number; turn: number }

export interface Banner { index: number; kind: 'kickoff' | 'weather'; title: string; subtitle: string }

const diceSum = (a: any) => Array.isArray(a) ? a.reduce((x: number, y: number) => x + y, 0) : Number(a) || 0;

/**
 * Holds the command list of a game and allows random access to the state after any command,
 * using periodic snapshots so that seeking is cheap even for 4000+ commands.
 */
export class Replayer {
  readonly info: GameInfo;
  readonly commands: ServerCommand[] = [];
  readonly log: LogLine[] = [];
  readonly turns: TurnMarker[] = [];
  /** dice / results to draw on the pitch, ordered by command index */
  readonly events: FieldEvent[] = [];
  /** command indexes where a player activation starts (playerAction report) */
  readonly activations: number[] = [];
  readonly banners: Banner[] = [];
  readonly injuries: InjuryRecord[] = [];
  private pendingBlock: { block: FieldEvent | null } = { block: null };
  private snapshots: ViewState[] = [];
  private head: ViewState;          // state after all known commands
  private cursor: ViewState;        // state at current position

  constructor(readonly game: FfbGame, commands: ServerCommand[], startFromGame?: ViewState) {
    this.info = new GameInfo(game);
    this.head = startFromGame ?? initialState(game, this.info);
    this.snapshots.push(cloneState(this.head));
    this.cursor = cloneState(this.head);
    this.append(commands);
  }

  get length() { return this.commands.length; }
  get position() { return this.cursor.commandIndex; }
  get state(): ViewState { return this.cursor; }

  /** Add new commands at the end (live updates). Returns true when commands were added. */
  append(cmds: ServerCommand[]): boolean {
    let added = false;
    for (const c of cmds) {
      if (!c || !c.netCommandId || c.netCommandId === 'serverReplay') continue;
      const index = this.commands.length;
      this.commands.push(c);
      const before = { half: this.head.half, th: this.head.turnHome, ta: this.head.turnAway };
      const reports = uniqueReports(c.reportList?.reports ?? []);
      const coordsBefore = new Map<string, any>();
      for (const r of reports) for (const k of ['playerId', 'defenderId', 'actingPlayerId'])
        if (r[k]) coordsBefore.set(r[k], this.head.players[r[k]]?.coord ?? null);
      const attacker = this.head.actingPlayerId, defender = this.head.defenderId;
      if (this.head.actingPlayerId) coordsBefore.set(this.head.actingPlayerId, this.head.players[this.head.actingPlayerId]?.coord ?? null);
      if (defender) coordsBefore.set(defender, this.head.players[defender]?.coord ?? null);
      applyCommand(this.head, c, this.info);
      if (reports.length) {
        if (reports.some(r => r.reportId === 'playerAction')) this.activations.push(index + 1);
        for (const r of reports) {
          if (r.reportId === 'injury' && r.defenderId && r.armorBroken) {
            const RES: Record<number, string> = { 3: 'À terre', 4: 'Sonné', 5: 'KO', 6: 'Blessé (BH)', 7: 'Blessure grave', 8: 'Mort' };
            const inj = Number(r.injury) || 0;
            const dup = this.injuries.find(i => i.index === index + 1 && i.playerId === r.defenderId);
            // same roll reported twice in one command (e.g. before / after an apothecary): keep the latest
            const rec: InjuryRecord = {
              index: index + 1, playerId: r.defenderId, result: RES[inj] ?? `Blessure ${inj}`,
              detail: `AV ${diceSum(r.armorRoll)}${r.injuryRoll ? ` · Inj ${diceSum(r.injuryRoll)}` : ''}${r.casualtyRoll ? ` · Cas ${diceSum(r.casualtyRoll)}` : ''}${r.seriousInjury ? ` · ${r.seriousInjury}` : ''}`,
              type: r.injuryType ?? '', attackerId: r.attackerId ?? null,
              half: before.half || this.head.half, turn: this.head.homePlaying ? this.head.turnHome : this.head.turnAway,
            };
            if (dup) Object.assign(dup, rec); else this.injuries.push(rec);
          }
          if (r.reportId === 'kickoffResult' && r.kickoffResult)
            this.banners.push({ index: index + 1, kind: 'kickoff', title: r.kickoffResult, subtitle: `Coup d'envoi · ${diceSum(r.kickoffRoll)}` });
          else if (r.reportId === 'weather' && r.weather)
            this.banners.push({ index: index + 1, kind: 'weather', title: r.weather, subtitle: `Météo · ${diceSum(r.weatherRoll)}` });
        }
        const head = this.head;
        this.events.push(...eventsFor(reports, index + 1, {
          before: id => (id ? coordsBefore.get(id) ?? head.players[id]?.coord ?? null : null),
          after: id => (id ? head.players[id]?.coord ?? null : null),
          onField: isOnField,
          attacker: attacker ?? head.actingPlayerId, defender: defender ?? head.defenderId,
        }, this.pendingBlock));
      }
      if (this.head.turnHome !== before.th || this.head.turnAway !== before.ta || this.head.half !== before.half) {
        const home = this.head.turnHome !== before.th ? true : this.head.turnAway !== before.ta ? false : this.head.homePlaying;
        const turn = home ? this.head.turnHome : this.head.turnAway;
        if (turn > 0) this.turns.push({ index: index + 1, half: this.head.half, home, turn });
      }
      for (const line of formatReports(c, this.info)) this.log.push({ ...line, index: index + 1 });
      if (this.commands.length % SNAPSHOT_EVERY === 0) this.snapshots.push(cloneState(this.head));
      added = true;
    }
    return added;
  }

  /** Move to the state after `index` commands (0 = before the first command). */
  seek(index: number): ViewState {
    index = Math.max(0, Math.min(this.commands.length, Math.round(index)));
    if (index === this.cursor.commandIndex) return this.cursor;
    if (index > this.cursor.commandIndex && index - this.cursor.commandIndex <= SNAPSHOT_EVERY) {
      while (this.cursor.commandIndex < index) applyCommand(this.cursor, this.commands[this.cursor.commandIndex], this.info);
      return this.cursor;
    }
    const snap = this.snapshots[Math.floor(index / SNAPSHOT_EVERY)];
    const s = cloneState(snap);
    while (s.commandIndex < index) applyCommand(s, this.commands[s.commandIndex], this.info);
    this.cursor = s;
    return s;
  }

  step(delta: number) { return this.seek(this.position + delta); }

  /** Delay (ms at speed 1) to wait before showing the command at `index`. */
  delayFor(index: number): number {
    const c = this.commands[index];
    if (!c) return 0;
    const changes = c.modelChangeList?.modelChangeArray ?? [];
    const reports = c.reportList?.reports ?? [];
    const moves = changes.some(ch => ch.modelChangeId === 'fieldModelSetPlayerCoordinate' || ch.modelChangeId === 'fieldModelSetBallCoordinate');
    if (reports.some(r => r.reportId === 'kickoffResult' || r.reportId === 'weather')) return 2400;
    if (reports.length) return 650;
    if (moves) return 300;
    if (changes.length) return 40;
    return 0;
  }

  /** Events to show at the current position: those of the current player activation (latest few). */
  visibleEvents(max = 6): FieldEvent[] {
    const pos = this.position;
    let start = 0;
    for (let i = this.activations.length - 1; i >= 0; i--) if (this.activations[i] <= pos) { start = this.activations[i]; break; }
    start = Math.max(start, pos - 40);
    const out: FieldEvent[] = [];
    for (let i = this.events.length - 1; i >= 0 && out.length < max; i--) {
      const e = this.events[i];
      if (e.index > pos) continue;
      if (e.index < start) break;
      out.push(e);
    }
    return out.reverse();
  }

  /** Injury rolls against a player up to the current position, newest last. */
  injuriesOf(playerId: string): InjuryRecord[] {
    return this.injuries.filter(i => i.playerId === playerId && i.index <= this.position);
  }

  nextTurnIndex(): number | null {
    const t = this.turns.find(t => t.index > this.position);
    return t ? t.index : null;
  }

  prevTurnIndex(): number {
    const prev = this.turns.filter(t => t.index < this.position);
    return prev.length ? prev[prev.length - 1].index : 0;
  }

  currentTurn(): TurnMarker | null {
    const prev = this.turns.filter(t => t.index <= this.position);
    return prev.length ? prev[prev.length - 1] : null;
  }
}
