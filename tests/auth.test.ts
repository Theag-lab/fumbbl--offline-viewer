import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { challengeResponse, md5Hex } from '../src/ffb/auth.ts';

const md5 = (b: Buffer) => createHash('md5').update(b).digest();

test('md5Hex matches node crypto', () => {
  assert.equal(md5Hex('secret'), createHash('md5').update('secret').digest('hex'));
});

test('challenge response follows com.fumbbl.ffb.PasswordChallenge', () => {
  const pwd = md5(Buffer.from('my password'));
  const challenge = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const opad = Buffer.from(pwd.map(b => b ^ 0x5c));
  const ipad = Buffer.from(pwd.map(b => b ^ 0x36));
  const expected = md5(Buffer.concat([opad, md5(Buffer.concat([ipad, Buffer.from(challenge, 'hex')]))])).toString('hex');
  assert.equal(challengeResponse(challenge, pwd.toString('hex')), expected);
});

test('empty challenge sends the md5 password', () => {
  assert.equal(challengeResponse('', 'abcd'), 'abcd');
});
