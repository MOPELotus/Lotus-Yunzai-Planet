import type { PlanetGachaItem, PlanetGachaPool } from './gacha-catalog.ts';
import { PlanetGachaDataError } from './gacha-catalog.ts';

export interface PlanetGachaRecord {
  readonly cursor_id: string;
  readonly item_id: string;
  readonly slot_index: string;
  readonly draw_time: string;
}
export interface PlanetGachaPoolHistory {
  readonly poolId: number;
  readonly records: readonly PlanetGachaRecord[];
}
export interface PlanetGachaHistoryRow {
  readonly id: string;
  readonly time: string;
  readonly itemId: string;
  readonly slot: number;
  readonly item?: PlanetGachaItem;
}
export interface PlanetGachaCardModel {
  readonly pool: PlanetGachaPool;
  readonly rows: readonly PlanetGachaHistoryRow[];
  readonly total: number;
  readonly rankCounts: Readonly<Record<number, number>>;
  readonly quantity: number;
  readonly unknown: number;
}
export function buildPlanetGachaCards(catalog: readonly PlanetGachaPool[], history: readonly PlanetGachaPoolHistory[]): PlanetGachaCardModel[] {
  const histories = new Map<number, readonly PlanetGachaRecord[]>();
  for (const pool of history) {
    if (histories.has(pool.poolId)) throw new PlanetGachaDataError('record');
    histories.set(pool.poolId, pool.records);
  }
  return catalog.map(pool => {
    const source = pool.poolId === undefined ? [] : histories.get(pool.poolId) ?? [];
    const slots = new Map(pool.items.map(item => [item.slot, item]));
    const unique = new Map<string, PlanetGachaHistoryRow>();
    for (const raw of source) {
      if (!/^\d{1,30}$/u.test(raw.cursor_id) || !/^\d{1,10}$/u.test(raw.item_id) ||
          !/^\d{1,10}$/u.test(raw.slot_index) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(raw.draw_time)) throw new PlanetGachaDataError('record');
      const slot = Number(raw.slot_index), candidate = slots.get(slot);
      // Repeated currency IDs have different amounts in each slot. ID alone is insufficient.
      const item = candidate?.id === raw.item_id ? candidate : undefined;
      const row = { id: raw.cursor_id, time: raw.draw_time, itemId: raw.item_id, slot, item };
      const previous = unique.get(row.id);
      if (previous && (previous.time !== row.time || previous.itemId !== row.itemId || previous.slot !== row.slot)) throw new PlanetGachaDataError('record');
      unique.set(row.id, row);
    }
    const rows = [...unique.values()].sort((a, b) => a.time === b.time ? BigInt(a.id) > BigInt(b.id) ? -1 : BigInt(a.id) < BigInt(b.id) ? 1 : 0 : b.time.localeCompare(a.time));
    const rankCounts: Record<number, number> = {};
    let quantity = 0, unknown = 0;
    for (const row of rows) {
      if (!row.item) { unknown++; continue; }
      rankCounts[row.item.rank] = (rankCounts[row.item.rank] ?? 0) + 1;
      quantity += row.item.quantity;
    }
    return { pool, rows, total: rows.length, rankCounts, quantity, unknown };
  });
}
