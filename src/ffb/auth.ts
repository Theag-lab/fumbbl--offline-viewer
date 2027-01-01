import SparkMD5 from 'spark-md5';

/**
 * Response to the FFB password challenge (com.fumbbl.ffb.PasswordChallenge):
 * R = MD5( (PWD xor 0x5c) + MD5( (PWD xor 0x36) + CHL ) ), with PWD = MD5(password), all hex encoded.
 */
export function challengeResponse(challengeHex: string, md5PasswordHex: string): string {
  if (!challengeHex) return md5PasswordHex;
  const pwd = hexToBytes(md5PasswordHex);
  const chl = hexToBytes(challengeHex);
  const opad = pwd.map(b => b ^ 0x5c);
  const ipad = pwd.map(b => b ^ 0x36);
  const inner = hexToBytes(md5Bytes(concat(ipad, chl)));
  return md5Bytes(concat(opad, inner));
}

export function md5Hex(text: string): string {
  return md5Bytes(new TextEncoder().encode(text));
}

function md5Bytes(b: Uint8Array): string {
  return SparkMD5.ArrayBuffer.hash(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function concat(a: Uint8Array, b: Uint8Array) {
  const r = new Uint8Array(a.length + b.length);
  r.set(a); r.set(b, a.length);
  return r;
}
