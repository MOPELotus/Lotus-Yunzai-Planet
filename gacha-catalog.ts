import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';

export const planetGachaActivitiesUrl = 'https://prod-gacha-public-cn-outer.hygxbgd.com/api/v1/gacha/public/activities?region=cn&lang=sc';
// Explicit activity -> history-pool links from BGachaActivityCfg; never derive IDs arithmetically.
const historyPools: Readonly<Record<number, number>> = {
  300001: 10001, 300002: 10002, 300003: 10003, 300004: 10004, 300005: 10005, 300006: 10006,
  300007: 10007, 300008: 10008, 300009: 10009, 300010: 10010, 300011: 10011,
};
export interface PlanetGachaItem {
  readonly id: string;
  readonly slot: number;
  readonly name: string;
  readonly rank: number;
  readonly probability: string;
  readonly quantity: number;
}
export interface PlanetGachaPool {
  readonly activityId: number;
  readonly poolId?: number;
  readonly name: string;
  readonly rules: string;
  readonly items: readonly PlanetGachaItem[];
}
export class PlanetGachaDataError extends Error {
  constructor(readonly code: 'catalog' | 'record' | 'slot') { super(code); }
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new PlanetGachaDataError('catalog');
  return v as Record<string, unknown>;
}
function integer(v: unknown, min = 1): number {
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > 0xffffffff) throw new PlanetGachaDataError('catalog');
  return v as number;
}
function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\0\r]/u.test(v)) throw new PlanetGachaDataError('catalog');
  return v;
}
export function parsePlanetGachaCatalog(payload: unknown): PlanetGachaPool[] {
  const root = object(payload);
  if (root.code !== 0 || !Array.isArray(root.data) || !root.data.length || root.data.length > 100) throw new PlanetGachaDataError('catalog');
  const activities = new Set<number>();
  return root.data.map(raw => {
    const a = object(raw), id = integer(a.activity_id);
    if (activities.has(id) || !Array.isArray(a.contents)) throw new PlanetGachaDataError('catalog');
    activities.add(id);
    const cn = a.contents.map(object).filter(c => c.language === 'sc');
    if (cn.length !== 1) throw new PlanetGachaDataError('catalog');
    const c = cn[0]!;
    if (!Array.isArray(c.item_probability_list) || !c.item_probability_list.length || c.item_probability_list.length > 1000) throw new PlanetGachaDataError('catalog');
    const slots = new Set<number>();
    const items = c.item_probability_list.map(rawItem => {
      const item = object(rawItem), slot = integer(item.ind), itemId = integer(item.item_id), rank = integer(item.rank, 0);
      if (slots.has(slot) || rank > 100) throw new PlanetGachaDataError('catalog');
      slots.add(slot);
      const name = text(item.item_name, 200), probability = text(item.probability, 32);
      if (!/^\d+(?:\.\d+)?%$/u.test(probability) || Number(probability.slice(0, -1)) > 100) throw new PlanetGachaDataError('catalog');
      const quantity = /\s[x×]\s*(\d+)$/u.exec(name)?.[1];
      const count = quantity ? Number(quantity) : 1;
      if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) throw new PlanetGachaDataError('catalog');
      return { id: String(itemId), slot, name, rank, probability, quantity: count };
    }).sort((a, b) => a.slot - b.slot);
    return { activityId: id, poolId: historyPools[id], name: text(c.activity_name, 200), rules: text(c.content, 64_000), items };
  });
}
export async function readPlanetGachaCatalog(transport: HoyoTransport, signal: AbortSignal): Promise<PlanetGachaPool[]> {
  const response = await transport(new URL(planetGachaActivitiesUrl), {
    method: 'GET', signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' },
  });
  if (!response.ok || response.redirected || Number(response.headers.get('Content-Length')) > 512 * 1024 || !response.body) throw new PlanetGachaDataError('catalog');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      length += next.value.length;
      if (length > 512 * 1024) throw new PlanetGachaDataError('catalog');
      chunks.push(next.value);
    }
    return parsePlanetGachaCatalog(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
