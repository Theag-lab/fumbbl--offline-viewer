// Replays a real FUMBBL game from the start and checks that we end up in the final state stored by the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { applyCommand, GameInfo, initialState, isOnField, stateFromGame } from '../src/ffb/model.ts';

const file = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/replay-1978866.json.gz', import.meta.url))).toString());

test('replaying all commands reproduces the final game state', () => {
  const info = new GameInfo(file.game);
  const s = initialState(file.game, info);
  for (const c of file.gameLog.commandArray) applyCommand(s, c, info);
  const final = stateFromGame(file.game);

  assert.equal(s.commandIndex, file.gameLog.commandArray.length);
  assert.equal(s.scoreHome, final.scoreHome);
  assert.equal(s.scoreAway, final.scoreAway);
  assert.equal(s.half, final.half);
  assert.equal(s.turnHome, final.turnHome);
  assert.equal(s.turnAway, final.turnAway);
  assert.equal(s.finished, true);
  assert.deepEqual(s.ball, final.ball);

  let compared = 0;
  for (const [id, p] of Object.entries(final.players)) {
    const mine = s.players[id];
    assert.ok(mine, `player ${id} exists`);
    assert.equal(mine.state & 0xff, p.state & 0xff, `state of ${info.playerName(id)}`);
    if (isOnField(p.coord)) assert.deepEqual(mine.coord, p.coord, `coordinate of ${info.playerName(id)}`);
    else assert.equal(mine.coord?.[0], p.coord?.[0], `box of ${info.playerName(id)}`);
    compared++;
  }
  assert.ok(compared > 20);
  // why / when / by whom players were sent to a box
  for (const [id, b] of Object.entries(final.boxInfo)) {
    if (!b.reason) continue;
    assert.equal(s.boxInfo[id]?.reason, b.reason, `box reason of ${info.playerName(id)}`);
    assert.equal(s.boxInfo[id]?.turn, b.turn);
    assert.equal(s.boxInfo[id]?.by ?? null, b.by ?? null);
  }
  assert.ok(Object.values(final.boxInfo).some(b => b.reason));
  assert.equal(s.moveSquares.length, final.moveSquares.length);
  assert.equal(s.pushback.length, final.pushback.length);
  assert.equal(s.trackNumbers.length, final.trackNumbers.length);
  assert.equal(s.dice.length, final.dice.length);
});

test('initial state has every rostered player in reserve or missing', () => {
  const info = new GameInfo(file.game);
  const s = initialState(file.game, info);
  for (const p of Object.values(s.players)) {
    assert.ok(p.coord && !isOnField(p.coord));
    assert.ok(p.state === 9 || p.state === 10);
  }
  assert.equal(s.scoreHome + s.scoreAway, 0);
});
