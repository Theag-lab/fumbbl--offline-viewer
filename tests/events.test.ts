import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { applyCommand, GameInfo, initialState, isOnField } from '../src/ffb/model.ts';
import { eventsFor, type FieldEvent } from '../src/ffb/events.ts';

const load = (f: string) => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/${f}`, import.meta.url))).toString());
const vet = load('replay-1978238.json.gz');

test('gained skills are detected and coded', () => {
  const info = new GameInfo(vet.game);
  const byName = (n: string) => [...info.players.values()].find(p => p.playerName === n)!.playerId;
  const kozov = info.extraSkills(byName('Kozov the Rash'));
  assert.deepEqual(kozov.codes, ['G', 'T', 'M']);      // Guard, Tackle, Mighty Blow
  assert.equal(kozov.other, true);                      // Stand Firm
  const erik = info.extraSkills(byName('Erik Sturm'));
  assert.deepEqual(erik.codes, ['D', 'ss']);            // Dodge, Sidestep (+AG is not a skill)
  assert.equal(erik.other, true);                       // Fend, Hit And Run
});

test('field events: block dice, rolls and injuries sit on pitch squares', () => {
  const info = new GameInfo(vet.game);
  const s = initialState(vet.game, info);
  const pending = { block: null as FieldEvent | null };
  const events: FieldEvent[] = [];
  vet.gameLog.commandArray.forEach((c: any, i: number) => {
    const reports = c.reportList?.reports ?? [];
    const before = new Map<string, any>();
    for (const r of reports) for (const k of ['playerId', 'defenderId']) if (r[k]) before.set(r[k], s.players[r[k]]?.coord ?? null);
    const attacker = s.actingPlayerId, defender = s.defenderId;
    if (defender) before.set(defender, s.players[defender]?.coord ?? null);
    applyCommand(s, c, info);
    events.push(...eventsFor(reports, i + 1, {
      before: id => (id ? before.get(id) ?? s.players[id]?.coord ?? null : null),
      after: id => (id ? s.players[id]?.coord ?? null : null),
      onField: isOnField, attacker, defender: defender ?? s.defenderId,
    }, pending));
  });
  const blocks = events.filter(e => e.kind === 'block');
  const injuries = events.filter(e => e.kind === 'injury');
  const rolls = events.filter(e => e.kind === 'roll');
  assert.ok(blocks.length > 50, `blocks: ${blocks.length}`);
  assert.ok(blocks.filter(b => b.kind === 'block' && b.chosen != null).length > blocks.length * 0.8);
  assert.ok(injuries.some(e => e.kind === 'injury' && e.text === 'KO'));
  assert.ok(rolls.length > 50);
  for (const e of events) assert.ok(isOnField(e.coord));
});

test('Frenzy and Strip Ball get their letters', () => {
  const game = structuredClone(vet.game);
  const p = game.teamHome.playerArray.find((x: any) => x.playerName === 'Kozov the Rash');
  p.skillArray = [...p.skillArray, 'Frenzy', 'Strip Ball'];
  const codes = new GameInfo(game).extraSkills(p.playerId).codes;
  assert.ok(codes.includes('F') && codes.includes('sb'), codes.join(','));
});

test('declared Blitz/Foul is visible on the acting player and disappears when cancelled', () => {
  const info = new GameInfo(vet.game);
  const s = initialState(vet.game, info);
  let declared = 0, cancelled = 0, acted = false, tagged: string | null = null;
  for (const c of vet.gameLog.commandArray) {
    const before = { id: s.actingPlayerId, action: s.actingAction };
    applyCommand(s, c, info);
    const changes = c.modelChangeList?.modelChangeArray ?? [];
    if (changes.some((x: any) => /HasBlocked|HasFouled|HasMoved/.test(x.modelChangeId) && x.modelChangeValue)) acted = true;
    const isTag = (a: string | null) => a === 'blitzMove' || a === 'foulMove';
    if (isTag(s.actingAction) && !isTag(before.action) && s.actingPlayerId) { declared++; tagged = s.actingPlayerId; acted = false; }
    if (tagged && before.id === tagged && s.actingPlayerId === null) {
      if (!acted && isTag(before.action)) cancelled++;
      // the tag is derived from the acting player: nobody carries it any more
      assert.equal(s.actingAction === 'blitzMove' && s.actingPlayerId === tagged, false);
      tagged = null;
    }
  }
  assert.ok(declared > 20, `declared ${declared}`);
  assert.ok(cancelled >= 1, `cancelled ${cancelled}`);
});
