// Minimal typings for the FFB (FUMBBL Fantasy Football) JSON protocol.
// Field names mirror ffb-common (com.fumbbl.ffb.json.IJsonOption).

export type Coord = [number, number];

export interface ModelChange {
  modelChangeId: string;
  modelChangeKey: string | null;
  modelChangeValue: any;
}

export interface Report {
  reportId: string;
  [k: string]: any;
}

export interface ServerCommand {
  netCommandId: string;
  commandNr: number;
  modelChangeList?: { modelChangeArray: ModelChange[] };
  reportList?: { reports: Report[] };
  sound?: string | null;
  gameTime?: number;
  turnTime?: number;
  [k: string]: any;
}

export interface FfbPlayer {
  playerId: string;
  playerNr: number;
  playerName: string;
  playerType: string;
  playerKind?: string;
  positionId: string;
  movement: number;
  strength: number;
  agility: number;
  passing: number;
  armour: number;
  skillArray: string[];
  skillValuesMap?: Record<string, string | null>;
  urlIconSet?: string | null;
  urlPortrait?: string | null;
  positionIconIndex?: number;
  recoveringInjury?: string | null;
  lastingInjuries?: any[];
}

export interface FfbPosition {
  positionId: string;
  positionName: string;
  shorthand?: string;
  urlIconSet?: string | null;
  urlPortrait?: string | null;
  skillArray?: string[];
  skillValues?: (string | null)[];
  keywords?: string[];
}

export interface FfbTeam {
  teamId: string;
  teamName: string;
  coach: string;
  race: string;
  reRolls: number;
  apothecaries?: number;
  teamValue?: number;
  baseIconPath?: string;
  logoUrl?: string | null;
  playerArray: FfbPlayer[];
  roster?: { baseIconPath?: string; logoUrl?: string; positionArray: FfbPosition[] };
}

export interface PlayerData {
  playerId: string;
  playerCoordinate: Coord | null;
  playerState: number;
}

export interface FieldModel {
  weather: string;
  ballCoordinate: Coord | null;
  ballInPlay: boolean;
  ballMoving: boolean;
  bombCoordinate: Coord | null;
  bloodspotArray: { injury: number; coordinate: Coord }[];
  pushbackSquareArray: { coordinate: Coord; direction: string; selected: boolean; locked: boolean }[];
  moveSquareArray: { coordinate: Coord }[];
  trackNumberArray: { number: number; coordinate: Coord }[];
  diceDecorationArray: { coordinate: Coord; nrOfDice: number }[];
  playerDataArray: PlayerData[];
  [k: string]: any;
}

export interface TurnData {
  turnNr: number;
  reRolls: number;
  blitzUsed?: boolean;
  foulUsed?: boolean;
  passUsed?: boolean;
  handOverUsed?: boolean;
  apothecaries?: number;
  [k: string]: any;
}

export interface FfbGame {
  gameId: number;
  started?: string | null;
  finished?: string | null;
  half: number;
  homePlaying: boolean;
  turnMode: string;
  defenderId?: string | null;
  teamHome: FfbTeam;
  teamAway: FfbTeam;
  turnDataHome: TurnData;
  turnDataAway: TurnData;
  fieldModel: FieldModel;
  actingPlayer: { playerId: string | null; playerAction: string | null; [k: string]: any };
  gameResult: {
    teamResultHome: { score: number; [k: string]: any };
    teamResultAway: { score: number; [k: string]: any };
  };
  [k: string]: any;
}

/** A replay as stored on disk: same shape as FUMBBL's /api/replay/get/{id}/gz. */
export interface ReplayFile {
  game: FfbGame;
  gameLog: { commandArray: ServerCommand[] };
  [k: string]: any;
}
