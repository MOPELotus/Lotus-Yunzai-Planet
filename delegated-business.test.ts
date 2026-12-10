import {test,expect} from 'bun:test';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createQqBotProfileCommands,qqBotProfilePrincipal} from '../../lib/adapters/qqbot-profiles.ts';
import {createQqBotExecute,matchesQqBotDelegatedExecution} from '../../lib/adapters/qqbot-execute.ts';
import {createQqBotBusinessRuntime} from '../../lib/adapters/qqbot-business-runtime.ts';
import type {MessageEvent} from '../../lib/messages.ts';
import type {ProtocolIncomingMessage,ProtocolReplyPart} from '../../lib/adapters/optional-protocol.ts';
import type {MessageFallbackContext} from '../../lib/commands.ts';
import {planetCommands} from './record-commands.ts';import {createPlanetGachaCommands} from './gacha-commands.ts';import {createPlanetGachaStore} from './gacha-store.ts';
import type {PngRender} from '@lotus-yunzai/skia';
const origin=(actor:string,group=true):ProtocolIncomingMessage=>({scope:{adapter:'qqbot',instance:'main',account:'app'},actor,conversation:{kind:group?'group':'private',transportKind:group?'group':'c2c',id:group?'group':actor},messageId:'event',parts:[]});
const png={png:Buffer.from('fixture'),engine:{renderer:'GPU',device:'fixture'}} as PngRender;
async function setup(){
 const root=await mkdtemp(join(tmpdir(),'planet-execute-')),stop=new AbortController(),signal=stop.signal;
 const manager=createQqBotProfileCommands({directory:join(root,'profiles'),permissions:m=>m.actor==='a'?['host-maintenance']:[]});
 const out:string[]=[],replies:unknown[]=[],seen:MessageFallbackContext[]=[],rendered:string[]=[];let count=0,sessions=0,unapproved=false;let renderHook=async()=>{};
 for(const actor of ['a','b']){
  const cap=(await manager.resolveProfileScope(origin(actor,false),signal))!,uid=actor==='a'?'100000001':'100000002';
  await cap.store.saveLogin(await cap.store.openLoginSlot(cap.owner),{stuid:'12345',stoken:'mock-stoken',mid:'mock-mid',credentials:{cookie:'account_id=12345;cookie_token=mock;ltoken=mock',stokenCookie:'stuid=12345;stoken=mock-stoken',ltoken:'mock'},roles:{gs:[],sr:[],zzz:[]}});
  const account=await cap.store.accountContext(cap.owner,1);await cap.store.syncPlanetCheckinDefaults(cap.owner,1,account.revision,[{uid,region:'prod_gf_cn',gameBiz:'hyg_cn',nickname:actor,chosen:true}],signal);
  const file=join(cap.dataRoot,cap.owner+'.yaml'),document=Bun.YAML.parse(await readFile(file,'utf8')) as {device:{fp?:string}};document.device.fp='fixture-fp';await writeFile(file,Bun.YAML.stringify(document));
  const archive=createPlanetGachaStore(join(cap.dataRoot,'planet'),{ownerKey:cap.owner});try{archive.save({qq:cap.owner,profileId:1,accountId:'12345',uid,region:'prod_gf_cn'},[{activityId:300001,poolId:10001,name:'fixture',rules:'fixture',items:[]}],[{poolId:10001,records:[]}],1);}finally{archive.close();}
  const send=async(parts:readonly ProtocolReplyPart[])=>{out.push(JSON.stringify(parts));return {status:'accepted' as const};};
  await manager(origin(actor,false),'#关联档案',signal,send);const code=out.at(-1)!.match(/[a-f0-9]{32}/u)![0];await manager(origin(actor),`#关联档案 ${code}`,signal,send);await manager(origin(actor,false),`#确认关联 ${code}`,signal,send);await manager(origin(actor,false),`#确认关联 ${code}`,signal,send);
 }
 const event=(actor:string,cmd:string,target?:string):MessageEvent=>({msg:cmd,raw_message:cmd,message:cmd,post_type:'message',message_type:'group',isGroup:true,isPrivate:false,isMaster:false,protocolMessage:{...origin(actor),messageId:String(++count),parts:target?[{type:'text',text:cmd.slice(0,cmd.indexOf('--'))},{type:'mention',id:target},{type:'text',text:cmd.slice(cmd.indexOf('--'))}]:[{type:'text',text:cmd}]},reply:async reply=>{replies.push(reply);return true;}});
 let runtime:ReturnType<typeof createQqBotBusinessRuntime>;
 const controller=createQqBotExecute({signal,lockFile:async()=>({close(){}}),resolveScope:manager.resolveProfileScope,readMembers:async()=>({members:[{actor:'a'},{actor:'b'}],complete:true}),dispatch:(cmd,event,lease,bind)=>runtime.handleDelegated(cmd,event,lease,bind)});
 runtime=createQqBotBusinessRuntime({signal,resolveScope:manager.resolveProfileScope,lockFile:async()=>({close(){}}),execute:controller,enabled:{common:false,genshin:false,starrail:false,zzz:false,planet:true},moduleFactories:{execute:()=>controller.createModule()},transport:async(url)=>{
  if(url.pathname.includes('getUserGameRoles'))return Response.json({retcode:0,data:{list:[{game_biz:'hyg_cn',game_uid:unapproved?'999999999':'100000002',region:'prod_gf_cn',nickname:'b',is_chosen:true}]}});
  if(url.pathname.endsWith('/index'))return Response.json({retcode:0,data:{codex:{codex_score:42,total_progress:{cur:1,total:10,percent:10},list:[]},achievement:{most_recent_score:0}}});
  if(url.pathname.endsWith('/basicInfo'))return Response.json({retcode:0,data:{nickname:'b',region:'prod_gf_cn',main_land_name:'fixture',galaxy_name:'fixture',planet_tree_level:1,cumulative_login_days:1,is_online:false}});
  if(url.pathname.endsWith('/basic'))return Response.json({retcode:0,data:{nap_list:[]}});
  if(url.pathname.includes('getGameRecordCard'))return Response.json({retcode:0,data:{list:[]}});
  throw Error('no live network '+url.pathname);
 },factories:{planet:args=>{
  const records=planetCommands(undefined,args.signal,args.hoyoTransport,{profileScope:args.profileScope,render:async(record)=>{rendered.push(record.uid);await renderHook();return png;}});
  const gacha=createPlanetGachaCommands(undefined,args.signal,args.hoyoTransport,{profileScope:args.profileScope,readHistory:async()=>{sessions++;throw Error('game session forbidden');},render:async()=>png,renderMaterials:async()=>png});
  return {name:'@lotus-yunzai/planet',commands:{},dispose:gacha.dispose,async fallback(msg,context){seen.push(context);return await records.fallback!(msg,context)??await gacha.fallback!(msg,context);}};
 }}});
 const run=async(command:string)=>{const req=`#代 间隔=0 -- ${command}`;await runtime.handle(req,event('a',req,'b'));const code=[...replies.map(String).join('\n').matchAll(/#确认代操作 ([a-f0-9]{32})/gu)].at(-1)?.[1];if(code){await runtime.handle(`#确认代操作 ${code}`,event('b',`#确认代操作 ${code}`));await runtime.handle(req,event('a',req,'b'));}return code;};
 return {root,manager,signal,runtime,replies,seen,rendered,event,run,sessions:()=>sessions,setUnapproved(){unapproved=true;},setRenderHook(fn:()=>Promise<void>){renderHook=fn;},async close(){controller.close();await runtime.close();await manager.close();stop.abort();await rm(root,{recursive:true,force:true});}};
}
test('consented typed execution reaches real Planet record and local gacha factories using target-owned roles, never opening a game session',async()=>{
 const f=await setup();try{
  await f.run('&资料');expect(f.rendered).toEqual(['100000002']);const context=f.seen.find(c=>c.isDelegated)!;expect(context.protocolMessage!.actor).toBe('a');expect(context.profileOwner!.protocolActor).toBe('a');expect(context.user_id).toBeUndefined();expect(matchesQqBotDelegatedExecution(context)).toBe(true);
  await expect(context.profileOwner!.store.accountContext(context.profileOwner!.owner,2)).rejects.toThrow();
  expect(matchesQqBotDelegatedExecution({...context,normalizedMessage:'#星布谷地更新抽卡记录'})).toBe(false);
  const record=planetCommands(undefined,f.signal,async()=>{throw Error('forbidden');},{profileScope:context.profileOwner});
  await expect(record.fallback!('#星布谷地居民',context)).rejects.toMatchObject({name:'AbortError'});
  await expect(record.fallback!('#星布谷地资料',{...context,protocolDelegation:{} as never})).rejects.toMatchObject({name:'AbortError'});
  const direct=createPlanetGachaCommands(undefined,f.signal,async()=>{throw Error('forbidden');},{profileScope:context.profileOwner});
  try{expect(await direct.fallback!('#星布谷地更新抽卡记录',context)).toBeUndefined();expect(await direct.fallback!('#星布谷地抽卡记录',{...context,protocolDelegation:{} as never})).toBeUndefined();}finally{direct.dispose();}
  await f.run('&抽卡记录');expect(f.replies.filter(r=>typeof r==='object'&&r!==null&&'type'in r&&r.type==='image')).toHaveLength(2);expect(f.sessions()).toBe(0);
  const cap=(await f.manager.resolveProfileScope(origin('b',false),f.signal))!,archive=createPlanetGachaStore(join(cap.dataRoot,'planet'),{ownerKey:cap.owner});
  try{archive.save({qq:cap.owner,profileId:1,accountId:'12345',uid:'999999999',region:'prod_gf_cn'},[{activityId:300001,poolId:10001,name:'foreign',rules:'fixture',items:[]}],[{poolId:10001,records:[]}],2);}finally{archive.close();}
  await f.run('&抽卡记录');expect(f.replies.filter(r=>typeof r==='object'&&r!==null&&'type'in r&&r.type==='image')).toHaveLength(2);expect(f.sessions()).toBe(0);
 }finally{await f.close();}
},30000);
test('Planet delegated record refuses API roles outside the consented owned catalog and suppresses result after target revocation',async()=>{
 const f=await setup();try{f.setUnapproved();await f.run('#星布谷地资料');expect(f.rendered).toEqual([]);}finally{await f.close();}
 const g=await setup();try{g.setRenderHook(async()=>{await g.manager(origin('b',false),`#解除关联 ${qqBotProfilePrincipal(origin('b'))}`,g.signal,async()=>({status:'accepted'}));});await g.run('#星布谷地资料');expect(g.rendered).toEqual(['100000002']);expect(g.replies.some(r=>typeof r==='object'&&r!==null&&'type'in r&&r.type==='image')).toBe(false);}finally{await g.close();}
},30000);
