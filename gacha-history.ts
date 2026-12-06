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

export interface PlanetGachaFeaturedRow extends PlanetGachaHistoryRow {
  /** Number of draws between adjacent saved featured results, not a cross-season guarantee. */
  readonly interval?: number;
}
export function planetGachaFeaturedRows(model: PlanetGachaCardModel): PlanetGachaFeaturedRow[] {
  const selected = model.rows.flatMap((row, index) => row.item && (row.item.rank === 3 || row.item.rank === 4) ? [{ row, index }] : []);
  return selected.map(({ row, index }, i) => {
    const previous = selected[i + 1];
    const knownInterval = previous && model.rows.slice(index + 1, previous.index).every(entry => entry.item !== undefined);
    return { ...row, interval: knownInterval ? previous!.index - index : undefined };
  });
}
/** Recognize catalogue-confirmed currency IDs; resolve amounts separately for every slot. */
export function planetGachaMaterialName(model: PlanetGachaCardModel): string | undefined {
  const first = model.pool.items[0];
  if (!first || !['200017', '200018'].includes(first.id) || !model.pool.items.every(item => item.id === first.id)) return;
  const name = first.name.replace(/\s[x×]\s*\d+$/u, '').trim();
  if (!name || !model.pool.items.every(item => item.name.replace(/\s[x×]\s*\d+$/u, '').trim() === name)) return;
  return name;
}
export type PlanetGachaPage = { readonly kind: 'pool'; readonly model: PlanetGachaCardModel }
  | { readonly kind: 'materials'; readonly models: readonly PlanetGachaCardModel[] };
export function planetGachaPages(models: readonly PlanetGachaCardModel[]): PlanetGachaPage[] {
  const pages: PlanetGachaPage[] = [], materials: PlanetGachaCardModel[] = [];
  for (const model of models) {
    if (planetGachaMaterialName(model)) materials.push(model);
    else pages.push({ kind: 'pool', model });
  }
  if (materials.length) pages.push({ kind: 'materials', models: materials });
  return pages;
}
