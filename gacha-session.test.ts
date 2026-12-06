import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { ec2bPad, encodeFields, protobuf, number, bytes, encodeFrame, decodeFrame, PlanetSessionError } from './gacha-session-crypto.ts';
import { PlanetKcpPeer, kcpSegments } from './gacha-session-wire.ts';
import { readPlanetSessionHistory } from './gacha-session.ts';
import type { ProfileAccountContext } from '@lotus-yunzai/account';
function seed() { const b = Buffer.alloc(2076); b.write('Ec2b'); b.writeUInt32LE(16, 4); b.writeUInt32LE(2048, 24); for (let i = 0; i < 16; i++) b[8 + i] = i; for (let i = 28; i < b.length; i++) b[i] = i & 255; return b; }
function segment(sn: number, fragment: number, data: Buffer) { const b = Buffer.alloc(32); b.writeUInt32LE(123); b.writeUInt32LE(456, 4); b[8] = 81; b[9] = fragment; b.writeUInt16LE(256, 10); b.writeUInt32LE(sn + 1, 12); b.writeUInt32LE(sn, 16); b.writeUInt32LE(data.length, 24); return Buffer.concat([b, data]); }
const context = { qq: '42', profileId: 1, revision: 'r', account: { stuid: '12345', ltuid: '12345', stoken: 'v2_test_token_material', mid: 'test-mid', cookie: 'account_id=12345;cookie_token=dummy', stokenCookie: 'stuid=12345;stoken=v2_test_token_material;mid=test-mid', ltoken: '' }, device: { id: 'test-device', fp: '', model: '', name: '', androidVersion: '', raw: {} } } as ProfileAccountContext;
const role = { uid: '100123456', region: 'prod_gf_cn', gameBiz: 'hyg_cn' };
describe('Planet read-only session wire', () => {
  test('roundtrips protobuf/frame and rejects gameplay commands and corrupt frames', () => {
    const b = encodeFields([[1, 10006], [2, 'cursor'], [3, Date.now()]]), p = protobuf(b);
    expect(number(p, 1)).toBe(10006); expect(bytes(p, 2).toString()).toBe('cursor');
    const key = Buffer.alloc(4096, 17), cipher = encodeFrame(11410, encodeFields([[3, 1]]), b, key);
    expect(decodeFrame(cipher, key).body).toEqual(b);
    expect(() => encodeFrame(11404, Buffer.alloc(0), b, key)).toThrow(PlanetSessionError);
    cipher[0] = cipher[0]! ^ 1; expect(() => decodeFrame(cipher, key)).toThrow(PlanetSessionError);
    expect(() => protobuf(Buffer.from([10, 20, 0]))).toThrow(PlanetSessionError);
    expect(() => ec2bPad(Buffer.alloc(2076))).toThrow(PlanetSessionError);
  });
  test('deterministic Ec2b vector uses all dispatch input and produces a 4096-byte pad', () => {
    const input = seed(), a = ec2bPad(input); expect(a).toHaveLength(4096);
    // Expected digest independently checked with the offline numerical reference.
    expect(createHash('sha256').update(a).digest('hex')).toBe('1208150c2bce85079926d98383fcf49445465cefa5b1eae95a92f7b0cfa9ab63');
    input[30] = input[30]! ^ 1; expect(ec2bPad(input)).not.toEqual(a);
  });
  test('KCP reorders fragments, deduplicates retransmits, and rejects conflicting fragments', async () => {
    const sent: Buffer[] = []; const io = { async send(b: Buffer) { sent.push(b); }, async receive() { return undefined; }, close() {} };
    const key = Buffer.alloc(4096, 7), signal = new AbortController().signal, peer = new PlanetKcpPeer(io, key, signal); peer.conversation = 123; peer.token = 456;
    const body = encodeFields([[1, 3]]), head = encodeFields([[3, 1]]), frame = encodeFrame(11410, head, body, key), split = 14;
    const last = segment(1, 0, frame.subarray(split)), first = segment(0, 1, frame.subarray(0, split));
    await peer.feed(last); await peer.feed(last); await peer.feed(first); expect(peer.receiveSequence).toBe(2);
    expect((peer as unknown as { frames: Buffer[] }).frames).toEqual([frame]); expect(sent).toHaveLength(3);
    expect(kcpSegments(sent[0]!)[0]!.command).toBe(82);
    expect(() => kcpSegments(Buffer.alloc(31))).toThrow(PlanetSessionError);
    const other = new PlanetKcpPeer(io, Buffer.alloc(4096), signal); other.conversation = 123; other.token = 456;
    await other.feed(last); await expect(other.feed(segment(1, 0, Buffer.from('different')))).rejects.toMatchObject({ code: 'protocol' }); peer.close(); other.close();
  });
  test('refuses overseas roles and identity changes without any HTTP request', async () => {
    let calls = 0; const options = { signal: new AbortController().signal, proxyUrl: new URL('http://127.0.0.1:17891'), async verify() {}, async transport() { calls++; return Response.json({}); } };
    await expect(readPlanetSessionHistory(context, { ...role, gameBiz: 'hyg_global' }, [10001], options)).rejects.toMatchObject({ code: 'invalid-profile' }); expect(calls).toBe(0);
    await expect(readPlanetSessionHistory(context, role, [10001], { ...options, async verify() { throw new Error('profile changed'); } })).rejects.toMatchObject({ code: 'network' }); expect(calls).toBe(0);
  });
  test('checks QR target origin and never sends source credentials to arbitrary targets', async () => {
    const calls: URL[] = [];
    await expect(readPlanetSessionHistory(context, role, [10001], { signal: new AbortController().signal, proxyUrl: new URL('http://127.0.0.1:17891'), async verify() {}, async transport(url, init) { calls.push(url); expect(new Headers(init.headers).has('Cookie')).toBe(false); return Response.json({ retcode: 0, data: { url: 'https://attacker.invalid/?tk=abc&token_types=1' } }); } })).rejects.toMatchObject({ code: 'protocol' }); expect(calls).toHaveLength(1);
  });
  test('authorizes only the created target ticket and sends the new target token to SDK', async () => {
    const seen: string[] = [], target = 'new_target_application_stoken';
    await expect(readPlanetSessionHistory(context, role, [10001], { signal: new AbortController().signal, proxyUrl: new URL('http://127.0.0.1:17891'), async verify() {}, async transport(url, init) {
      const step = url.pathname.split('/').at(-1)!; seen.push(step); const body = JSON.parse(String(init.body)), headers = new Headers(init.headers);
      if (step === 'createQRLogin') { expect(headers.has('Cookie')).toBe(false); return Response.json({ retcode: 0, data: { url: 'https://user.mihoyo.com/login-platform/mobile.html?tk=own-ticket&token_types=1' } }); }
      if (step === 'scanQRLogin' || step === 'confirmQRLogin') { expect(body.ticket).toBe('own-ticket'); expect(body.token_types).toEqual(['1']); expect(headers.get('Cookie')).toContain('stoken=v2_test_token_material'); expect(headers.get('x-rpc-app_id')).toBe('bll8iq97cem8'); return Response.json({ retcode: 0, data: {} }); }
      if (step === 'queryQRLoginStatus') { expect(headers.has('Cookie')).toBe(false); return Response.json({ retcode: 0, data: { status: 'Confirmed', user_info: { aid: '12345' }, tokens: [{ token_type: 1, token: target }] } }); }
      expect(step).toBe('login'); expect(headers.has('Cookie')).toBe(false); expect(JSON.parse(body.data).token).toBe(target); expect(body.sign).toMatch(/^[a-f0-9]{64}$/u);
      return Response.json({ retcode: 0, data: { open_id: 'another-account', account_type: 1, combo_token: 'synthetic-combo-token' } });
    } })).rejects.toMatchObject({ code: 'identity' });
    expect(seen).toEqual(['createQRLogin', 'scanQRLogin', 'confirmQRLogin', 'queryQRLoginStatus', 'login']);
  });

});
