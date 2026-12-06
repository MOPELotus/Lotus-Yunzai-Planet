import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { MessageFallbackContext } from '../../lib/commands.ts';
import { createPlanetGachaCommands } from './gacha-commands.ts';
import type { PlanetGachaPool } from './gacha-catalog.ts';
import type { PngRender } from '@lotus-yunzai/skia';
const context={user_id:42,self_id:99,message_type:'group',group_id:100}as MessageFallbackContext;
const role={game_uid:'100000042',region:'prod_gf_cn',game_biz:'hyg_cn',is_chosen:true,nickname:'fixture',level:'1'};
const catalog:PlanetGachaPool[]=Array.from({length:6},(_,i)=>({activityId:300001+i,poolId:10001+i,name:`pool-${i}`,rules:'fixture',items:[{id:i<3?'60599':i===4?'200018':'200017',slot:5,name:i<3?'fixture costume':i===4?'Blocks x8':'Yarn x8',rank:3,probability:'22.5000%',quantity:i<3?1:8}]}));
const record={cursor_id:'100000000000000001',item_id:'200017',slot_index:'5',draw_time:'2026-12-06 12:00:00'};
async function fixture(run:(directory:string,profile:string)=>Promise<void>){
 const root=await mkdtemp(join(tmpdir(),'planet-gacha-commands-')),directory=join(root,'users');await mkdir(directory);
 const profile=join(directory,'42.yaml');
 await Bun.write(profile,Bun.YAML.stringify({user:{qq:'42'},profile:{id:1},account:{ltuid:'123',stuid:'123',stoken:'fixture',stoken_cookie:'stuid=123; stoken=fixture',cookie:'account_id=123; ltuid=123; cookie_token=fixture'}}));
 try{await run(directory,profile);}finally{await rm(root,{recursive:true,force:true});}
}
const rendered={png:Buffer.from('fixture'),engine:{renderer:'GPU',device:'fixture'}}as PngRender;
test('gacha query never starts a game session; owner confirmation updates then forwards three large pools and one material summary including empty pools',()=>fixture(async(directory)=>{
 let sessions=0,lookups=0,catalogReads=0;const totals:number[]=[],materialCounts:number[][]=[];
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async(url)=>{
  lookups++;expect(url.pathname).toContain('getUserGameRolesByCookie');return Response.json({retcode:0,data:{list:[role]}});
 },{readCatalog:async()=>{catalogReads++;return catalog;},readHistory:async(_account,_role,poolIds,options)=>{await options.verify();sessions++;expect(poolIds).toEqual([10001,10002,10003,10004,10005,10006]);return poolIds.map(poolId=>({poolId,records:poolId===10006?[record]:[]}));},renderMaterials:async models=>{materialCounts.push(models.map(model=>model.quantity));return rendered;},render:async model=>{totals.push(model.total);return rendered;}});
 try {
  await commands.fallback!('#星布谷地抽卡记录',context);expect(lookups).toBe(0);expect(sessions).toBe(0);
  const prompt=await commands.fallback!('#星布谷地更新抽卡记录',context);expect(prompt).toContain('退出');expect(catalogReads).toBe(0);expect(sessions).toBe(0);
  const result=await commands.fallback!('#星布谷地确认更新抽卡记录',context);
  expect(result).toMatchObject({type:'forward'});if(!result||typeof result!=='object'||!('nodes'in result))throw Error('expected forward');expect(result.nodes).toHaveLength(4);expect(totals).toEqual([0,0,0]);expect(materialCounts).toEqual([[0,0,8]]);expect(sessions).toBe(1);expect(catalogReads).toBe(1);
  const reads=lookups;totals.length=0;
  await commands.fallback!('#星布谷地抽卡记录',context);expect(lookups).toBe(reads);expect(sessions).toBe(1);expect(totals).toHaveLength(3);
  await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(1);
 }finally{commands.dispose();}
}));
test('confirmations expire, cannot transfer sender, and delegated or terminal commands never authenticate',()=>fixture(async directory=>{
 let now=0,sessions=0,lookups=0;
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>{lookups++;return Response.json({retcode:0,data:{list:[role]}});},{now:()=>now,readCatalog:async()=>catalog,readHistory:async()=>{sessions++;return[];},renderMaterials:async()=>rendered,render:async()=>rendered});
 try {
  for(const changed of [{...context,isDelegated:true},{...context,message_type:'terminal' as const}])expect(await commands.fallback!('#星布谷地更新抽卡记录',changed)).toBeUndefined();
  expect(lookups).toBe(0);
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  await commands.fallback!('#星布谷地确认更新抽卡记录',{...context,user_id:43});expect(sessions).toBe(0);
  now=60_000;await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(0);
 }finally{commands.dispose();}
}));
test('profile changes after consent or during a game read never publish or persist a mismatched archive',()=>fixture(async(directory,profile)=>{
 let sessions=0;const updateProfile=async()=>{const doc=Bun.YAML.parse(await Bun.file(profile).text())as Record<string,unknown>;await Bun.write(profile,Bun.YAML.stringify({...doc,enabled:doc.enabled!==true}));};
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{readCatalog:async()=>catalog,readHistory:async()=>{sessions++;await updateProfile();return [{poolId:10006,records:[record]}];},renderMaterials:async()=>rendered,render:async()=>{throw Error('must not render');}});
 try{
  await commands.fallback!('#星布谷地更新抽卡记录',context);await updateProfile();
  await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(0);
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(1);
  const result=await commands.fallback!('#星布谷地抽卡记录',context);expect(typeof result).toBe('string');
 }finally{commands.dispose();}
}));
test('OS roles and unknown pool mappings cannot start a game session',()=>fixture(async directory=>{
 for(const overseas of [true,false]){
  let sessions=0;
  const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[overseas?{...role,region:'prod_gf_us',game_biz:'hyg_global'}:role]}}),{readCatalog:async()=>[{...catalog[0]!,poolId:undefined}],readHistory:async()=>{sessions++;return[];},renderMaterials:async()=>rendered,render:async()=>rendered});
  try{await commands.fallback!('#星布谷地更新抽卡记录',context);await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(0);}finally{commands.dispose();}
 }
}));
test('a changed selected game role invalidates confirmation before login',()=>fixture(async directory=>{
 let changed=false,sessions=0;
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[changed?{...role,game_uid:'100000043'}:role]}}),{readCatalog:async()=>catalog,readHistory:async()=>{sessions++;return[];},renderMaterials:async()=>rendered,render:async()=>rendered});
 try {await commands.fallback!('#星布谷地更新抽卡记录',context);changed=true;await commands.fallback!('#星布谷地确认更新抽卡记录',context);expect(sessions).toBe(0);}finally{commands.dispose();}
}));
test('an in-flight confirmed game read cannot be duplicated by another command',()=>fixture(async directory=>{
 let sessions=0,release!:()=>void;
 const pending=new Promise<void>(resolve=>release=resolve);
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{readCatalog:async()=>catalog,readHistory:async()=>{sessions++;await pending;return catalog.map(pool=>({poolId:pool.poolId!,records:[]}));},renderMaterials:async()=>rendered,render:async()=>rendered});
 try {
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  const first=commands.fallback!('#星布谷地确认更新抽卡记录',context);
  for(let attempt=0;attempt<100&&sessions===0;attempt++)await Bun.sleep(2);
  expect(sessions).toBe(1);
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  await commands.fallback!('#星布谷地确认更新抽卡记录',context);
  expect(sessions).toBe(1);release();await first;
 }finally{release();commands.dispose();}
}));
test('a partial provider result is not persisted or rendered as empty unqueried pools',()=>fixture(async directory=>{
 let renderedCount=0;
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{readCatalog:async()=>catalog,readHistory:async()=>[{poolId:10006,records:[record]}],renderMaterials:async()=>rendered,render:async()=>{renderedCount++;return rendered;}});
 try{
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  const result=await commands.fallback!('#星布谷地确认更新抽卡记录',context);
  expect(typeof result).toBe('string');expect(renderedCount).toBe(0);
  expect(typeof await commands.fallback!('#星布谷地抽卡记录',context)).toBe('string');expect(renderedCount).toBe(0);
 }finally{commands.dispose();}
}));

 test('a game proxy failure explains the routing requirement without persisting an empty archive',()=>fixture(async directory=>{
 const commands=createPlanetGachaCommands(directory,new AbortController().signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{readCatalog:async()=>catalog,readHistory:async()=>{throw Object.assign(new Error('private network details'),{code:'proxy'});},renderMaterials:async()=>rendered,render:async()=>rendered});
 try{
  await commands.fallback!('#星布谷地更新抽卡记录',context);
  const reply=await commands.fallback!('#星布谷地确认更新抽卡记录',context);
  expect(typeof reply).toBe('string');expect(reply).toContain('SOCKS5 UDP');expect(reply).not.toContain('private network details');
  expect(await commands.fallback!('#星布谷地抽卡记录',context)).toContain('暂无');
 }finally{commands.dispose();}
}));
