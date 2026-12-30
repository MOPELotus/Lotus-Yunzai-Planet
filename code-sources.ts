import { isRedeemCode } from '@lotus-yunzai/hoyo-client/redeem-submit';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { planetLaunchCodes } from './launch-code.ts';
export interface PlanetCode { readonly code: string; readonly source: string; readonly expiresAt?: number; readonly status?: 'active' | 'expired' | 'pending'; }
export const holyfoxCodeSource = 'https://petiti-planet.holyfox.net/api/codes';
function object(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function normalizeHolyfoxCodes(payload: unknown): PlanetCode[] {
  const rows = object(payload).codes;
  if (!Array.isArray(rows)) throw Error('planet-code-source-schema');
  return rows.flatMap(value => {
    const row = object(value), code = typeof row.code === 'string' ? row.code.trim() : '';
    if (!isRedeemCode(code)) return [];
    if (row.server != null && typeof row.server !== 'string' || row.expires_at != null && typeof row.expires_at !== 'string') return [];
    const server = typeof row.server === 'string' ? row.server.trim().toLowerCase() : '';
    if (server && !['cn', '国服', 'hyg_cn', 'prod_gf_cn'].includes(server)) return [];
    const expiry = typeof row.expires_at === 'string' ? row.expires_at.trim() : '';
    let expiresAt: number | undefined;
    if (expiry) {
      const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/u.exec(expiry);
      if (!parts) return [];
      const year = Number(parts[1]), month = Number(parts[2]), day = Number(parts[3]);
      const calendar = new Date(0);
      calendar.setUTCFullYear(year, month - 1, day);
      if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() + 1 !== month || calendar.getUTCDate() !== day) return [];
      const date = expiry.length === 10 ? expiry + 'T23:59:59.999+08:00' : /(?:Z|[+-]\d{2}:?\d{2})$/u.test(expiry) ? expiry : expiry.replace(' ', 'T') + '+08:00';
      expiresAt = Date.parse(date);
      if (!Number.isFinite(expiresAt)) return [];
    }
    const status = row.status === 'expired' ? 'expired' : row.status === 'pending' ? 'pending' : 'active';
    return [{ code, source: holyfoxCodeSource, ...(expiresAt !== undefined ? { expiresAt } : {}), status }];
  });
}
export function mergePlanetCodes(sources: readonly (readonly PlanetCode[])[]): PlanetCode[] {
  const codes = new Map<string, PlanetCode>();
  for (const source of sources) for (const row of source) {
    if (!isRedeemCode(row.code)) continue;
    const key = row.code.toLowerCase(), previous = codes.get(key);
    if (!previous) { codes.set(key, row); continue; }
    const expiry = [previous.expiresAt, row.expiresAt].filter((value): value is number => value !== undefined);
    codes.set(key, { ...previous, ...(expiry.length ? { expiresAt: Math.min(...expiry) } : {}),
      status: previous.status === 'expired' || row.status === 'expired' ? 'expired' : previous.status === 'pending' || row.status === 'pending' ? 'pending' : 'active' });
  }
  return [...codes.values()];
}
export function createPlanetCodeReader(transport: HoyoTransport = fetch, now: () => number = Date.now) {
  let cached: readonly PlanetCode[] = [], checkedAt: number | undefined, pending: Promise<readonly PlanetCode[]> | undefined;
  return async (signal: AbortSignal): Promise<readonly PlanetCode[]> => {
    signal.throwIfAborted();
    if (checkedAt !== undefined && now() - checkedAt < 600_000) return mergePlanetCodes([planetLaunchCodes, cached]);
    if (!pending) pending = (async () => {
      try {
        const response = await transport(new URL(holyfoxCodeSource), { method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) });
        if (!response.ok || !response.body || Number(response.headers.get('content-length')) > 3 * 1024 * 1024) { await response.body?.cancel(); throw Error('planet-code-source-response'); }
        const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
        try { for (;;) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > 3 * 1024 * 1024) throw Error('planet-code-source-size'); chunks.push(next.value); } }
        finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        cached = normalizeHolyfoxCodes(JSON.parse(Buffer.concat(chunks).toString()));
        checkedAt = now();
      } catch (error) { if (signal.aborted) throw error; checkedAt = now(); }
      return mergePlanetCodes([planetLaunchCodes, cached]);
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
