import { expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Database } from 'bun:sqlite';
import { createPlanetGachaStore } from './gacha-store.ts';
import type { PlanetGachaPool } from './gacha-catalog.ts';

const identity = {qq:'42',profileId:1,accountId:'123',uid:'100000042',region:'prod_gf_cn' as const};
const pool: PlanetGachaPool = {activityId:300006,poolId:10006,name:'fixture',rules:'fixture',items:[{id:'200017',slot:5,name:'fixture x8',rank:3,probability:'22.5000%',quantity:8}]};
const record = {cursor_id:'100000000000000001',item_id:'200017',slot_index:'5',draw_time:'2026-12-06 12:00:00'};
async function fixture(run: (directory:string)=>Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(),'planet-gacha-store-'));
  try { await run(directory); } finally { await rm(directory,{recursive:true,force:true}); }
}
test('gacha archive isolates account and profile bindings, persists records and merges without dropping duplicates',()=>fixture(async directory=>{
  let store = createPlanetGachaStore(directory);
  try {
    store.save(identity,[pool],[{poolId:10006,records:[record]}],100);
    expect(store.read('42',1,'999')).toBeUndefined();
    expect(store.read('43',1,'123')).toBeUndefined();
    expect(store.read('42',2,'123')).toBeUndefined();
    store.save(identity,[pool],[{poolId:10006,records:[record,{...record,cursor_id:'100000000000000002'}]}],200);
    expect(store.read('42',1,'123')?.history[0]?.records).toHaveLength(2);
    store.close();store=createPlanetGachaStore(directory);
    expect(store.read('42',1,'123')?.history[0]?.records).toHaveLength(2);
    expect((await stat(join(directory,'gacha.sqlite'))).mode&0o777).toBe(0o600);
  } finally {store.close();}
}));
test('record conflicts roll back metadata and rows atomically; later activity snapshots preserve previous pools',()=>fixture(async directory=>{
 const store=createPlanetGachaStore(directory);
 try {
  store.save(identity,[pool],[{poolId:10006,records:[record]}],100);
  expect(()=>store.save(identity,[{...pool,name:'changed'}],[{poolId:10006,records:[{...record,slot_index:'6'}]}],200)).toThrow('conflict');
  expect(store.read('42',1,'123')?.catalog[0]?.name).toBe('fixture');
  expect(store.read('42',1,'123')?.updatedAt).toBe(100);
  const next={...pool,activityId:300010,poolId:10010,name:'next'};
  store.save(identity,[next],[{poolId:10010,records:[]}],300);
  expect(store.read('42',1,'123')?.catalog[0]?.activityId).toBe(300010);
  const db=new Database(join(directory,'gacha.sqlite'),{readonly:true});
  try {expect((db.query('SELECT COUNT(*) AS n FROM pools').get()as{n:number}).n).toBe(2);expect((db.query('SELECT COUNT(*) AS n FROM records').get()as{n:number}).n).toBe(1);}finally{db.close();}
 }finally{store.close();}
}));
test('two archive handles merge current records instead of overwriting a concurrent update',()=>fixture(async directory=>{
 const a=createPlanetGachaStore(directory),b=createPlanetGachaStore(directory);
 try {
  a.save(identity,[pool],[{poolId:10006,records:[record]}]);
  b.save(identity,[pool],[{poolId:10006,records:[{...record,cursor_id:'100000000000000002'}]}]);
  a.save(identity,[pool],[{poolId:10006,records:[{...record,cursor_id:'100000000000000003'}]}]);
  expect(a.read('42',1,'123')?.history[0]?.records).toHaveLength(3);
 }finally{a.close();b.close();}
}));
