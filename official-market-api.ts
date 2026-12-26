import type { GameRole, ProfileAccountContext } from '@lotus-yunzai/account';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { row } from './community-api.ts';

export const officialMarketPage = 'https://act.mihoyo.com/planet/event/e20261204market-r3pqf8/index.html';
const origin = 'https://api-takumi.mihoyo.com';
const marketPath = '/event/hyg_wet_market';
export type MarketPublishType = 'Crop' | 'Seed' | 'Goods';
export type OfficialMarketSource = ProfileAccountContext & { readonly role: GameRole };
export interface OfficialMarketItem { readonly id: string; readonly name: string; readonly price?: number; readonly multiplier?: number }
export interface OfficialMarketHome {
  readonly crops: readonly OfficialMarketItem[];
  readonly seeds: readonly OfficialMarketItem[];
  readonly goods: readonly OfficialMarketItem[];
  readonly cropRefresh?: number;
  readonly seedRefresh?: number;
  readonly visitCode?: string;
  readonly cropPriceFromMuip: boolean;
}
export interface OfficialMarketPost {
  readonly id: string;
  readonly type: 'crop' | 'seed' | 'goods';
  readonly items: readonly OfficialMarketItem[];
  readonly stale: boolean;
}
export interface OfficialMarketPrice { readonly item: OfficialMarketItem; readonly uid: string; readonly visitCode?: string; readonly stale: boolean }
export class OfficialMarketError extends Error {
  constructor(readonly code: 'invalid' | 'response' | 'expired' | 'risk' | 'rate' | 'transport' | 'unavailable' | 'visit-code' | 'seed-unavailable', readonly retcode?: number) {
    super('planet-official-market-' + code);
  }
}
function invalid(): never { throw new OfficialMarketError('response'); }
function text(value: unknown, limit = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/u.test(value)) invalid();
  return value;
}
function identifier(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  const id = text(value, 128);
  if (!/^[A-Za-z0-9_-]+$/u.test(id)) invalid();
  return id;
}
function price(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) invalid();
  return value;
}
function items(value: unknown, priced = false, hidePrice = false): OfficialMarketItem[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 500) invalid();
  return value.map(value => {
    const item = row(value), multiplier = hidePrice ? item.price_multiplier : undefined;
    return { id: identifier(item.item_id), name: text(item.name),
      ...(!hidePrice && (priced || item.price !== undefined) && { price: price(item.price) }),
      ...(typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier >= 0 && multiplier <= 100_000 && { multiplier }) };
  });
}
function identity(value: unknown, role: GameRole) {
  const data = row(value);
  if (data.game_uid !== undefined && String(data.game_uid) !== role.uid) invalid();
  if (data.region !== undefined && data.region !== role.region) invalid();
  if (data.game_biz !== undefined && data.game_biz !== role.gameBiz) invalid();
}
export function normalizeOfficialMarketHome(value: unknown, role: GameRole): OfficialMarketHome {
  identity(value, role);
  const home = row(value), player = row(home.player), visit = row(home.visit_code);
  identity(player, role);
  if (home.crop_price_from_muip !== undefined && typeof home.crop_price_from_muip !== 'boolean') invalid();
  const cropPriceFromMuip = home.crop_price_from_muip === true;
  const refresh = (value: unknown) => {
    const seconds = row(value).remain_seconds;
    if (seconds === undefined) return;
    if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds)) invalid();
    return Math.max(0, seconds);
  };
  if (visit.available !== undefined && typeof visit.available !== 'boolean') invalid();
  const code = visit.available === true ? text(visit.code, 16) : undefined;
  if (code && !/^[A-Za-z0-9]{4,16}$/u.test(code)) invalid();
  return { crops: items(home.crops, !cropPriceFromMuip, cropPriceFromMuip), seeds: items(home.seeds), goods: items(home.goods), cropPriceFromMuip,
    cropRefresh: refresh(home.crop_countdown), seedRefresh: refresh(home.seed_countdown), ...(code && { visitCode: code }) };
}
export function normalizeOfficialMarketPosts(value: unknown, role: GameRole): OfficialMarketPost[] {
  identity(value, role);
  const posts = row(value).posts;
  if (!Array.isArray(posts) || posts.length > 100) invalid();
  return posts.map(value => {
    const post = row(value);
    const type = typeof post.type === 'string' ? post.type.toLowerCase() : undefined;
    if (type !== 'crop' && type !== 'seed' && type !== 'goods') invalid();
    return { id: identifier(post.publish_id), type, items: items(post.items, type === 'crop'), stale: Boolean(post.stale_period) };
  });
}
export function normalizeOfficialMarketPrices(value: unknown): OfficialMarketPrice[] {
  const entries = row(value).entries;
  if (!Array.isArray(entries) || entries.length > 2000) invalid();
  return entries.map(value => {
    const entry = row(value), uid = identifier(row(entry.publisher).uid), code = entry.visit_code;
    if (!/^[1-9]\d{0,19}$/u.test(uid) || (code !== undefined && code !== null && code !== '' && (typeof code !== 'string' || !/^[A-Za-z0-9]{4,16}$/u.test(code)))) invalid();
    return { item: items([entry.item], true)[0]!, uid, ...(code && { visitCode: code as string }), stale: Boolean(entry.stale_period) };
  });
}

interface Cookie { readonly name: string; readonly value: string; readonly domain: string; readonly path: string; readonly expiresAt?: number; readonly imported?: boolean }
/** Browser-style cookies stay inside this one official request sequence. */
function sessionCookies(initial: string) {
  const jar = new Map<string, Cookie>();
  const namePattern = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
  if (!initial || initial.length > 16_384 || /[^\x20-\x7e]/u.test(initial)) throw new OfficialMarketError('invalid');
  for (const field of initial.split(';')) {
    const at = field.indexOf('='), name = field.slice(0, at).trim(), value = field.slice(at + 1).trim();
    if (at < 1 || !namePattern.test(name) || /[;,]/u.test(value)) throw new OfficialMarketError('invalid');
    jar.set(name + '\0api-takumi.mihoyo.com\0/', { name, value, domain: 'api-takumi.mihoyo.com', path: '/', imported: true });
  }
  return {
    header(url: URL) {
      const matching = [...jar.values()].filter(c => (c.expiresAt === undefined || c.expiresAt > Date.now()) && (url.hostname === c.domain || url.hostname.endsWith('.' + c.domain)) &&
        (url.pathname === c.path || url.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/')));
      // Imported request cookies have no trustworthy original Domain/Path metadata.
      const scopedNames = new Set(matching.filter(c => !c.imported).map(c => c.name));
      const value = matching.filter(c => !c.imported || !scopedNames.has(c.name))
        .toSorted((a, b) => b.path.length - a.path.length).map(c => c.name + '=' + c.value).join('; ');
      if (value.length > 16_384) throw new OfficialMarketError('response');
      return value;
    },
    accept(headers: Headers, url: URL) {
      for (const field of headers.getSetCookie()) {
        const parts = field.split(';'), pair = parts.shift() ?? '', at = pair.indexOf('='), name = pair.slice(0, at).trim(), value = pair.slice(at + 1).trim();
        if (at < 1 || !namePattern.test(name) || /[^\x21-\x7e]|[;,]/u.test(value) || value.length > 8192) continue;
        const attrs = new Map(parts.map(part => { const at = part.indexOf('='); return at < 0 ? [part.trim().toLowerCase(), ''] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()]; }));
        const domain = (attrs.get('domain') ?? url.hostname).replace(/^\./u, '').toLowerCase();
        if (!['mihoyo.com', url.hostname].includes(domain)) continue;
        const path = attrs.get('path') ?? url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
        if (!path.startsWith('/')) continue;
        const expires = attrs.get('expires'), maxAge = attrs.get('max-age'), validMaxAge = maxAge !== undefined && /^-?\d+$/u.test(maxAge) && Number.isSafeInteger(Number(maxAge));
        const expiresAt = validMaxAge ? Date.now() + Number(maxAge) * 1000 : expires && Number.isFinite(Date.parse(expires)) ? Date.parse(expires) : undefined;
        const key = name + '\0' + domain + '\0' + path;
        if (expiresAt !== undefined && expiresAt <= Date.now()) {
          jar.delete(key);
          if (path === '/') for (const [key, cookie] of jar) if (cookie.imported && cookie.name === name) jar.delete(key);
        }
        else jar.set(key, { name, value, domain, path, expiresAt });
        if (jar.size > 64) invalid();
      }
    },
  };
}

export async function createOfficialMarketSession(source: OfficialMarketSource, transport: HoyoTransport,
  options: { readonly signal: AbortSignal; readonly verify: () => Promise<void>; readonly onPublish?: () => void }) {
  const { role, account } = source;
  if (role.gameBiz !== 'hyg_cn' || role.region !== 'prod_gf_cn' || !/^[1-9]\d{0,19}$/u.test(role.uid)) throw new OfficialMarketError('invalid');
  const cookies = sessionCookies(account.cookie);
  const guard = async () => { options.signal.throwIfAborted(); await options.verify(); options.signal.throwIfAborted(); };
  async function request(path: string, body?: Record<string, unknown>, checkRole = true, mutation = false) {
    await guard();
    const url = new URL(path, origin), signal = AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]);
    const headers = new Headers({ Accept: 'application/json', Cookie: cookies.header(url), Origin: 'https://act.mihoyo.com', Referer: officialMarketPage });
    if (body) headers.set('Content-Type', 'application/json');
    let response: Response;
    // Authentication and publish are never automatically retried.
    try { if (mutation) options.onPublish?.(); response = await transport(url, { method: body ? 'POST' : 'GET', headers, ...(body && { body: JSON.stringify(body) }), signal, redirect: 'error' }); }
    catch (error) { await guard(); if (signal.aborted) throw error; throw new OfficialMarketError('transport'); }
    await guard();
    if (!response.ok || response.redirected || (response.url && response.url !== url.href) || !response.body || Number(response.headers.get('Content-Length')) > 2 * 1024 * 1024) {
      await response.body?.cancel();
      throw new OfficialMarketError(response.status === 401 ? 'expired' : response.status === 429 ? 'rate' : 'response');
    }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let bytes = 0;
    try { for (;;) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break; bytes += next.value.byteLength; if (bytes > 2 * 1024 * 1024) invalid(); chunks.push(next.value); } }
    finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    await guard();
    let payload: Record<string, unknown>;
    try { payload = row(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { invalid(); }
    const retcode = payload.retcode;
    if (typeof retcode !== 'number' || !Number.isSafeInteger(retcode)) invalid();
    if (retcode !== 0) throw new OfficialMarketError([-100, 10001, 10101, 10102, 10103].includes(retcode) ? 'expired' : [1034, 10035].includes(retcode) ? 'risk' : retcode === 429 ? 'rate' : 'response', retcode);
    if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) invalid();
    if (checkRole) identity(payload.data, role);
    cookies.accept(response.headers, url);
    return row(payload.data);
  }
  const login = await request('/common/badge/v1/login/account', { game_biz: role.gameBiz, lang: 'zh-cn', region: role.region, uid: role.uid }, false);
  if (String(login.game_uid) !== role.uid || login.region !== role.region) invalid();
  if (login.game_biz !== undefined && login.game_biz !== role.gameBiz) invalid();
  const path = (name: string) => marketPath + name + '?game_biz=hyg_cn&lang=zh-cn';
  return {
    async home() { return normalizeOfficialMarketHome(await request(path('/shop/home')), role); },
    async posts() { return normalizeOfficialMarketPosts(await request(path('/market/my_posts')), role); },
    async prices() { return normalizeOfficialMarketPrices(await request(path('/market/list') + '&type=Crop&filter_item_id=0')); },
    async publish(type: MarketPublishType, withVisitCode = false) {
      if (!['Crop', 'Seed', 'Goods'].includes(type) || typeof withVisitCode !== 'boolean') throw new OfficialMarketError('invalid');
      // The current official page keeps Seed publishing disabled.
      if (type === 'Seed') throw new OfficialMarketError('seed-unavailable');
      const home = normalizeOfficialMarketHome(await request(path('/shop/home')), role);
      if ((type === 'Crop' && (home.cropPriceFromMuip || !home.crops.length)) || (type === 'Goods' && !home.goods.length)) throw new OfficialMarketError('unavailable');
      if (withVisitCode && !home.visitCode) throw new OfficialMarketError('visit-code');
      const data = await request(path(type === 'Goods' ? '/goods/publish' : '/market/publish'), { ...(type === 'Crop' && { type }), with_visit_code: withVisitCode }, true, true);
      return { id: identifier(data.publish_id), batchId: identifier(data.batch_id) };
    },
  };
}
