import { constants, createPrivateKey, createPublicKey, privateDecrypt, verify } from 'node:crypto';
import { ec2bKeyMask, ec2bRounds, gateDecryptKey, gateVerifyKey } from './gacha-session-constants.ts';

export type PlanetSessionErrorCode = 'invalid-profile' | 'busy' | 'auth' | 'risk' | 'protocol' | 'unsupported-build' | 'identity' | 'network' | 'timeout' | 'proxy';
export class PlanetSessionError extends Error {
  constructor(readonly code: PlanetSessionErrorCode, options?: ErrorOptions) { super(code,options); this.name = 'PlanetSessionError'; }
}
export const fail = (code: PlanetSessionErrorCode, cause?:unknown): never => { throw new PlanetSessionError(code, cause===undefined?undefined:{cause}); };
export const object = (v: unknown): Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};
export function b64(v: unknown, maximum = 16384): Buffer {
  if (typeof v !== 'string' || !v.length || v.length > maximum || !/^[A-Za-z0-9+/]+={0,2}$/u.test(v)) return fail('protocol');
  const b = Buffer.from(v, 'base64');
  if (b.toString('base64') !== v) return fail('protocol');
  return b;
}
export function readVarint(b: Uint8Array, offset: number): [number, number] {
  let n = 0n;
  for (let shift = 0n; shift <= 63n && offset < b.length; shift += 7n) {
    const x = b[offset++]!; n |= BigInt(x & 127) << shift;
    if (!(x & 128)) { if (n > BigInt(Number.MAX_SAFE_INTEGER)) return fail('protocol'); return [Number(n), offset]; }
  }
  return fail('protocol');
}
export type WireValue = number | Buffer;
export function protobuf(b: Buffer): Map<number, WireValue[]> {
  const out = new Map<number, WireValue[]>(); let p = 0;
  while (p < b.length) {
    let tag: number; [tag, p] = readVarint(b, p); const field = tag >>> 3, wire = tag & 7;
    if (!field) return fail('protocol'); let value: WireValue;
    if (wire === 0) [value, p] = readVarint(b, p);
    else {
      let n: number;
      if (wire === 2) [n, p] = readVarint(b, p);
      else if (wire === 1 || wire === 5) n = wire === 1 ? 8 : 4;
      else return fail('protocol');
      if (p + n > b.length) return fail('protocol'); value = b.subarray(p, p + n); p += n;
    }
    const values = out.get(field) ?? []; values.push(value); out.set(field, values);
  }
  return out;
}
export function field(m: Map<number, WireValue[]>, n: number): WireValue | undefined {
  const values = m.get(n); if (values && values.length !== 1) return fail('protocol'); return values?.[0];
}
export function bytes(m: Map<number, WireValue[]>, n: number): Buffer { const value = field(m, n); if (!Buffer.isBuffer(value)) return fail('protocol'); return value; }
export function number(m: Map<number, WireValue[]>, n: number): number { const value = field(m, n); if (value === undefined) return 0; if (typeof value !== 'number') return fail('protocol'); return value; }
export function encodeFields(values: readonly (readonly [number, number | string | Buffer])[]): Buffer {
  const parts: Buffer[] = []; const seen = new Set<number>();
  function varint(v: number) {
    if (!Number.isSafeInteger(v) || v < 0) return fail('protocol'); let x = BigInt(v); const out: number[] = [];
    while (x >= 128n) { out.push(Number(x & 127n) | 128); x >>= 7n; } out.push(Number(x)); return Buffer.from(out);
  }
  for (const [f, v] of values) {
    if (!Number.isInteger(f) || f < 1 || f >= 0x20000000 || seen.has(f)) return fail('protocol'); seen.add(f);
    if (typeof v === 'number') { if (v) parts.push(varint(f * 8), varint(v)); }
    else { const b = Buffer.isBuffer(v) ? v : Buffer.from(v); if (b.length) parts.push(varint(f * 8 + 2), varint(b.length), b); }
  }
  return Buffer.concat(parts);
}
export function xorFrame(b: Buffer, key: Buffer): Buffer {
  if (key.length !== 4096) return fail('protocol'); const out = Buffer.allocUnsafe(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b[i]! ^ key[i % 4096]!; return out;
}
export function encodeFrame(command: number, head: Buffer, body: Buffer, key: Buffer): Buffer {
  if (![101, 103, 11410].includes(command) || head.length > 65535 || body.length > 1024 * 1024) return fail('protocol');
  const prefix = Buffer.alloc(10); prefix.writeUInt16BE(0x4567); prefix.writeUInt16BE(command, 2); prefix.writeUInt16BE(head.length, 4); prefix.writeUInt32BE(body.length, 6);
  return xorFrame(Buffer.concat([prefix, head, body, Buffer.from([0x89, 0xab])]), key);
}
export function decodeFrame(cipher: Buffer, key: Buffer): { command: number; head: Buffer; body: Buffer } {
  if (cipher.length < 12 || cipher.length > 16 * 1024 * 1024) return fail('protocol'); const b = xorFrame(cipher, key);
  if (b.readUInt16BE() !== 0x4567 || b.readUInt16BE(b.length - 2) !== 0x89ab) return fail('protocol');
  const h = b.readUInt16BE(4), n = b.readUInt32BE(6); if (b.length !== 12 + h + n) return fail('protocol');
  return { command: b.readUInt16BE(2), head: b.subarray(10, 10 + h), body: b.subarray(10 + h, b.length - 2) };
}
export function decodeSignedGate(encrypted: Buffer, signature: Buffer): string {
  const key = createPrivateKey({ key: gateDecryptKey, format: 'jwk' });
  if (encrypted.length !== 256 || signature.length !== 256) return fail('protocol');
  let raw: Buffer;
  try { raw = privateDecrypt({ key, padding: constants.RSA_NO_PADDING }, encrypted); } catch { return fail('protocol'); }
  const zero = raw.indexOf(0, 2);
  if (raw[0] !== 0 || raw[1] !== 2 || zero < 10) return fail('protocol'); const plain = raw.subarray(zero + 1);
  if (!verify('RSA-SHA256', plain, { key: createPublicKey({ key: gateVerifyKey, format: 'jwk' }), padding: constants.RSA_PKCS1_PADDING }, signature)) return fail('protocol');
  return plain.toString('ascii');
}

// GF(2^8), inverse Rijndael rounds, and MT19937-64 are implemented from their mathematical definitions.
const gf = (a: number, b: number): number => { let x = a, y = b, out = 0; while (y) { if (y & 1) out ^= x; x = ((x << 1) ^ (x & 128 ? 0x11b : 0)) & 255; y >>>= 1; } return out; };
const inverseSbox = (() => {
  const out = new Uint8Array(256);
  for (let x = 0; x < 256; x++) {
    let z = x ? 1 : 0; for (let n = 0; n < 254; n++) z = gf(z, x);
    let s = z ^ 0x63; for (let n = 1; n <= 4; n++) s ^= ((z << n) | (z >>> (8 - n))) & 255; out[s] = x;
  }
  return out;
})();
function scramble(key: Buffer): Buffer {
  let state = Buffer.from(key);
  const add = (round: number) => { for (let i = 0; i < 16; i++) state[i] = state[i]! ^ ec2bRounds[round * 16 + i]!; };
  add(0);
  for (let round = 1; round <= 10; round++) {
    const shifted = Buffer.alloc(16);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) shifted[col * 4 + row] = inverseSbox[state[((col - row + 4) % 4) * 4 + row]!]!;
    state = shifted;
    if (round < 10) for (let col = 0; col < 4; col++) {
      const values = Array.from(state.subarray(col * 4, col * 4 + 4)); const coeff = [14, 11, 13, 9];
      for (let row = 0; row < 4; row++) state[col * 4 + row] = values.reduce((sum, value, k) => sum ^ gf(value, coeff[(k - row + 4) % 4]!), 0);
    }
    add(round);
  }
  for (let i = 0; i < 16; i++) state[i] = state[i]! ^ ec2bKeyMask[i]!;
  return state;
}
export function ec2bPad(seed: Buffer): Buffer {
  if (seed.length !== 2076 || seed.subarray(0, 4).toString() !== 'Ec2b' || seed.readUInt32LE(4) !== 16 || seed.readUInt32LE(24) !== 2048) return fail('unsupported-build');
  const key = scramble(seed.subarray(8, 24)); const mask = (1n << 64n) - 1n;
  let mix = mask; for (let i = 28; i < seed.length; i += 8) mix ^= seed.readBigUInt64LE(i);
  const mt = new Array<bigint>(312); mt[0] = key.readBigUInt64LE(0) ^ key.readBigUInt64LE(8) ^ 0xceac3b5a867837acn ^ mix;
  for (let i = 1; i < 312; i++) mt[i] = (6364136223846793005n * (mt[i - 1]! ^ (mt[i - 1]! >> 62n)) + BigInt(i)) & mask;
  let position = 312;
  function next(): bigint {
    if (position === 312) {
      for (let i = 0; i < 312; i++) { const x = (mt[i]! & 0xffffffff80000000n) | (mt[(i + 1) % 312]! & 0x7fffffffn); mt[i] = mt[(i + 156) % 312]! ^ (x >> 1n) ^ (x & 1n ? 0xb5026f5aa96619e9n : 0n); }
      position = 0;
    }
    let y = mt[position++]!; y ^= (y >> 29n) & 0x5555555555555555n; y ^= (y << 17n) & 0x71d67fffeda60000n; y ^= (y << 37n) & 0xfff7eee000000000n; y ^= y >> 43n; return y & mask;
  }
  const pad = Buffer.alloc(4096); for (let i = 0; i < pad.length; i += 8) pad.writeBigUInt64LE(next(), i); return pad;
}
