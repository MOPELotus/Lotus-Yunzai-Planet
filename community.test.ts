import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCommunityApi, officialInvite } from './community-api.ts';
import { createCommunityState } from './community-state.ts';
import { createCommunityCommands } from './community.ts';

test('community GET retries transient reads but writes never repeat',async()=>{
 let reads=0,writes=0;
 const api=createCommunityApi(async(_url,init)=>{if(init.method==='POST'){writes++;return new Response('down',{status:503});}reads++;return reads===1?new Response('down',{status:503}):Response.json({success:true,data:{items:[{id:7}]}});});
 expect(await api.get('/team-up',AbortSignal.timeout(3000))).toEqual({items:[{id:7}]});expect(reads).toBe(2);
 await expect(api.post('/team-up',{title:'fixture'},AbortSignal.timeout(1000))).rejects.toThrow();expect(writes).toBe(1);
});
test('community rejects false success, oversized payloads, redirects and untrusted invite URLs',async()=>{
 for(const response of [Response.json({success:false}),new Response('x',{headers:{'Content-Length':String(3*1024*1024)}}),new Response('no',{status:302})]){
  const api=createCommunityApi(async()=>response);await expect(api.get('/activities',AbortSignal.timeout(1000))).rejects.toThrow();
 }
 expect(officialInvite('ABCD1234')).toEqual({code:'ABCD1234',url:'https://planet.mihoyo.com/?shareCode=ABCD1234'});
 for(const url of ['https://evil.example/?shareCode=ABCD','http://act.mihoyo.com/?shareCode=ABCD','https://act.mihoyo.com.evil.example/?shareCode=ABCD','https://u:p@act.mihoyo.com/?shareCode=ABCD','https://act.mihoyo.com:8443/?shareCode=ABCD'])expect(officialInvite(url)).toBeUndefined();
 expect(officialInvite('https://act.mihoyo.com/planet/?m_code=ABCD')?.code).toBe('ABCD');
});
test('community state keys star codes by QQ, profile and actual game UID; subscriptions default off and persist',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-'));
 try{const state=createCommunityState(directory);expect(state.reminders()).toEqual([]);state.setCode('100',1,'1234567','STAR1');expect(state.code('100',1,'1234567')).toBe('STAR1');expect(state.code('100',2,'1234567')).toBeUndefined();expect(state.code('100',1,'7654321')).toBeUndefined();expect(state.code('101',1,'1234567')).toBeUndefined();state.setReminder(149,7,'news',true);state.mark(149,7,'news','post-1');state.close();const next=createCommunityState(directory);expect(next.reminders()).toEqual([{bot:149,group_id:7,kind:'news'}]);expect(next.sent(149,7,'news','post-1')).toBe(true);next.setReminder(149,7,'news',false);expect(next.reminders()).toEqual([]);next.close();}finally{await rm(directory,{recursive:true,force:true});}
});
test('community query uses real endpoint result and returns one requested trade card without mock data',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-')),abort=new AbortController();let path='';let captured:unknown;
 const module=createCommunityCommands({signal:abort.signal,directory,renderShop:async(model)=>{captured=model;return [{png:Buffer.from('fixture')}] as never;},transport:async(url)=>{path=url.pathname+url.search;return Response.json({success:true,data:{items:[{id:1,item_name:'苹果',star_code:'STAR1'},{id:2,item_name:'竹笋',star_code:'STAR2'}]}});}});
 try{const reply=await module.fallback!('p寄售',{user_id:100} as never);expect(path).toBe('/api/shop/consignment/items?limit=200');expect(reply).toBeDefined();expect(JSON.stringify(captured)).toContain('苹果');expect(JSON.stringify(captured)).toContain('竹笋');expect(await module.fallback!('#帮助',{} as never)).toBeUndefined();}finally{await module.dispose?.();abort.abort();await rm(directory,{recursive:true,force:true});}
});
test('community reminder changes require current group administrator; generic members cannot subscribe groups',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-')),abort=new AbortController(),module=createCommunityCommands({signal:abort.signal,directory});
 try{const context={user_id:100,self_id:149,group_id:7,isMaster:false};const denied=await module.fallback!('p提醒 开资讯',context as never);expect(String(denied)).toContain('管理员');const probe=createCommunityState(directory);expect(probe.reminders()).toEqual([]);probe.close();const accepted=await module.fallback!('p提醒 开资讯',{...context,member:{is_admin:true,is_owner:false}} as never);expect(String(accepted)).toContain('开启');expect(String(await module.fallback!('p提醒',context as never))).toContain('资讯');}finally{await module.dispose?.();abort.abort();await rm(directory,{recursive:true,force:true});}
});
test('community ranking refuses private image URLs before network requests',async()=>{
 let requests=0;const api=createCommunityApi(async()=>{requests++;return Response.json({});});
 await expect(api.submitRanking({},'http://127.0.0.1/private',AbortSignal.timeout(1000))).rejects.toThrow();expect(requests).toBe(0);
});

test('community rankings flatten grouped live API schema and expose species size and player',async()=>{
 const abort=new AbortController(),module=createCommunityCommands({signal:abort.signal,transport:async(url)=>{expect(url.pathname).toBe('/api/rankings/top');return Response.json({success:true,data:{groups:[{category:'鱼类',size:{items:[{id:1,creature_name:'草鱼',size:65.5,player_name:'Fixture'}]}}]}});}});
 try{const reply=await module.fallback!('p排行 草鱼',{} as never);expect(String(reply)).toContain('65.5');expect(String(reply)).toContain('草鱼');expect(String(reply)).toContain('Fixture');}finally{module.dispose();abort.abort();}
});
test('community reminder subscriptions isolate failed groups and deduplicate already attempted sends',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-')),abort=new AbortController(),sent:number[]=[];
 const state=createCommunityState(directory);state.setReminder(149,7,'news',true);state.setReminder(149,8,'news',true);state.setNewsSince(149,7,1000);state.setNewsSince(149,8,1000);state.close();
 const module=createCommunityCommands({signal:abort.signal,directory,transport:async()=>Response.json({retcode:0,data:{list:[{post:{post_id:'123',subject:'Fixture',created_at:2}}]}}),groups:{onlineBots:()=>[149],async listGroups(){return [];},async sendGroup(_bot,group){sent.push(group);if(group===7)throw Error('fixture disconnect');return 42;},async deleteMessage(){}}});
 try{await module.runReminders();await module.runReminders();expect(sent).toEqual([7,8]);}finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});
test('community publishing uses verified profile role, never forwards cookies, and preserves explicit quantity/price order',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-')),abort=new AbortController();
 const profileDirectory=join(directory,'users');await import('node:fs/promises').then(fs=>fs.mkdir(profileDirectory));
 await Bun.write(join(profileDirectory,'42.yaml'),Bun.YAML.stringify({version:1,user:{qq:'42'},profile:{id:1},enabled:false,account:{stuid:'67890',ltuid:'67890',mid:'fixture',stoken:'v2_fixture-stoken',cookie:'ltuid_v2=67890; cookie_token_v2=fixture-secret'},device:{id:'fixture-device',fp:'fixture-fp',bound:true}}));
 const bodies:unknown[]=[];
 const module=createCommunityCommands({signal:abort.signal,directory:join(directory,'state'),profileDirectory,hoyoTransport:async()=>Response.json({retcode:0,data:{list:[{game_biz:'hyg_cn',game_uid:'100000042',region:'prod_gf_cn',nickname:'Fixture'}]}}),transport:async(_url,init)=>{bodies.push(JSON.parse(String(init.body)));expect(new Headers(init.headers).has('Cookie')).toBe(false);return Response.json({success:true,data:{id:1}});}});
 try{
  expect(String(await module.fallback!('p星空码 STAR42',{user_id:42} as never))).toContain('保存');
  expect(String(await module.fallback!('p寄售 发布 苹果 3 120',{user_id:42} as never))).toContain('已提交');
  expect(bodies).toEqual([{starCode:'STAR42',authorUid:'100000042',authorName:'Fixture',itemName:'苹果',count:3,price:120}]);expect(JSON.stringify(bodies)).not.toContain('secret');
 }finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});

test('symbol prefixes route community queries and help without consuming other games', async () => {
 const directory=await mkdtemp(join(tmpdir(),'planet-community-symbol-')),abort=new AbortController();let reads=0;let captured:unknown;
 const module=createCommunityCommands({signal:abort.signal,directory,renderShop:async(model)=>{captured=model;return [{png:Buffer.from('fixture')}] as never;},transport:async()=>{reads++;return Response.json({success:true,data:{items:[{id:1,item_name:'苹果'}]}});}});
 try {
  for(const input of ['&寄售','＆寄售','#星布寄售']) {const reply=await module.fallback!(input,{user_id:100} as never);expect(reply).toBeDefined();expect(JSON.stringify(captured)).toContain('苹果');}
  expect(reads).toBe(3);
  expect(await module.fallback!('&社区帮助',{} as never)).toBe('点击查看帮助：\nhttps://www.lotusshared.cn/yunzai/');
  for(const input of ['AT&T寄售','*寄售','%寄售','普通文字＆寄售','&&寄售']) expect(await module.fallback!(input,{} as never)).toBeUndefined();
  expect(reads).toBe(3);
 } finally {abort.abort();await module.dispose?.();await rm(directory,{recursive:true,force:true});}
});

test('shop routes default and detail pagination to one image with camelCase API fields',async()=>{
 const abort=new AbortController();const models:unknown[]=[];const module=createCommunityCommands({signal:abort.signal,transport:async()=>Response.json({success:true,data:{items:Array.from({length:7},(_,i)=>({itemName:'item'+i,starCode:'STAR'+i}))}}),renderShop:async(model)=>{models.push(model);return [{png:Buffer.from('fixture')}] as never;}});
 try{const result=await module.fallback!('&商店 详细 2',{} as never);expect(result).toBeDefined();expect(models).toHaveLength(1);expect((models[0] as {entries:unknown[]}).entries).toHaveLength(3);}finally{module.dispose();abort.abort();}
});

test('team joining needs a verified role but no star code, batch shop isolates item errors',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-batch-')),abort=new AbortController(),profileDirectory=join(directory,'users');await import('node:fs/promises').then(fs=>fs.mkdir(profileDirectory));
 await Bun.write(join(profileDirectory,'42.yaml'),Bun.YAML.stringify({version:1,user:{qq:'42'},profile:{id:1},enabled:false,account:{stuid:'67890',ltuid:'67890',mid:'fixture',stoken:'v2_fixture-stoken',cookie:'ltuid_v2=67890; cookie_token_v2=fixture'},device:{id:'fixture-device',fp:'fixture-fp',bound:true}}));
 const requests:{path:string,body:Record<string,unknown>}[]=[];const module=createCommunityCommands({signal:abort.signal,directory:join(directory,'state'),profileDirectory,hoyoTransport:async()=>Response.json({retcode:0,data:{list:[{game_biz:'hyg_cn',game_uid:'100000042',region:'prod_gf_cn',nickname:'Fixture'}]}}),transport:async(url,init)=>{const body=JSON.parse(String(init.body));requests.push({path:url.pathname,body});if(body.itemName==='bad')throw Error('fixture');return Response.json({success:true,data:{id:1}});}});
 try{
  expect(String(await module.fallback!('&组队 加入 12',{user_id:42} as never))).toContain('已提交');expect(requests[0]!.body).toEqual({uid:'100000042',nickname:'Fixture'});
  await module.fallback!('&星空码 STAR42',{user_id:42} as never);
  const reply=String(await module.fallback!('&商店 发布 apple bad pear apple',{user_id:42} as never));expect(requests.slice(1).map(r=>r.body.itemName)).toEqual(['apple','bad','pear']);expect(reply).toContain('apple');expect(reply).toContain('bad');expect(reply).toContain('pear');
 }finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});


test('news queries share three-item deduplicated default across official hot guide and combined commands',async()=>{
 const abort=new AbortController(),module=createCommunityCommands({signal:abort.signal,transport:async()=>Response.json({retcode:0,data:{list:Array.from({length:5},(_,i)=>({post:{post_id:String(i),subject:'Fixture'+i}}))}})});
 try{for(const command of ['&公告','&热帖','&攻略帖','&资讯']){const reply=await module.fallback!(command,{} as never);if(!reply||typeof reply!=='object'||!('type' in reply)||reply.type!=='forward')throw Error('expected news forward reply');expect(reply.nodes).toHaveLength(3);}}finally{module.dispose();abort.abort();}
});
test('news subscription baseline persists across restart, excludes pre-subscription posts and isolates groups',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-news-since-'));let now=10_000;const sent:{group:number,text:unknown}[]=[];
 const groups={onlineBots:()=>[149],async listGroups(){return [];},async sendGroup(_bot:number,group:number,text:unknown){sent.push({group,text});return 42;},async deleteMessage(){}};
 let posts=[{post:{post_id:'old',subject:'Old',created_at:9}}];
 const create=()=>{const abort=new AbortController();return {abort,module:createCommunityCommands({signal:abort.signal,directory,now:()=>now,groups,transport:async()=>Response.json({retcode:0,data:{list:posts}})})};};
 const context=(group:number)=>({user_id:100,self_id:149,group_id:group,isMaster:true});let current=create();
 try{
  await current.module.fallback!('&提醒 开资讯',context(7) as never);now=20_000;posts.push({post:{post_id:'between',subject:'Between',created_at:15}});
  await current.module.fallback!('&提醒 开资讯',context(8) as never);await current.module.runReminders();expect(sent.map(x=>x.group)).toEqual([7]);
  current.module.dispose();current.abort.abort();current=create();await current.module.runReminders();expect(sent).toHaveLength(1);
  posts.push({post:{post_id:'new',subject:'New',created_at:21}});await current.module.runReminders();expect(sent.map(x=>x.group)).toEqual([7,7,8]);
  await current.module.fallback!('&提醒 关资讯',context(7) as never);now=30_000;await current.module.fallback!('&提醒 开资讯',context(7) as never);
  posts.push({post:{post_id:'off-gap',subject:'OffGap',created_at:25}});await current.module.runReminders();expect(sent.map(x=>x.group)).toEqual([7,7,8,8]);
 }finally{current.module.dispose();current.abort.abort();await rm(directory,{recursive:true,force:true});}
});
test('legacy news subscriptions initialize baseline silently and missing publish timestamps are not pushed',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-news-legacy-')),abort=new AbortController();const state=createCommunityState(directory);state.setReminder(149,7,'news',true);state.close();const sent:unknown[]=[];let posts=[{post:{post_id:'old',subject:'Old',created_at:9}}];
 const module=createCommunityCommands({signal:abort.signal,directory,now:()=>10_000,transport:async()=>Response.json({retcode:0,data:{list:posts}}),groups:{onlineBots:()=>[149],async listGroups(){return [];},async sendGroup(_bot,_group,text){sent.push(text);return 42;},async deleteMessage(){}}});
 try{await module.runReminders();expect(sent).toEqual([]);posts.push({post:{post_id:'unknown',subject:'Unknown'}} as never);await module.runReminders();expect(sent).toEqual([]);posts.push({post:{post_id:'fresh',subject:'Fresh',created_at:11}});await module.runReminders();expect(sent).toHaveLength(1);}finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});

test('news watermark survives general sent pruning and accepts distinct posts in the same second',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-news-prune-')),abort=new AbortController();const state=createCommunityState(directory);state.setReminder(149,7,'news',true);state.setNewsSince(149,7,1000);state.close();let posts=[{post:{post_id:'one',subject:'One',created_at:2}}];const sent:unknown[]=[];
 const module=createCommunityCommands({signal:abort.signal,directory,transport:async()=>Response.json({retcode:0,data:{list:posts}}),groups:{onlineBots:()=>[149],async listGroups(){return [];},async sendGroup(_bot,_group,text){sent.push(text);return 42;},async deleteMessage(){}}});
 try{await module.runReminders();expect(sent).toHaveLength(1);const {Database}=await import('bun:sqlite');const bulk=new Database(join(directory,'community.sqlite'));bulk.exec("WITH RECURSIVE seq(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM seq WHERE x<10009) INSERT INTO sent SELECT 149,8,'activity',CAST(x AS TEXT) FROM seq");bulk.close();const prune=createCommunityState(directory);prune.prune();expect(prune.sent(149,7,'news','one')).toBe(false);prune.close();await module.runReminders();expect(sent).toHaveLength(1);posts.push({post:{post_id:'two',subject:'Two',created_at:2}});await module.runReminders();expect(sent).toHaveLength(2);}finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});

test('community identity and star code follow selected owned UID without fallback to official chosen',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'planet-community-selected-')),abort=new AbortController(),profileDirectory=join(directory,'users');
 await import('node:fs/promises').then(fs=>fs.mkdir(profileDirectory));
 await Bun.write(join(profileDirectory,'42.yaml'),Bun.YAML.stringify({user:{qq:'42'},profile:{id:1},account:{stuid:'67890',ltuid:'67890',stoken:'fixture',cookie:'ltuid=67890; cookie_token=fixture',current_uid:{hyg:'100000043'}}}));
 let owned=true;const bodies:Record<string,unknown>[]=[];
 const module=createCommunityCommands({signal:abort.signal,directory:join(directory,'state'),profileDirectory,hoyoTransport:async()=>Response.json({retcode:0,data:{list:[{game_biz:'hyg_cn',game_uid:'100000042',region:'prod_gf_cn',is_chosen:true,nickname:'Other'},...(owned?[{game_biz:'hyg_cn',game_uid:'100000043',region:'prod_gf_cn',nickname:'Selected'}]:[])]}}),transport:async(_url,init)=>{bodies.push(JSON.parse(String(init.body)));return Response.json({success:true,data:{id:1}});}});
 try{
  await module.fallback!('p星空码 SELCODE1',{user_id:42} as never);
  await module.fallback!('p商店 发布 苹果',{user_id:42} as never);
  expect(bodies).toEqual([{starCode:'SELCODE1',authorUid:'100000043',authorName:'Selected',itemName:'苹果'}]);
  owned=false;await module.fallback!('p商店 发布 竹笋',{user_id:42} as never);expect(bodies).toHaveLength(1);
 }finally{module.dispose();abort.abort();await rm(directory,{recursive:true,force:true});}
});
