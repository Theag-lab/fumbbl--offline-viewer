// Game model used by the viewer. It is a compact, JSON-cloneable view of the FFB game,
// rebuilt by applying FFB model changes (same approach as ClientReplayer in christerk/ffb).

import type { Coord, FfbGame, FfbPlayer, FfbTeam, ServerCommand } from './types';

// PlayerState base values (com.fumbbl.ffb.PlayerState)
export const PS = {
  UNKNOWN: 0, STANDING: 1, MOVING: 2, PRONE: 3, STUNNED: 4, KNOCKED_OUT: 5, BADLY_HURT: 6,
  SERIOUS_INJURY: 7, RIP: 8, RESERVE: 9, MISSING: 10, FALLING: 11, BLOCKED: 12, BANNED: 13,
  EXHAUSTED: 14, BEING_DRAGGED: 15, PICKED_UP: 16, HIT_ON_GROUND: 17, SETUP_PREVENTED: 20, IN_THE_AIR: 21,
} as const;
export const PS_BIT = { ACTIVE: 0x100, CONFUSED: 0x200, ROOTED: 0x400, HYPNOTIZED: 0x800, BLITZ_TARGET: 0x4000, BLOCK_TARGET: 0x8000 } as const;
export const baseState = (s: number) => s & 0xff;

// Box columns (com.fumbbl.ffb.FieldCoordinate)
export const FIELD_W = 26;
export const FIELD_H = 15;
export const BOX = { RSV: 0, KO: 1, BH: 2, SI: 3, RIP: 4, BAN: 5, MNG: 6 } as const;
const HOME_BOX_X = (box: number) => -1 - box;   // -1 .. -7
const AWAY_BOX_X = (box: number) => 30 + box;   // 30 .. 36

export function isOnField(c: Coord | null | undefined): c is Coord {
  return !!c && c[0] >= 0 && c[0] < FIELD_W && c[1] >= 0 && c[1] < FIELD_H;
}

/** Which dugout box a coordinate refers to, or null when on the pitch. */
export function boxOf(c: Coord | null | undefined): { home: boolean; box: number } | null {
  if (!c) return null;
  if (c[0] <= -1 && c[0] >= -7) return { home: true, box: -1 - c[0] };
  if (c[0] >= 30 && c[0] <= 36) return { home: false, box: c[0] - 30 };
  return null;
}

export interface PlayerView { coord: Coord | null; state: number }

export interface ViewState {
  commandIndex: number;          // number of commands applied
  half: number;
  turnMode: string;
  homePlaying: boolean;
  turnHome: number;
  turnAway: number;
  rerollsHome: number;
  rerollsAway: number;
  scoreHome: number;
  scoreAway: number;
  weather: string;
  ball: Coord | null;
  ballInPlay: boolean;
  ballMoving: boolean;
  bomb: Coord | null;
  players: Record<string, PlayerView>;
  moveSquares: Coord[];
  trackNumbers: { n: number; c: Coord }[];
  pushback: { c: Coord; dir: string; selected: boolean }[];
  dice: { c: Coord; n: number }[];
  blood: { c: Coord; injury: number }[];
  actingPlayerId: string | null;
  actingAction: string | null;
  defenderId: string | null;
  finished: boolean;
  /** why / when / by whom a player was sent to a box (KO, injury, ban…) */
  boxInfo: Record<string, BoxInfo>;
}

export interface BoxInfo { reason?: string | null; turn?: number | null; half?: number | null; by?: string | null; seriousInjury?: string | null }

/** Static information (teams, player definitions) that does not change during the replay. */
export class GameInfo {
  readonly home: FfbTeam;
  readonly away: FfbTeam;
  readonly players = new Map<string, FfbPlayer & { home: boolean }>();
  readonly gameId: number;

  constructor(game: FfbGame) {
    this.gameId = game.gameId;
    this.home = game.teamHome;
    this.away = game.teamAway;
    for (const p of game.teamHome.playerArray) this.players.set(p.playerId, { ...p, home: true });
    for (const p of game.teamAway.playerArray) this.players.set(p.playerId, { ...p, home: false });
  }

  addPlayer(teamId: string, p: FfbPlayer) {
    this.players.set(p.playerId, { ...p, home: teamId === this.home.teamId });
  }

  team(home: boolean) { return home ? this.home : this.away; }

  playerName(id: string | null | undefined): string {
    if (!id) return '?';
    const p = this.players.get(id);
    return p ? p.playerName : id;
  }

  /** Absolute URL of the player's icon sprite sheet and the row index inside it. */
  iconFor(id: string): { url: string; index: number } | null {
    const p = this.players.get(id);
    if (!p) return null;
    const team = this.team(p.home);
    let path = p.urlIconSet || null;
    if (!path) {
      const pos = team.roster?.positionArray?.find(x => x.positionId === p.positionId);
      path = pos?.urlIconSet || null;
    }
    if (!path) return null;
    return { url: absUrl(team.baseIconPath || team.roster?.baseIconPath, path), index: p.positionIconIndex ?? 0 };
  }

  logoFor(home: boolean): string | null {
    const t = this.team(home);
    const logo = t.logoUrl || t.roster?.logoUrl;
    return logo ? absUrl(t.baseIconPath || t.roster?.baseIconPath, logo) : null;
  }

  position(id: string) {
    const p = this.players.get(id);
    return p ? this.team(p.home).roster?.positionArray?.find(x => x.positionId === p.positionId) : undefined;
  }

  private extras = new Map<string, { codes: string[]; other: boolean; skills: Set<string> }>();

  /** Skills gained by the player (not part of the position), with the short codes shown on the pitch. */
  extraSkills(id: string): { codes: string[]; other: boolean; skills: Set<string> } {
    let r = this.extras.get(id);
    if (!r) {
      const p = this.players.get(id);
      const pos = this.position(id);
      const skills = new Set<string>();
      if (p && pos) {
        const base = new Set((pos.skillArray ?? []).map(norm));
        for (const sk of p.skillArray ?? []) if (!sk.startsWith('+') && !base.has(norm(sk))) skills.add(sk);
      }
      const codes: string[] = [];
      let other = false;
      for (const sk of skills) {
        const code = SKILL_CODES[norm(sk)];
        if (code) codes.push(code); else other = true;
      }
      codes.sort((a, b) => CODE_ORDER.indexOf(a) - CODE_ORDER.indexOf(b));
      r = { codes, other, skills };
      this.extras.set(id, r);
    }
    return r;
  }

  positionName(id: string): string {
    const p = this.players.get(id);
    if (!p) return '';
    const pos = this.team(p.home).roster?.positionArray?.find(x => x.positionId === p.positionId);
    return pos?.positionName ?? p.playerType ?? '';
  }

  allIconUrls(): string[] {
    const s = new Set<string>();
    for (const id of this.players.keys()) { const i = this.iconFor(id); if (i) s.add(i.url); }
    for (const h of [true, false]) { const l = this.logoFor(h); if (l) s.add(l); }
    return [...s];
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
/** Letters shown on the pitch for some gained skills. */
export const SKILL_CODES: Record<string, string> = {
  block: 'B', dodge: 'D', guard: 'G', tackle: 'T', breaktackle: 'bt', sidestep: 'ss',
  wrestle: 'W', dirtyplayer: 'dp', mightyblow: 'M', frenzy: 'F', stripball: 'sb',
};
const CODE_ORDER = ['B', 'D', 'G', 'T', 'M', 'W', 'F', 'bt', 'ss', 'sb', 'dp'];

export function absUrl(base: string | undefined | null, path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const b = (base || 'https://cdn.fumbbl.com/').replace(/\/?$/, '/');
  return b + path.replace(/^\//, '');
}

/** Build the state at the very start of the game from the final game (ClientReplayer.createGame). */
export function initialState(game: FfbGame, info: GameInfo): ViewState {
  const players: Record<string, PlayerView> = {};
  const add = (team: FfbTeam, home: boolean) => {
    const counters: Record<number, number> = {};
    for (const p of team.playerArray) {
      // mercs and raised players are added later by commands
      if (!p.playerType || p.playerType === 'Mercenary' || p.playerType === 'RaisedFromDead') {
        info.players.delete(p.playerId);
        continue;
      }
      const missing = !!p.recoveringInjury;
      const box = missing ? BOX.MNG : BOX.RSV;
      const y = counters[box] = (counters[box] ?? -1) + 1;
      players[p.playerId] = {
        coord: [home ? HOME_BOX_X(box) : AWAY_BOX_X(box), y],
        state: missing ? PS.MISSING : PS.RESERVE,
      };
    }
  };
  add(game.teamHome, true);
  add(game.teamAway, false);
  return {
    commandIndex: 0, half: 0, turnMode: 'startGame', homePlaying: true,
    turnHome: 0, turnAway: 0,
    rerollsHome: game.teamHome.reRolls ?? 0, rerollsAway: game.teamAway.reRolls ?? 0,
    scoreHome: 0, scoreAway: 0, weather: 'Nice Weather',
    ball: null, ballInPlay: false, ballMoving: false, bomb: null,
    players, moveSquares: [], trackNumbers: [], pushback: [], dice: [], blood: [],
    actingPlayerId: null, actingAction: null, defenderId: null, finished: false, boxInfo: {},
  };
}

/** State taken as-is from a game snapshot (used when spectating live). */
export function stateFromGame(game: FfbGame): ViewState {
  const fm = game.fieldModel;
  const players: Record<string, PlayerView> = {};
  for (const pd of fm.playerDataArray) players[pd.playerId] = { coord: pd.playerCoordinate, state: pd.playerState };
  return {
    commandIndex: 0, half: game.half, turnMode: game.turnMode, homePlaying: game.homePlaying,
    turnHome: game.turnDataHome.turnNr, turnAway: game.turnDataAway.turnNr,
    rerollsHome: game.turnDataHome.reRolls, rerollsAway: game.turnDataAway.reRolls,
    scoreHome: game.gameResult.teamResultHome.score, scoreAway: game.gameResult.teamResultAway.score,
    weather: fm.weather, ball: fm.ballCoordinate, ballInPlay: fm.ballInPlay, ballMoving: fm.ballMoving,
    bomb: fm.bombCoordinate, players,
    moveSquares: fm.moveSquareArray.map(m => m.coordinate),
    trackNumbers: fm.trackNumberArray.map(t => ({ n: t.number, c: t.coordinate })),
    pushback: fm.pushbackSquareArray.map(p => ({ c: p.coordinate, dir: p.direction, selected: p.selected })),
    dice: fm.diceDecorationArray.map(d => ({ c: d.coordinate, n: d.nrOfDice })),
    blood: fm.bloodspotArray.map(b => ({ c: b.coordinate, injury: b.injury })),
    actingPlayerId: game.actingPlayer?.playerId ?? null, actingAction: game.actingPlayer?.playerAction ?? null,
    defenderId: game.defenderId ?? null, finished: !!game.finished,
    boxInfo: boxInfoFromGame(game),
  };
}

function boxInfoFromGame(game: FfbGame): Record<string, BoxInfo> {
  const out: Record<string, BoxInfo> = {};
  for (const tr of [game.gameResult?.teamResultHome, game.gameResult?.teamResultAway]) {
    for (const pr of (tr?.playerResults ?? []) as any[]) {
      if (pr.sendToBoxReason || pr.seriousInjury) out[pr.playerId] = {
        reason: pr.sendToBoxReason, turn: pr.sendToBoxTurn, half: pr.sendToBoxHalf, by: pr.sendToBoxByPlayerId, seriousInjury: pr.seriousInjury,
      };
    }
  }
  return out;
}

const same = (a: Coord | null | undefined, b: Coord | null | undefined) =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1];

function removeFirst<T>(arr: T[], pred: (x: T) => boolean) {
  const i = arr.findIndex(pred);
  if (i >= 0) arr.splice(i, 1);
}

/** Apply one server command to the state (mutates). */
export function applyCommand(s: ViewState, cmd: ServerCommand, info: GameInfo): void {
  switch (cmd.netCommandId) {
    case 'serverModelSync':
      for (const ch of cmd.modelChangeList?.modelChangeArray ?? []) applyChange(s, ch.modelChangeId, ch.modelChangeKey, ch.modelChangeValue);
      break;
    case 'serverAddPlayer': {
      const p = cmd.player as FfbPlayer;
      if (p) {
        info.addPlayer(cmd.teamId, p);
        const home = cmd.teamId === info.home.teamId;
        s.players[p.playerId] = { coord: [home ? HOME_BOX_X(BOX.RSV) : AWAY_BOX_X(BOX.RSV), 99], state: cmd.playerState ?? PS.RESERVE };
      }
      break;
    }
    case 'serverRemovePlayer':
    case 'serverZapPlayer':
      delete s.players[cmd.playerId];
      break;
  }
  s.commandIndex++;
}

function applyChange(s: ViewState, id: string, key: string | null, v: any) {
  const home = key === 'home';
  switch (id) {
    case 'fieldModelSetPlayerCoordinate':
      if (key) (s.players[key] ??= { coord: null, state: PS.STANDING }).coord = v; break;
    case 'fieldModelSetPlayerState':
      if (key) (s.players[key] ??= { coord: null, state: PS.STANDING }).state = v; break;
    case 'fieldModelRemovePlayer':
      // only takes the player off its square; state is kept and a new coordinate usually follows
      if (key && s.players[key]) s.players[key].coord = null; break;
    case 'fieldModelSetBallCoordinate': s.ball = v; break;
    case 'fieldModelSetBallInPlay': s.ballInPlay = !!v; break;
    case 'fieldModelSetBallMoving': s.ballMoving = !!v; break;
    case 'fieldModelSetBombCoordinate': s.bomb = v; break;
    case 'fieldModelSetWeather': s.weather = v; break;
    // FieldModel keeps these in HashSets whose elements are equal when their coordinate is equal:
    // adding to an occupied square is a no-op, removing goes by square.
    case 'fieldModelAddMoveSquare': if (!s.moveSquares.some(c => same(c, v.coordinate))) s.moveSquares.push(v.coordinate); break;
    case 'fieldModelRemoveMoveSquare': removeFirst(s.moveSquares, c => same(c, v.coordinate)); break;
    case 'fieldModelAddTrackNumber': if (!s.trackNumbers.some(t => same(t.c, v.coordinate))) s.trackNumbers.push({ n: v.number, c: v.coordinate }); break;
    case 'fieldModelRemoveTrackNumber': removeFirst(s.trackNumbers, t => same(t.c, v.coordinate)); break;
    case 'fieldModelAddPushbackSquare': if (!s.pushback.some(p => same(p.c, v.coordinate))) s.pushback.push({ c: v.coordinate, dir: v.direction, selected: v.selected }); break;
    case 'fieldModelRemovePushbackSquare': removeFirst(s.pushback, p => same(p.c, v.coordinate)); break;
    case 'fieldModelAddDiceDecoration': if (!s.dice.some(d => same(d.c, v.coordinate))) s.dice.push({ c: v.coordinate, n: v.nrOfDice }); break;
    case 'fieldModelRemoveDiceDecoration': removeFirst(s.dice, d => same(d.c, v.coordinate)); break;
    case 'fieldModelAddBloodSpot': s.blood.push({ c: v.coordinate, injury: v.injury }); break;
    case 'teamResultSetScore': if (home) s.scoreHome = v; else s.scoreAway = v; break;
    case 'turnDataSetTurnNr': if (home) s.turnHome = v; else s.turnAway = v; break;
    case 'turnDataSetReRolls': if (home) s.rerollsHome = v; else s.rerollsAway = v; break;
    case 'gameSetHalf': s.half = v; break;
    case 'gameSetHomePlaying': s.homePlaying = !!v; break;
    case 'gameSetTurnMode': s.turnMode = v; break;
    case 'gameSetDefenderId': s.defenderId = key; break;
    case 'gameSetFinished': s.finished = v != null; break;
    case 'actingPlayerSetPlayerId': s.actingPlayerId = v; break;
    case 'actingPlayerSetPlayerAction': s.actingAction = v; break;
    case 'playerResultSetSendToBoxReason': if (key) (s.boxInfo[key] ??= {}).reason = v; break;
    case 'playerResultSetSendToBoxTurn': if (key) (s.boxInfo[key] ??= {}).turn = v; break;
    case 'playerResultSetSendToBoxHalf': if (key) (s.boxInfo[key] ??= {}).half = v; break;
    case 'playerResultSetSendToBoxByPlayerId': if (key) (s.boxInfo[key] ??= {}).by = v; break;
    case 'playerResultSetSeriousInjury': if (key) (s.boxInfo[key] ??= {}).seriousInjury = v; break;
  }
}

export function cloneState(s: ViewState): ViewState {
  return structuredClone(s);
}
