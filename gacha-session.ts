import { gachaDiagnosticStage, gachaDiagnosticResult } from '../../packages/hoyo-client/gacha-diagnostics.ts';
import { createHmac, randomUUID } from 'node:crypto';
import { isIPv4 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { hasConflictingProfileCookieIdentity, profileCookieAccountId, ProfileError, type ProfileAccountContext } from '@lotus-yunzai/account';
import { getOutboundProxyAddress } from '../../packages/http/outbound-proxy.ts';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { passportAppHeaders } from '../../packages/hoyo-client/passport-qr.ts';
import { comboSigningKey, gameBuild } from './gacha-session-constants.ts';
import { b64, bytes, decodeSignedGate, ec2bPad, encodeFields, fail, number, object, PlanetSessionError, protobuf } from './gacha-session-crypto.ts';
import { PlanetKcpPeer, socksGameDatagrams, type GameDatagrams } from './gacha-session-wire.ts';
export { PlanetSessionError };
export type { PlanetSessionErrorCode } from './gacha-session-crypto.ts';

export interface PlanetHistoryRow {
  readonly cursor_id: string;
  readonly item_id: string;
  readonly slot_index: string;
  readonly draw_time: string;
}
export interface PlanetSessionHistory { readonly poolId: number; readonly records: readonly PlanetHistoryRow[] }
export interface PlanetSessionRole { readonly uid: string; readonly region: string; readonly gameBiz: string }
export interface PlanetSessionOptions {
  readonly transport: HoyoTransport;
  readonly signal: AbortSignal;
  readonly verify: () => Promise<void>;
  /** The same dedicated routing proxy used by the host's HTTP transport. No direct fallback. */
  readonly proxyUrl?: URL;
  /** Injection for protocol tests; normal calls use SOCKS5 UDP association. */
  readonly datagrams?: (host: string, port: number, signal: AbortSignal) => Promise<GameDatagrams>;
}
const activeAccounts = new Set<string>();
const passportBase = 'https://passport-api.mihoyo.com/account/ma-cn-passport/app/';
const sdkUrl = 'https://hyg-sdk.mihoyo.com/hyg_cn/combo/granter/login/v2/login';
const dispatchUrl = 'https://prod-gf-cn-dp01-outer.hygxbgd.com/query_cur_region';
const httpOrigins = new Set([new URL(passportBase).origin, new URL(sdkUrl).origin, new URL(dispatchUrl).origin]);
function safeString(v: unknown, max = 8192): v is string { return typeof v === 'string' && v.length > 0 && v.length <= max && /^[\x21-\x7e]+$/u.test(v); }
function identity(user: Record<string, unknown>, aid: string) {
  const candidates = [user.aid, user.uid, user.account_id].filter(x => x !== undefined && x !== null && x !== '');
  if (!candidates.length || candidates.some(x => String(x) !== aid)) return fail('identity');
}
function readHistory(value: unknown, uid: string, pool: number): PlanetHistoryRow[] {
  const obj = object(value), data = object(obj.data);
  if (obj.code !== 0 || String(data.uid) !== uid || data.gacha_pool_id !== pool || !Array.isArray(data.records) || data.records.length > 1000) return fail('protocol');
  return data.records.map((raw) => {
    const row = object(raw);
    const numeric = (v: unknown) => typeof v === 'string' && /^\d{1,24}$/u.test(v);
    if (!numeric(row.cursor_id) || !numeric(row.item_id) || !numeric(row.slot_index) || typeof row.draw_time !== 'string' || row.draw_time.length > 64 || /[\x00-\x1f]/u.test(row.draw_time)) return fail('protocol');
    return { cursor_id: row.cursor_id as string, item_id: row.item_id as string, slot_index: row.slot_index as string, draw_time: row.draw_time };
  });
}
/** This creates a real game session and may disconnect another client. Call only after the command's explicit user consent. */
export async function readPlanetSessionHistory(context: ProfileAccountContext, role: PlanetSessionRole,
  poolIds: readonly number[], options: PlanetSessionOptions): Promise<readonly PlanetSessionHistory[]> {
  const aid = profileCookieAccountId(context.account);
  if (!aid || hasConflictingProfileCookieIdentity(context.account) || !/^\d{1,20}$/u.test(aid) || !safeString(context.account.stoken) || /[;]/u.test(context.account.stoken) || !safeString(context.account.mid, 128) || /[;]/u.test(context.account.mid) || !safeString(context.device.id, 128)) return fail('invalid-profile');
  if (role.gameBiz !== 'hyg_cn' || role.region !== 'prod_gf_cn' || !/^\d{1,16}$/u.test(role.uid) || !Number.isSafeInteger(Number(role.uid))) return fail('invalid-profile');
  if (!poolIds.length || poolIds.length > 64 || poolIds.some(x => !Number.isInteger(x) || x <= 0 || x > 0xffffffff)) return fail('protocol');
  const proxyAddress = getOutboundProxyAddress();
  const proxyUrl = options.proxyUrl ?? (proxyAddress ? new URL(proxyAddress) : undefined);
  if (!options.datagrams && !proxyUrl) return fail('proxy');
  if (activeAccounts.has(aid)) return fail('busy'); activeAccounts.add(aid);
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(180000)]); let peer: PlanetKcpPeer | undefined;
  async function check() { signal.throwIfAborted(); await options.verify(); signal.throwIfAborted(); }
  async function request(url: URL, body?: unknown, source = false): Promise<Buffer> {
    await check(); if (!httpOrigins.has(url.origin)) return fail('protocol');
    const encoded = body === undefined ? undefined : JSON.stringify(body);
    const headers = source ? passportAppHeaders(context.device, encoded ?? '', '2.44.0') : new Headers(gameBuild.sdkHeaders);
    headers.set('Accept', 'application/json'); headers.set('Content-Type', 'application/json');
    headers.set('x-rpc-device_id', context.device.id); headers.set('x-rpc-device_model', 'x86_64'); headers.set('x-rpc-device_name', 'Lotus-Yunzai'); headers.set('x-rpc-language', 'zh-cn'); headers.set('x-rpc-lifecycle_id', randomUUID());
    if (context.device.fp) headers.set('x-rpc-device_fp', encodeURIComponent(context.device.fp));
    if (source) headers.set('Cookie', `stoken=${context.account.stoken};mid=${context.account.mid};stuid=${aid}`);
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
    let response: Response;
    try { response = await options.transport(url, { method: encoded === undefined ? 'GET' : 'POST', headers, body: encoded, signal: timeout, redirect: 'error', credentials: 'omit', readRetry: false }); }
    catch (error) { signal.throwIfAborted(); return fail(timeout.aborted ? 'timeout' : 'network',error); }
    const challenge = response.headers.get('x-rpc-aigis')?.trim();
    if (challenge && challenge !== '{}') { await response.body?.cancel().catch(() => undefined); return fail('risk'); }
    if (!response.ok || Number(response.headers.get('Content-Length')) > 3 * 1024 * 1024 || !response.body) { await response.body?.cancel().catch(() => undefined); return fail('network'); }
    const reader = response.body.getReader(), chunks: Buffer[] = []; let size = 0;
    try {
      while (true) {
        timeout.throwIfAborted(); const { done, value } = await reader.read(); if (done) break;
        size += value.length; if (size > 3 * 1024 * 1024) return fail('protocol'); chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    await check(); return Buffer.concat(chunks);
  }
  async function json(url: URL, body: unknown, source = false): Promise<Record<string, unknown>> {
    const raw = await request(url, body, source); let payload: unknown;
    try { payload = JSON.parse(raw.toString('utf8')); }
    catch (error) { if (error instanceof PlanetSessionError || signal.aborted) throw error; return fail('protocol'); }
    const result = object(payload); gachaDiagnosticResult(result.retcode); if (result.retcode !== 0) return fail('auth'); return object(result.data);
  }
  try {
    const qr = await json(new URL('createQRLogin', passportBase), {});
    let link: URL; try { link = new URL(String(qr.url)); } catch { return fail('protocol'); }
    if (link.origin !== 'https://user.mihoyo.com' || link.pathname !== '/login-platform/mobile.html' || link.username || link.password) return fail('protocol');
    const tickets = [...link.searchParams.getAll('tk'), ...link.searchParams.getAll('ticket')];
    const ticket = tickets[0], tokenTypes = link.searchParams.getAll('token_types');
    if (tickets.length !== 1 || !safeString(ticket, 512) || !tokenTypes.length || tokenTypes.length > 2 || tokenTypes.some(v => !['1', '8'].includes(v))) return fail('protocol');
    const qrBody = { ticket, token_types: tokenTypes };
    await json(new URL('scanQRLogin', passportBase), qrBody, true);
    await delay(1000, undefined, { signal });
    await json(new URL('confirmQRLogin', passportBase), { ...qrBody, ext: '' }, true);
    const authorized = await json(new URL('queryQRLoginStatus', passportBase), { ticket });
    if (authorized.status !== 'Confirmed' && authorized.stat !== 'Confirmed') return fail('auth');
    identity(object(authorized.user_info), aid);
    const tokens = Array.isArray(authorized.tokens) ? authorized.tokens.map(object).filter(x => String(x.token_type) === '1') : [];
    if (tokens.length !== 1 || !safeString(tokens[0]!.token)) return fail('auth');
    const comboBody: Record<string, unknown> = { data: JSON.stringify({ uid: aid, guest: false, token: tokens[0]!.token }), app_id: 13, channel_id: 1, device: context.device.id };
    comboBody.sign = createHmac('sha256', comboSigningKey).update(Object.keys(comboBody).sort().map(k => `${k}=${comboBody[k]}`).join('&')).digest('hex');
    const combo = await json(new URL(sdkUrl), comboBody);
    if (String(combo.open_id) !== aid || !Number.isSafeInteger(combo.account_type) || !safeString(combo.combo_token)) return fail('identity');
    const dispatch = new URL(dispatchUrl); dispatch.search = new URLSearchParams({ ...gameBuild.dispatchParams, account_uid: aid, account_type: String(combo.account_type) }).toString();
    const outer = protobuf(b64((await request(dispatch)).toString('ascii').trim(), 4 * 1024 * 1024));
    if (number(outer, 1) !== 0) return fail('unsupported-build'); const region = protobuf(bytes(outer, 3));
    if (number(region, 45)) return fail('unsupported-build');
    const gate = decodeSignedGate(b64(bytes(region, 37).toString('ascii')), b64(bytes(region, 38).toString('ascii'))), port = number(region, 2);
    if (!isIPv4(gate) || port < 1 || port > 65535) return fail('protocol');
    const initial = ec2bPad(b64(bytes(region, 39).toString('ascii')));
    gachaDiagnosticStage('game-connect');
    await check(); const datagrams = await (options.datagrams ? options.datagrams(gate, port, signal) : socksGameDatagrams(gate, port, proxyUrl!, signal));
    peer = new PlanetKcpPeer(datagrams, initial, signal); await peer.connect(); await check();
    gachaDiagnosticStage('game-login');
    const tokenResponse = await peer.request(101, encodeFields([[1, combo.account_type as number], [2, aid], [3, combo.combo_token as string], [7, 3], [11, 1], [12, 1]]), 102);
    gachaDiagnosticResult(number(tokenResponse, 1)); if (number(tokenResponse, 1) !== 0) return fail('auth');
    if (number(tokenResponse, 3) !== Number(role.uid) || bytes(tokenResponse, 7).toString() !== aid) return fail('identity');
    if (number(tokenResponse, 27)) return fail('unsupported-build');
    const sessionKey = b64(bytes(tokenResponse, 25).toString('ascii')); if (sessionKey.length !== 4096) return fail('protocol'); peer.key.fill(0); peer.key = sessionKey;
    const login: [number, number | string | Buffer][] = Object.entries(gameBuild.loginFields).map(([k, v]) => [Number(k), v]);
    login.push([1, bytes(tokenResponse, 4)], [4, 'Lotus-Yunzai'], [5, context.device.id], [13, JSON.stringify(context.device.raw)]);
    const extra = tokenResponse.get(14); if (extra) login.push([22, bytes(tokenResponse, 14)]);
    let sdkData: Record<string, unknown> = {}; try { sdkData = object(JSON.parse(String(combo.data ?? '{}'))); } catch { return fail('protocol'); }
    if (typeof sdkData.age_status === 'number' && Number.isSafeInteger(sdkData.age_status) && sdkData.age_status >= 0) login.push([42, sdkData.age_status]);
    await check(); const loggedIn = await peer.request(103, encodeFields(login.sort((a, b) => a[0] - b[0])), 104); gachaDiagnosticResult(number(loggedIn,1)); if (number(loggedIn, 1) !== 0) return fail('auth');
    gachaDiagnosticStage('history-read');
    const output: PlanetSessionHistory[] = [];
    for (const poolId of new Set(poolIds)) {
      const rows: PlanetHistoryRow[] = [], cursors = new Set<string>(), records = new Set<string>(); let cursor = '';
      for (let page = 0; page < 500; page++) {
        await check(); const response = await peer.request(11410, encodeFields([[1, poolId], [2, cursor]]), 11411);
        gachaDiagnosticResult(number(response,1)); if (number(response, 1) !== 0 || number(response, 2) !== poolId) return fail('protocol');
        let parsed: unknown; try { parsed = JSON.parse(bytes(response, 4).toString('utf8')); } catch { return fail('protocol'); }
        for (const row of readHistory(parsed, role.uid, poolId)) {
          if (records.has(row.cursor_id)) return fail('protocol'); records.add(row.cursor_id); rows.push(row);
        }
        if (rows.length > 50000) return fail('protocol');
        if (!number(response, 6)) { output.push({ poolId, records: rows }); break; }
        const next = bytes(response, 5).toString('utf8');
        if (!safeString(next, 1024) || cursors.has(next) || page === 499) return fail('protocol'); cursors.add(next); cursor = next;
      }
    }
    await check(); return output;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof PlanetSessionError || error instanceof ProfileError) throw error;
    return fail(error instanceof Error && error.name==='TimeoutError'?'timeout':'network',error);
  } finally { peer?.close(); activeAccounts.delete(aid); }
}
