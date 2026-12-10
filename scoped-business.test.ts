import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProfileStore } from '@lotus-yunzai/account';
import { createQqBotTaskRuntime } from '../../lib/adapters/qqbot-task-runtime.ts';
import { protocolConversationKey, type ProtocolIncomingMessage } from '../../lib/adapters/optional-protocol.ts';
import { issueScopedBusinessIdentity } from '../../lib/scoped-business-identity.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
import { createPlanetGachaCommands } from './gacha-commands.ts';
import { createPlanetGachaStore } from './gacha-store.ts';
import { createPlanetRedeemCommand } from './redeem-command.ts';
import { createCommunityCommands } from './community.ts';
import { createCommunityState } from './community-state.ts';
import { createPlanetBusinessAccess } from './business-scope.ts';
import { createModule } from './index.ts';
import { createCommunityApi } from './community-api.ts';
import { planetCommands } from './record-commands.ts';
import type { PlanetGachaPool } from './gacha-catalog.ts';
import type { PngRender } from '@lotus-yunzai/skia';
const role={game_uid:'100000042',region:'prod_gf_cn',game_biz:'hyg_cn',is_chosen:true,nickname:'fixture',level:'1'};
const pools:PlanetGachaPool[]=Array.from({length:6},(_,i)=>({activityId:300001+i,poolId:10001+i,name:`fixture-${i}`,rules:'fixture',items:[{id:i<3?'60599':i===4?'200018':'200017',slot:5,name:'fixture item',rank:3,probability:'22.5000%',quantity:8}]}));
const png={png:Buffer.from('fixture'),engine:{renderer:'GPU',device:'fixture'}} as PngRender;
async function fixture(label='a',permissions:readonly ('game-settings'|'host-maintenance')[]=[],kind:'private'|'group'='private'){
 const root=await mkdtemp(join(tmpdir(),'planet-opaque-')),directory=join(root,'profiles'),dataRoot=join(root,'business'),principal=label.repeat(64),owner=`qqbot_${principal}`;
 let active=true;const lifecycle=new AbortController();await mkdir(directory,{mode:0o700});
 await Bun.write(join(directory,owner+'.yaml'),Bun.YAML.stringify({user:{qq:owner},profile:{id:1},account:{ltuid:'123',stuid:'123',stoken:'fixture',stoken_cookie:'stuid=123; stoken=fixture',cookie:'account_id=123; ltuid=123; cookie_token=fixture'}}));
 const store=createProfileStore(directory,{scopedOwner:owner,current:()=>active});
 const message:ProtocolIncomingMessage={scope:{adapter:'qqbot',instance:'fixture',platform:'qq',account:'fixture-app'},conversation:{kind,transportKind:kind==='group'?'group':'c2c',id:'fixture-conversation'},actor:'opaque-'+label,messageId:'fixture-message',parts:[]};
 const scope=issueScopedBusinessIdentity({realmKey:'c'.repeat(64),principal,conversationKey:protocolConversationKey(message),protocolActor:message.actor,authRevision:'fixture-1',permissions,store,dataRoot,storageOwnerKey:owner,current:()=>active,signal:lifecycle.signal});
 const context={profileOwner:scope,protocolMessage:message,message_type:kind,isMaster:false,isBotMaster:()=>false,normalizedMessage:'',reply:async()=>true} as unknown as MessageFallbackContext;
 return {root,directory,dataRoot,owner,scope,context,lifecycle,revoke(){active=false;lifecycle.abort();},async close(){lifecycle.abort();await rm(root,{recursive:true,force:true});}};
}
test('opaque Planet gacha keeps confirmation, actual archive and all four rendered pages inside its identity namespace',async()=>{
 const f=await fixture(),other=await fixture('b');let sessions=0;const totals:number[]=[];
 const command=createPlanetGachaCommands(undefined,f.lifecycle.signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{
  profileScope:f.scope,readCatalog:async()=>pools,readHistory:async(_a,_r,ids,o)=>{await o.verify();sessions++;return ids.map(poolId=>({poolId,records:[]}));},
  render:async m=>{totals.push(m.total);return png;},renderMaterials:async()=>png,
 });
 try{
  expect(f.context.user_id).toBeUndefined();
  expect(await command.fallback!('#星布谷地更新抽卡记录',f.context)).toContain('退出');expect(sessions).toBe(0);
  await expect(command.fallback!('#星布谷地确认更新抽卡记录',other.context)).rejects.toMatchObject({name:'AbortError'});expect(sessions).toBe(0);
  const reply=await command.fallback!('#星布谷地确认更新抽卡记录',f.context);
  expect(reply).toMatchObject({type:'forward'});expect((reply as unknown as {nodes:unknown[]}).nodes).toHaveLength(4);expect(totals).toEqual([0,0,0]);expect(sessions).toBe(1);
  const store=createPlanetGachaStore(join(f.dataRoot,'planet'),{ownerKey:f.owner});try{expect(store.read(f.owner,1,'123')?.history).toHaveLength(6);expect(()=>store.read(other.owner,1,'123')).toThrow();}finally{store.close();}
  expect(await readdir(f.root)).toEqual(expect.arrayContaining(['profiles','business']));
 }finally{command.dispose();await f.close();await other.close();}
});
test('opaque redemption uses isolated persistent success deduplication without numeric actor or real code submission',async()=>{
 const f=await fixture();let writes=0;
 const transport=async(url:URL)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:0,data:{}});}return Response.json({retcode:0,data:{list:[role]}});};
 try{
  const first=createPlanetRedeemCommand(undefined,f.lifecycle.signal,transport,{profileScope:f.scope});
  expect(await first('#星布谷地兑换 SYNTHETIC_ONLY',f.context)).toContain('成功');expect(writes).toBe(1);
  const reopened=createPlanetRedeemCommand(undefined,f.lifecycle.signal,transport,{profileScope:f.scope});
  expect(await reopened('#星布谷地兑换 SYNTHETIC_ONLY',f.context)).toContain('请勿重复');expect(writes).toBe(1);
  expect(await Bun.file(join(f.dataRoot,'planet/redeem-ledger.json')).exists()).toBe(true);
 }finally{await f.close();}
});
test('opaque community personal binding and posts retain owned role and scoped state; QQ administration is never inherited',async()=>{
 const f=await fixture();const bodies:unknown[]=[];let transportCalls=0;
 const community=createCommunityCommands({signal:f.lifecycle.signal,profileScope:f.scope,
  hoyoTransport:async()=>Response.json({retcode:0,data:{list:[role]}}),transport:async(_url,init)=>{transportCalls++;bodies.push(JSON.parse(String(init.body)));return Response.json({success:true,data:{}});},
 });
 try{
  expect(await community.fallback!('p星空码 STAR01',f.context)).toContain('保存');
  expect(await community.fallback!('p商店 发布 苹果',f.context)).toContain('提交');expect(transportCalls).toBe(1);
  expect(bodies[0]).toMatchObject({starCode:'STAR01',authorUid:role.game_uid});expect(JSON.stringify(bodies)).not.toContain('cookie_token');
  const db=createCommunityState(join(f.dataRoot,'planet'));try{expect(db.code(f.owner,1,role.game_uid)).toBe('STAR01');expect(db.code('42',1,role.game_uid)).toBeUndefined();}finally{db.close();}
  expect(await community.fallback!('p提醒 开资讯',f.context)).toContain('群');
 }finally{community.dispose();await f.close();}
});
test('revocation during official record fetch prevents rendering and revocation during gacha read prevents archive persistence',async()=>{
 const f=await fixture();let rendering=0;
 const record=planetCommands(undefined,f.lifecycle.signal,async()=>{f.revoke();return Response.json({retcode:0,data:{list:[role]}});},{profileScope:f.scope,render:async()=>{rendering++;return png;}});
 try{expect(await record.fallback!('#星布谷地资料',f.context)).toBeUndefined();expect(rendering).toBe(0);}finally{await f.close();}
 const g=await fixture();const command=createPlanetGachaCommands(undefined,g.lifecycle.signal,async()=>Response.json({retcode:0,data:{list:[role]}}),{profileScope:g.scope,readCatalog:async()=>pools,readHistory:async(_a,_r,ids)=>{g.revoke();return ids.map(poolId=>({poolId,records:[]}));},render:async()=>{rendering++;return png;},renderMaterials:async()=>png});
 try{await command.fallback!('#星布谷地更新抽卡记录',g.context);expect(await command.fallback!('#星布谷地确认更新抽卡记录',g.context)).toBeUndefined();expect(await Bun.file(join(g.dataRoot,'planet/gacha.sqlite')).exists()).toBe(false);expect(rendering).toBe(0);}finally{command.dispose();await g.close();}
});

test('module public and personal routes require the issued current capability and preserve code/catalog dispatch', async () => {
 const f=await fixture(),other=await fixture('b');const module=createModule({signal:f.lifecycle.signal,profileScope:f.scope,hoyoTransport:async()=>Response.json({success:true,data:[]})});
 try {
  expect(await module.fallback!('&帮助',f.context)).toContain('https://www.lotusshared.cn/yunzai/');
  expect(await module.fallback!('&兑换码',f.context)).toBeDefined();
  expect(await module.fallback!('&不相关',f.context)).toBeUndefined();
  await expect(module.fallback!('&兑换码',other.context)).rejects.toMatchObject({name:'AbortError'});
  f.revoke();await expect(module.fallback!('&帮助',f.context)).rejects.toMatchObject({name:'AbortError'});
 } finally {module.dispose();await f.close();await other.close();}
});
test('ranking accepts official NT attachment domain while rejecting lookalike or non-HTTPS URLs before transport',async()=>{
 const calls:string[]=[];const api=createCommunityApi(async(url)=>{calls.push(url.hostname);if(url.hostname==='multimedia.nt.qq.com.cn')return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/png'}});return Response.json({success:true,data:{url:'https://example.org/public.png'}});});
 const signal=new AbortController().signal;
 await api.submitRanking({uid:'fixture'},'https://multimedia.nt.qq.com.cn/download/fixture',signal);
 expect(calls).toHaveLength(3);
 for(const image of ['https://multimedia.nt.qq.com.cn.evil.invalid/x','http://multimedia.nt.qq.com.cn/x','https://localhost/x'])await expect(api.submitRanking({},image,signal)).rejects.toThrow('community-image');
 expect(calls).toHaveLength(3);
});
test('opaque community write routes resolve each author from the scoped role and never use numeric QQ ownership',async()=>{
 const f=await fixture();const paths:string[]=[];const bodies:Record<string,unknown>[]=[];
 const community=createCommunityCommands({signal:f.lifecycle.signal,profileScope:f.scope,
  hoyoTransport:async()=>Response.json({retcode:0,data:{list:[role]}}),
  transport:async(url,init)=>{if(init.method!=='POST')return Response.json({success:true,data:['苹果']});paths.push(url.pathname);bodies.push(JSON.parse(String(init.body)));return Response.json({success:true,data:{}});},
 });
 try {
  await community.fallback!('p星空码 STAR01',f.context);
  for(const input of ['p寄售 发布 苹果 3 120','p求购 发布 苹果 2','p组队 发布 钓鱼 同行 4 2026-12-12T12:00:00+08:00','p组队 加入 12','p菜价 发布 10','p邀请码 ABCD1234'])expect(String(await community.fallback!(input,f.context))).toContain('提交');
  expect(paths).toEqual(['/api/shop/consignment/items','/api/shop/wanted/items','/api/team-up','/api/team-up/12/join','/api/tickets','/api/invites']);
  expect(bodies[0]).toMatchObject({authorUid:role.game_uid,starCode:'STAR01',count:3,price:120});
  expect(bodies[1]).toMatchObject({authorUid:role.game_uid,count:2});expect(bodies[2]).toMatchObject({uid:role.game_uid,maxPlayers:4});expect(bodies[3]).toMatchObject({uid:role.game_uid});
  expect(bodies[4]).toMatchObject({authorUid:role.game_uid});expect(bodies[5]).toMatchObject({code:'ABCD1234',author_name:'fixture'});
 }finally {community.dispose();await f.close();}
});

test('opaque community reminders require typed permission and successful durable subscription, resume after recreation, deduplicate and stop on unsubscribe',async()=>{
 const f=await fixture('a',['game-settings'],'group'),denied=await fixture('b',[],'group');const enabledAt=Date.parse('2026-12-10T01:00:00Z');let subscribeWorks=false;const subscriptions:unknown[]=[];const delivered:string[]=[];
 const delivery={available:true,subscribe:async(task:unknown)=>{subscriptions.push(task);return subscribeWorks;},unsubscribe:async(key:string)=>key==='planet:community:news'};
 const context={...f.context,message_type:'group',protocolDelivery:delivery} as MessageFallbackContext;
 const options={signal:f.lifecycle.signal,profileScope:f.scope,now:()=>enabledAt,transport:async()=>Response.json({retcode:0,data:{list:[{post:{post_id:'12',subject:'new fixture',created_at:enabledAt/1000+1}},{post:{post_id:'11',subject:'old fixture',created_at:enabledAt/1000-1}}]}})};
 let community=createCommunityCommands(options);
 try{
  const deniedModule=createCommunityCommands({...options,signal:denied.lifecycle.signal,profileScope:denied.scope});try{expect(String(await deniedModule.fallback!('p提醒 开资讯',{...denied.context,protocolDelivery:delivery}))).toContain('管理员');expect(subscriptions).toHaveLength(0);}finally{deniedModule.dispose();}
  expect(String(await community.fallback!('p提醒 开资讯',context))).not.toContain('已开启');
  expect(String(await community.fallback!('p提醒',context))).toContain('关闭');subscribeWorks=true;
  expect(String(await community.fallback!('p提醒 开资讯',context))).toContain('开启');
  expect(subscriptions.at(-1)).toMatchObject({key:'planet:community:news',scope:'conversation-singleton',type:'planet.community-reminder',intervalMs:60000,payload:{kind:'news',enabledAt}});
  community.dispose();community=createCommunityCommands(options);
  const task={payload:{kind:'news',enabledAt},signal:new AbortController().signal,notify:async(message:unknown)=>{delivered.push(String(message));return {protocol:'qqbot',messageIds:[]} as never;}};
  await community.protocolTasks!['planet.community-reminder']!(task);await community.protocolTasks!['planet.community-reminder']!(task);
  expect(delivered).toHaveLength(1);expect(delivered[0]).toContain('new fixture');expect(delivered[0]).not.toContain('old fixture');
  expect(String(await community.fallback!('p提醒 关资讯',context))).toContain('关闭');
  await community.protocolTasks!['planet.community-reminder']!(task);expect(delivered).toHaveLength(1);
  f.revoke();await community.protocolTasks!['planet.community-reminder']!(task);expect(delivered).toHaveLength(1);
 }finally{community.dispose();await f.close();await denied.close();}
});

test('scoped module verifies the protocol actor and full conversation before public or private business',async()=>{
 const f=await fixture();let network=0;const module=createModule({signal:f.lifecycle.signal,profileScope:f.scope,hoyoTransport:async()=>{network++;return Response.json({retcode:0,data:{list:[role]}});}});
 try{
  expect(await module.fallback!('&帮助',f.context)).toContain('https://www.lotusshared.cn/yunzai/');
  const message=f.context.protocolMessage!;
  for(const protocolMessage of [{...message,actor:'other-actor'},{...message,conversation:{...message.conversation,id:'other-conversation'}},{...message,scope:{...message.scope,account:'other-app'}}]){
   const context={...f.context,protocolMessage};
   await expect(module.fallback!('&帮助',context)).rejects.toMatchObject({name:'AbortError'});
   await expect(module.fallback!('&兑换 SYNTHETIC_ONLY',context)).rejects.toMatchObject({name:'AbortError'});
  }
  expect(network).toBe(0);
  // Internal trusted factories may omit the protocol projection; public gateway events always include it.
  const {protocolMessage:_,...internal}=f.context;expect(await module.fallback!('&帮助',internal as MessageFallbackContext)).toContain('https://www.lotusshared.cn/yunzai/');
 }finally{module.dispose();await f.close();}
});

test('real durable runtime gives same-group reminders one authorized owner without sharing private state or replaying unknown delivery',async()=>{
 const a=await fixture('a',['game-settings'],'group'),b=await fixture('b',['game-settings'],'group');
 const epoch=Date.parse('2026-12-10T01:00:00Z');let clock=epoch,allowB=false,writes=0;
 const make=(f:typeof a)=>createCommunityCommands({signal:f.lifecycle.signal,profileScope:f.scope,now:()=>epoch,transport:async()=>Response.json({retcode:0,data:{list:[{post:{post_id:'12',subject:'same new fixture',created_at:epoch/1000+1}}]}})});
 const modules=new Map([[a.scope.protocolActor,make(a)],[b.scope.protocolActor,make(b)]]);
 const runtime=createQqBotTaskRuntime({directory:join(a.root,'tasks'),signal:a.lifecycle.signal,clock:()=>clock,
  resolveScope:async(origin)=>origin.actor===a.scope.protocolActor?a.scope:b.scope,
  authorizeConversationTask:async(origin)=>origin.actor!==b.scope.protocolActor||allowB,
  worker:(scope,type)=>modules.get(scope.protocolActor)?.protocolTasks?.[type],send:async()=>{writes++;return {status:'unknown'};},
 });
 const bind=(f:typeof a)=>({...f.context,protocolDelivery:runtime.bind(f.context.protocolMessage!,f.scope,{createProactiveTarget:()=>({scope:f.context.protocolMessage!.scope,conversation:f.context.protocolMessage!.conversation,token:'x'.repeat(43)})})});
 try{
  await runtime.ready;expect(String(await modules.get(a.scope.protocolActor)!.fallback!('p提醒 开资讯',bind(a)))).toContain('开启');clock+=60000;await runtime.tick();expect(writes).toBe(1);
  expect(String(await modules.get(b.scope.protocolActor)!.fallback!('p提醒 开资讯',bind(b)))).not.toContain('已开启');
  expect(await readdir(join(a.root,'tasks'))).toHaveLength(1);
  allowB=true;expect(String(await modules.get(b.scope.protocolActor)!.fallback!('p提醒 开资讯',bind(b)))).toContain('开启');
  const jobNames=await readdir(join(a.root,'tasks'));expect(jobNames).toHaveLength(1);const job=await Bun.file(join(a.root,'tasks',jobNames[0]!)).json();expect(job.owner).toBe(b.owner);expect(job.scope).toBe('conversation-singleton');
  const stateA=createCommunityState(join(a.dataRoot,'planet')),stateB=createCommunityState(join(b.dataRoot,'planet'));
  try{expect(stateA.scopedSent(a.scope.conversationKey,'news','12')).toBe(true);expect(stateB.scopedSent(b.scope.conversationKey,'news','12')).toBe(false);stateA.setCode(a.owner,1,role.game_uid,'ONLY_A');expect(stateB.code(a.owner,1,role.game_uid)).toBeUndefined();}finally{stateA.close();stateB.close();}
  clock+=60000;await runtime.tick();expect(writes).toBe(1);
  expect(String(await modules.get(b.scope.protocolActor)!.fallback!('p提醒 关资讯',bind(b)))).toContain('关闭');expect(await readdir(join(a.root,'tasks'))).toHaveLength(0);
 }finally{await runtime.close();for(const module of modules.values())module.dispose();await a.close();await b.close();}
});

test('legacy numeric record delegation keeps its existing identity while opaque messages cannot fall back to numeric ownership',async()=>{
 const f=await fixture();try{
  const legacy=createPlanetBusinessAccess(f.directory,f.lifecycle.signal);
  expect(legacy.identity({user_id:42,isDelegated:true})!.owner).toBe('42');
  expect(()=>legacy.identity({user_id:42,protocolMessage:f.context.protocolMessage})).toThrow('planet-business-scope-required');
  const scoped=createPlanetBusinessAccess(undefined,f.lifecycle.signal,f.scope);
  expect(()=>scoped.identity({...f.context,isDelegated:true})).toThrow('planet-business-delegation-invalid');
 }finally{await f.close();}
});
