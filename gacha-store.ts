import { Database } from 'bun:sqlite';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PlanetGachaPool } from './gacha-catalog.ts';
import { buildPlanetGachaCards, type PlanetGachaPoolHistory, type PlanetGachaRecord } from './gacha-history.ts';

export interface PlanetGachaArchiveIdentity {
  readonly qq: string;
  readonly profileId: number;
  readonly accountId: string;
  readonly uid: string;
  readonly region: 'prod_gf_cn';
}
export interface PlanetGachaArchive {
  readonly identity: PlanetGachaArchiveIdentity;
  readonly catalog: readonly PlanetGachaPool[];
  readonly history: readonly PlanetGachaPoolHistory[];
  readonly updatedAt: number;
}
const digest = (values: readonly unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
function binding(qq: string, profileId: number, accountId: string, ownerKey?: string): string {
  if (!(ownerKey ? qq===ownerKey : /^[1-9]\d{0,19}$/u.test(qq)) || !/^[1-9]\d{0,19}$/u.test(accountId) || !Number.isInteger(profileId) || profileId < 1 || profileId > 255) throw new TypeError('invalid archive binding');
  return digest([qq, profileId, accountId]);
}
function subject(identity: PlanetGachaArchiveIdentity, ownerKey?: string): string {
  binding(identity.qq, identity.profileId, identity.accountId, ownerKey);
  if (!/^[1-9]\d{0,19}$/u.test(identity.uid) || identity.region !== 'prod_gf_cn') throw new TypeError('invalid archive subject');
  // Same account/role can be explicitly selected in multiple profiles without losing its history.
  return digest([identity.accountId, identity.uid, identity.region]);
}
export function createPlanetGachaStore(directory: string, options: {readonly ownerKey?: string; readonly current?:()=>boolean} = {}) {
  if(options.ownerKey!==undefined&&!/^qqbot_[a-f0-9]{64}$/u.test(options.ownerKey))throw new TypeError('invalid archive scope');
  const verify=()=>{if(options.current?.()===false)throw new DOMException('planet-gacha-scope-changed','AbortError');};
  verify();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, 'gacha.sqlite');
  try { if (!lstatSync(path).isFile()) throw new TypeError('invalid archive file'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const db = new Database(path, { create: true });
  chmodSync(path, 0o600);
  db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS bindings(binding TEXT PRIMARY KEY,subject TEXT NOT NULL,identity TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS snapshots(subject TEXT PRIMARY KEY,catalog TEXT NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pools(subject TEXT NOT NULL,activity INTEGER NOT NULL,pool INTEGER,catalog TEXT NOT NULL,PRIMARY KEY(subject,activity));
    CREATE TABLE IF NOT EXISTS records(subject TEXT NOT NULL,activity INTEGER NOT NULL,cursor TEXT NOT NULL,item TEXT NOT NULL,slot TEXT NOT NULL,draw_time TEXT NOT NULL,PRIMARY KEY(subject,activity,cursor));`);
  function read(qq: string, profileId: number, accountId: string): PlanetGachaArchive | undefined {
    verify();
    const row = db.query('SELECT subject,identity FROM bindings WHERE binding=?').get(binding(qq, profileId, accountId, options.ownerKey)) as { subject: string; identity: string } | null;
    if (!row) return;
    const identity = JSON.parse(row.identity) as PlanetGachaArchiveIdentity;
    if (identity.qq !== qq || identity.profileId !== profileId || identity.accountId !== accountId || subject(identity, options.ownerKey) !== row.subject) throw new TypeError('archive identity mismatch');
    const snapshot = db.query('SELECT catalog,updated_at FROM snapshots WHERE subject=?').get(row.subject) as {catalog:string;updated_at:number}|null;
    if (!snapshot) return;
    const catalog = JSON.parse(snapshot.catalog) as PlanetGachaPool[];
    const history = catalog.flatMap(pool => pool.poolId === undefined ? [] : [{poolId:pool.poolId, records: db.query('SELECT cursor AS cursor_id,item AS item_id,slot AS slot_index,draw_time FROM records WHERE subject=? AND activity=?').all(row.subject, pool.activityId) as PlanetGachaRecord[]}]);
    buildPlanetGachaCards(catalog, history);
    return { identity, catalog, history, updatedAt:snapshot.updated_at };
  }
  function save(identity: PlanetGachaArchiveIdentity, catalog: readonly PlanetGachaPool[], history: readonly PlanetGachaPoolHistory[], updatedAt = Date.now()) {
    if (!Number.isSafeInteger(updatedAt) || updatedAt < 0 || !catalog.length || catalog.length > 100) throw new TypeError('invalid archive snapshot');
    verify();
    const key = subject(identity, options.ownerKey), bind = binding(identity.qq, identity.profileId, identity.accountId, options.ownerKey);
    buildPlanetGachaCards(catalog, history);
    const poolActivities = new Map(catalog.filter(pool => pool.poolId !== undefined).map(pool => [pool.poolId!, pool.activityId]));
    if (poolActivities.size !== catalog.filter(pool => pool.poolId !== undefined).length || history.some(pool => !poolActivities.has(pool.poolId))) throw new TypeError('archive pool mismatch');
    const commit = db.transaction(() => {
      verify();
      for (const pool of catalog) db.query('INSERT INTO pools(subject,activity,pool,catalog) VALUES(?,?,?,?) ON CONFLICT(subject,activity) DO UPDATE SET pool=excluded.pool,catalog=excluded.catalog').run(key,pool.activityId,pool.poolId??null,JSON.stringify(pool));
      for (const pool of history) {
        const activity = poolActivities.get(pool.poolId)!;
        for (const record of pool.records) {
          const previous = db.query('SELECT item,slot,draw_time FROM records WHERE subject=? AND activity=? AND cursor=?').get(key,activity,record.cursor_id) as {item:string;slot:string;draw_time:string}|null;
          if (previous && (previous.item !== record.item_id || previous.slot !== record.slot_index || previous.draw_time !== record.draw_time)) throw new TypeError('archive record conflict');
          db.query('INSERT OR IGNORE INTO records(subject,activity,cursor,item,slot,draw_time) VALUES(?,?,?,?,?,?)').run(key,activity,record.cursor_id,record.item_id,record.slot_index,record.draw_time);
        }
      }
      db.query('INSERT INTO snapshots(subject,catalog,updated_at) VALUES(?,?,?) ON CONFLICT(subject) DO UPDATE SET catalog=excluded.catalog,updated_at=excluded.updated_at').run(key,JSON.stringify(catalog),updatedAt);
      db.query('INSERT INTO bindings(binding,subject,identity) VALUES(?,?,?) ON CONFLICT(binding) DO UPDATE SET subject=excluded.subject,identity=excluded.identity').run(bind,key,JSON.stringify(identity));
    });
    commit.immediate();
    return read(identity.qq,identity.profileId,identity.accountId)!;
  }
  return { read, save, close() { db.close(); } };
}
