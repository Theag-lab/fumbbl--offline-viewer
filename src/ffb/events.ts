// Dice and results drawn on the pitch (block dice, d6 rolls, injuries), derived from FFB reports.
import type { Coord, Report } from './types';

export type FieldEvent =
  | { kind: 'block'; index: number; coord: Coord; dice: number[]; chosen: number | null; attackerCoord: Coord | null }
  | { kind: 'roll'; index: number; coord: Coord; roll: number; min: number; ok: boolean; label: string }
  | { kind: 'injury'; index: number; coord: Coord; text: string; level: 'ok' | 'stun' | 'ko' | 'cas' | 'dead'; detail: string };

const ROLL_LABEL: Record<string, string> = {
  dodgeRoll: 'Esq', goForItRoll: 'GFI', pickUpRoll: 'Ram', catchRoll: 'Réc', interceptionRoll: 'Int',
  jumpRoll: 'Saut', leapRoll: 'Saut', boneHeadRoll: 'BH', reallyStupidRoll: 'RS', wildAnimalRoll: 'WA',
  confusionRoll: 'Conf', foulAppearanceRoll: 'FA', dauntlessRoll: 'Int', standUpRoll: 'Lev',
  regenerationRoll: 'Rég', passRoll: 'Passe', rightStuffRoll: 'Atter', alwaysHungryRoll: 'AH',
  animosityRoll: 'Anim', bloodLustRoll: 'Sang', hypnoticGazeRoll: 'Hypno', safeThrowRoll: 'Lancer',
};

const sum = (a: any) => Array.isArray(a) ? a.reduce((x: number, y: number) => x + y, 0) : Number(a) || 0;

export interface EventContext {
  /** coordinate of a player before / after the command was applied */
  before(id: string | null | undefined): Coord | null;
  after(id: string | null | undefined): Coord | null;
  onField(c: Coord | null): c is Coord;
  attacker: string | null;
  defender: string | null;
}

/** Turn the reports of one command into field events. `pending` holds the last block event (for blockChoice). */
export function eventsFor(reports: Report[], index: number, ctx: EventContext, pending: { block: FieldEvent | null }): FieldEvent[] {
  const out: FieldEvent[] = [];
  const where = (id: string | null | undefined, preferAfter: boolean): Coord | null => {
    const a = ctx.after(id), b = ctx.before(id);
    if (preferAfter) return ctx.onField(a) ? a : ctx.onField(b) ? b : null;
    return ctx.onField(b) ? b : ctx.onField(a) ? a : null;
  };
  let defender = ctx.defender;
  for (const r of reports) {
    switch (r.reportId) {
      case 'block':
        defender = r.defenderId ?? defender;
        break;
      case 'blockRoll': {
        const c = where(r.defenderId ?? defender, false);
        if (c && Array.isArray(r.blockRoll)) {
          const e: FieldEvent = { kind: 'block', index, coord: c, dice: r.blockRoll, chosen: null, attackerCoord: where(ctx.attacker, false) };
          out.push(e);
          pending.block = e;
        }
        break;
      }
      case 'blockChoice':
        if (pending.block && pending.block.kind === 'block') {
          pending.block.chosen = typeof r.diceIndex === 'number' ? r.diceIndex : null;
          // a re-roll may have produced new dice
          if (Array.isArray(r.blockRoll)) pending.block.dice = r.blockRoll;
        }
        break;
      case 'injury': {
        const c = where(r.defenderId, false);
        if (!c) break;
        const av = sum(r.armorRoll);
        if (!r.armorBroken) {
          out.push({ kind: 'injury', index, coord: c, text: `AV ${av}`, level: 'ok', detail: 'armure tient' });
          break;
        }
        const inj = Number(r.injury) || 0;
        const map: Record<number, [string, 'stun' | 'ko' | 'cas' | 'dead']> = {
          4: ['Sonné', 'stun'], 5: ['KO', 'ko'], 6: ['BH', 'cas'], 7: ['SI', 'cas'], 8: ['MORT', 'dead'],
        };
        const [text, level] = map[inj] ?? ['Blessé', 'cas'];
        out.push({ kind: 'injury', index, coord: c, text, level, detail: `AV ${av} · Inj ${sum(r.injuryRoll)}${r.seriousInjury ? ' · ' + r.seriousInjury : ''}` });
        break;
      }
      default: {
        const label = ROLL_LABEL[r.reportId];
        if (label && typeof r.roll === 'number' && r.roll > 0 && r.playerId) {
          const c = where(r.playerId, true);
          if (c) out.push({ kind: 'roll', index, coord: c, roll: r.roll, min: r.minimumRoll ?? 0, ok: !!r.successful, label });
        }
      }
    }
  }
  return out;
}
