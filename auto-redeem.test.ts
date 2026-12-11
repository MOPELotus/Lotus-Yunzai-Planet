import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProfileStore } from '@lotus-yunzai/account';
import { createPlanetAutoRedeemRunner } from './auto-redeem.ts';
import { getDefaultCaptchaSolver, setDefaultCaptchaSolver } from '../../packages/hoyo-client/captcha.ts';
import { createManualRedeemLedger } from '../../lib/redeem-code-runner.ts';
const role = { game_uid: '100000042', region: 'prod_gf_cn', game_biz: 'hyg_cn', is_chosen: true, nickname: 'fixture', level: '1' };
const codes = () => [{code:'CODE_ONE',source:'https://www.miyoushe.com/planet/article/1'}, {code:'CODE_TWO',source:'https://www.miyoushe.com/planet/article/1'}];
async function fixture(run: (env: { profiles: Parameters<typeof createPlanetAutoRedeemRunner>[0]; journal: string; profileFile: string; setEnabled: (on:boolean)=>void; }) => Promise<void>) {
 const root=await mkdtemp(join(tmpdir(),'planet-auto-redeem-')),directory=join(root,'users');await mkdir(directory);
 await Bun.write(join(directory,'42.yaml'),Bun.YAML.stringify({user:{qq:'42'},profile:{id:1},account:{ltuid:'123',stuid:'123',stoken:'fixture',stoken_cookie:'stuid=123; stoken=fixture',cookie:'account_id=123; ltuid=123; cookie_token=fixture'}}));
 const store=createProfileStore(directory);let enabled=true;
 const profiles={planetRoleCatalog:store.planetRoleCatalog,accountContext:store.accountContext,saveRefreshedCredentials:store.saveRefreshedCredentials,saveRoles:store.saveRoles,async planetRedeemSettings(qq:string,id:number){return {enabled,loggedIn:true,revision:(await store.accountContext(qq,id)).revision,notify:{enabled:true,prefer:'private' as const,fallbackGroups:[]}};},async listPlanetRedeemProfiles(){return [{qq:'42',profileId:1}];}};
 try {await run({profiles,journal:join(root,'planet/redeem-ledger.json'),profileFile:join(directory,'42.yaml'),setEnabled:on=>{enabled=on;}});} finally {await rm(root,{recursive:true,force:true});}
}
test('planet automatic redemption filters expiry, uses CN role and browser UA, aggregates once and shares manual ledger',()=>fixture(async({profiles,journal})=>{
 let writes=0;const replies:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url,init)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){
   writes++;expect(url.searchParams.get('uid')).toBe(role.game_uid);expect(url.searchParams.get('game_biz')).toBe('hyg_cn');
   expect(new Headers(init.headers).get('User-Agent')).toContain('Mozilla/5.0');return Response.json({retcode:0,data:{}});
  }
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,wait:async()=>{},signal:new AbortController().signal,now:()=>100,codes:()=>[...codes(),{code:'EXPIRED',expiresAt:99,source:'official'},{code:'BAD CODE',source:'official'}],notify:async(_p,text,_signal,verify)=>{await verify();replies.push(text);}});
 await Promise.all([runner.run(),runner.run()]);await runner.run();
 expect(writes).toBe(2);expect(replies).toHaveLength(1);expect(replies[0]).toContain('CODE_ONE');expect(replies[0]).toContain('CODE_TWO');
 expect(await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'code_one')).toBeUndefined();
}));
test('ambiguous and overseas roles cannot redeem',()=>fixture(async({profiles,journal})=>{
 for(const list of [[role,{...role,game_uid:'100000043'}],[{...role,game_biz:'hyg_global',region:'prod_gf_us'}]]){
  let writes=0;const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com')writes++;return Response.json({retcode:0,data:{list}});},{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{throw Error('no receipt expected');}});
  await runner.run();expect(writes).toBe(0);
 }
}));
test('disabling enrollment during lookup prevents a write',()=>fixture(async({profiles,journal,setEnabled})=>{
 let writes=0;const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com')writes++;setEnabled(false);return Response.json({retcode:0,data:{list:[role]}});},{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{throw Error('no receipt expected');}});
 await runner.run();expect(writes).toBe(0);
}));
test('unknown result stops remaining codes and future scans retain the reservation',()=>fixture(async({profiles,journal})=>{
 let writes=0,replies=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;throw Error('reset after send');}return Response.json({retcode:0,data:{list:[role]}});},{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{replies++;}});
 await runner.run();await runner.run();expect(writes).toBe(1);expect(replies).toBe(0);
 expect(await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'CODE_ONE')).toBeUndefined();
}));
test('known manual submission is skipped and expired-between-codes entries never submit',()=>fixture(async({profiles,journal})=>{
 const existing=await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'CODE_ONE');await existing!.finish();
 let now=100,writes=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;now=102;return Response.json({retcode:-2017,data:{}});}return Response.json({retcode:0,data:{list:[role]}});},{journal,wait:async()=>{},signal:new AbortController().signal,now:()=>now,codes:()=>[...codes(),{code:'ENDING',expiresAt:101,source:'official'}],notify:async()=>{}});
 await runner.run();expect(writes).toBe(1);
}));
test('aborted lifecycle never queries profiles or transport',()=>fixture(async({profiles,journal})=>{
 const controller=new AbortController();controller.abort();let calls=0;
 const runner=createPlanetAutoRedeemRunner({...profiles,async listPlanetRedeemProfiles(){calls++;return [];}},async()=>{calls++;throw Error('unreachable');},{journal,wait:async()=>{},signal:controller.signal,codes,notify:async()=>{calls++;}});
 await runner.run();expect(calls).toBe(0);
}));
test('unknown code is not repeated but remaining/new codes proceed after bounded backoff',()=>fixture(async({profiles,journal})=>{
 let now=100;const submitted:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){const code=url.searchParams.get('cdkey')!;submitted.push(code);if(code==='CODE_ONE')throw Error('lost response');return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,wait:async()=>{},signal:new AbortController().signal,now:()=>now,codes,notify:async()=>{}});
 await runner.run();await runner.run();expect(submitted).toEqual(['CODE_ONE']);
 now+=30*60_000;await runner.run();expect(submitted).toEqual(['CODE_ONE','CODE_TWO']);
}));
test('risk response stops the scan without attempting verification endpoints or human captcha',()=>fixture(async({profiles,journal})=>{
 const requests:string[]=[];let replies=0,captchaCalls=0;
 const previous=getDefaultCaptchaSolver();setDefaultCaptchaSolver({async run(){captchaCalls++;throw Error('background captcha must not be invoked');}});
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  requests.push(url.pathname);
  if(url.hostname==='hyg-sdk-s.mihoyo.com')return Response.json({retcode:1034,message:'captcha required',data:{gt:'fixture',challenge:'fixture'}});
  if(url.pathname==='/binding/api/getUserGameRolesByCookie')return Response.json({retcode:0,data:{list:[role]}});
  throw Error('unexpected verification endpoint');
 },{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{replies++;}});
 try {await runner.run();await runner.run();}finally{setDefaultCaptchaSolver(previous);}
 expect(captchaCalls).toBe(0);
 expect(requests).toEqual(['/binding/api/getUserGameRolesByCookie','/common/apicdkey/api/webExchangeCdkey']);expect(replies).toBe(0);
}));

test('revision change during role lookup prevents redeeming another profile state',()=>fixture(async({profiles,journal})=>{
 let changed=false,writes=0;
 const guarded={...profiles,async accountContext(qq:string,id:number){const original=await profiles.accountContext(qq,id);return {...original,revision:changed?'changed-revision':original.revision};}};
 const runner=createPlanetAutoRedeemRunner(guarded,async(url)=>{if(url.hostname==='hyg-sdk-s.mihoyo.com')writes++;changed=true;return Response.json({retcode:0,data:{list:[role]}});},{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{throw Error('no receipt expected');}});
 await runner.run();expect(writes).toBe(0);
}));
test('planet cooldown retries same code at six-second intervals and spaces subsequent codes',()=>fixture(async({profiles,journal})=>{
 let now=100,firstAttempts=0;const submissions:{code:string;at:number}[]=[],waits:number[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){
   const code=url.searchParams.get('cdkey')!;submissions.push({code,at:now});
   if(code==='CODE_ONE'&&firstAttempts++<1)return Response.json({retcode:-2016,message:'兑换冷却中，请5秒后再试',data:{}});
   return Response.json({retcode:0,data:{}});
  }
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,now:()=>now,codes,wait:async(ms,signal)=>{signal.throwIfAborted();waits.push(ms);now+=ms;},notify:async()=>{}});
 await runner.run();
 expect(submissions).toEqual([{code:'CODE_ONE',at:100},{code:'CODE_ONE',at:6100},{code:'CODE_TWO',at:12100}]);expect(waits).toEqual([6000,6000]);
 await runner.run();expect(submissions).toHaveLength(3);
}));
test('three cooldown rejections release reservation, stop scan and allow retry after finite backoff',()=>fixture(async({profiles,journal})=>{
 let now=100,cooling=true;const submissions:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){submissions.push(url.searchParams.get('cdkey')!);return Response.json({retcode:cooling?-2016:0,message:cooling?'兑换冷却中，请5秒后再试':'OK',data:{}});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,now:()=>now,codes,wait:async(ms)=>{now+=ms;},notify:async()=>{}});
 await runner.run();await runner.run();expect(submissions).toEqual(['CODE_ONE','CODE_ONE','CODE_ONE']);
 const reservation=await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'CODE_ONE');expect(reservation).toBeDefined();await reservation!.release();
 now+=30*60_000;cooling=false;await runner.run();expect(submissions).toEqual(['CODE_ONE','CODE_ONE','CODE_ONE','CODE_ONE','CODE_TWO']);
}));
test('unknown response is never internally retried even with retry-capable cooldown handling',()=>fixture(async({profiles,journal})=>{
 let attempts=0,waits=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){attempts++;return Response.json({retcode:-99999});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,codes,wait:async()=>{waits++;},notify:async()=>{}});
 await runner.run();expect(attempts).toBe(1);expect(waits).toBe(0);
}));

test('a profile without a Planet role is retried after creating one and never pre-consumes codes',()=>fixture(async({profiles,journal})=>{
 let created=false,writes=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:created?[role]:[]}});
 },{journal,signal:new AbortController().signal,wait:async()=>{},codes:()=>[codes()[0]!],notify:async()=>{}});
 await runner.run();expect(writes).toBe(0);created=true;await runner.run();await runner.run();expect(writes).toBe(1);
}));

test('launch codes use their own expiry and unknown deadlines do not inherit a later preview date',()=>fixture(async({profiles,journal})=>{
 const submitted:string[]=[],now=Date.parse('2027-03-01T00:00:00Z');
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){const code=url.searchParams.get('cdkey')!;submitted.push(code);return Response.json({retcode:code==='SERVER_EXPIRED'?-2001:0,data:{}});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,wait:async()=>{},now:()=>now,codes:()=>[
  {code:'DATED_LAUNCH',expiresAt:Date.parse('2027-01-03T02:00:00Z'),source:'official'},
  {code:'SERVER_EXPIRED',source:'official'},
  {code:'STILL_VALID',source:'official'},
 ],notify:async()=>{}});
 await runner.run();await runner.run();expect(submitted).toEqual(['SERVER_EXPIRED','STILL_VALID']);
}));
test('explicit expired CookieToken renews once, rechecks same Planet role and resumes remaining codes without failure-only receipts',()=>fixture(async({profiles,journal})=>{
 let lt=0,ck=0,now=100;const submitted:string[]=[],receipts:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url,init)=>{
  if(url.pathname==='/account/auth/api/getLTokenBySToken'){lt++;return Response.json({retcode:0,data:{ltoken:'renewed-ltoken',uid:'123'}});}
  if(url.pathname==='/auth/api/getCookieAccountInfoBySToken'){ck++;return Response.json({retcode:0,data:{cookie_token:'renewed-cookie',uid:'123'}});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){
   submitted.push(url.searchParams.get('cdkey')!);
   return Response.json(new Headers(init.headers).get('Cookie')?.includes('renewed-cookie')?{retcode:0,data:{}}:{retcode:-1071,message:'请先登录账号'});
  }
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,codes,now:()=>now,wait:async(ms)=>{now+=ms;},notify:async(_p,reply,_s,verify)=>{await verify();receipts.push(reply);}});
 await runner.run();await runner.run();
 expect(submitted).toEqual(['CODE_ONE','CODE_ONE','CODE_TWO']);expect(lt).toBe(1);expect(ck).toBe(1);expect(receipts).toHaveLength(1);expect(receipts[0]).toContain('CODE_TWO');
}));
test('renewal cannot redirect redemption to a different Planet role and known login rejection releases reservation',()=>fixture(async({profiles,journal})=>{
 let refreshed=false,writes=0,receipts=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.pathname==='/account/auth/api/getLTokenBySToken')return Response.json({retcode:0,data:{ltoken:'renewed-ltoken',uid:'123'}});
  if(url.pathname==='/auth/api/getCookieAccountInfoBySToken'){refreshed=true;return Response.json({retcode:0,data:{cookie_token:'renewed-cookie',uid:'123'}});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:-1071,message:'请先登录账号'});}
  return Response.json({retcode:0,data:{list:[refreshed?{...role,game_uid:'100000999'}:role]}});
 },{journal,signal:new AbortController().signal,codes,wait:async()=>{},notify:async()=>{receipts++;}});
 await runner.run();expect(writes).toBe(1);expect(receipts).toBe(0);
 const claim=await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'CODE_ONE');expect(claim).toBeDefined();await claim?.release();
}));
test('initial Planet role lookup renews expired LToken and carries refreshed context into submission',()=>fixture(async({profiles,journal})=>{
 let lt=0,ck=0,lookups=0,writes=0,receipts=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url,init)=>{
  if(url.pathname==='/account/auth/api/getLTokenBySToken'){lt++;return Response.json({retcode:0,data:{ltoken:'initial-renewed-ltoken',uid:'123'}});}
  if(url.pathname==='/auth/api/getCookieAccountInfoBySToken'){ck++;return Response.json({retcode:0,data:{cookie_token:'initial-renewed-cookie',uid:'123'}});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;expect(new Headers(init.headers).get('Cookie')).toContain('initial-renewed-cookie');return Response.json({retcode:0,data:{}});}
  lookups++;
  return Response.json(new Headers(init.headers).get('Cookie')?.includes('initial-renewed-ltoken')?{retcode:0,data:{list:[role]}}:{retcode:-100,message:'登录失效'});
 },{journal,signal:new AbortController().signal,codes:()=>codes().slice(0,1),wait:async()=>{},notify:async(_p,_reply,_signal,verify)=>{await verify();receipts++;}});
 await runner.run();expect(lt).toBe(1);expect(ck).toBe(1);expect(lookups).toBe(2);expect(writes).toBe(1);expect(receipts).toBe(1);
}));
test('login refusal with failed renewal releases the code and a later login can redeem it',()=>fixture(async({profiles,journal,profileFile})=>{
 let writes=0,receipts=0;
 const runner=createPlanetAutoRedeemRunner(profiles,async(url,init)=>{
  if(url.pathname.includes('SToken'))return Response.json({retcode:-100,message:'登录失效'});
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json(new Headers(init.headers).get('Cookie')?.includes('relogged-cookie')?{retcode:0,data:{}}:{retcode:-1071,message:'请先登录账号'});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,signal:new AbortController().signal,codes:()=>codes().slice(0,1),wait:async()=>{},notify:async()=>{receipts++;}});
 await runner.run();expect(writes).toBe(1);expect(receipts).toBe(0);
 const claim=await createManualRedeemLedger(journal).claim('123','planet',{uid:role.game_uid,region:role.region},'CODE_ONE');expect(claim).toBeDefined();await claim!.release();
 const doc=Bun.YAML.parse(await Bun.file(profileFile).text()) as any;doc.account.cookie='account_id=123; ltuid=123; cookie_token=relogged-cookie';await Bun.write(profileFile,Bun.YAML.stringify(doc));
 await runner.run();expect(writes).toBe(2);expect(receipts).toBe(1);
}));

test('default automatic scan merges public code source once and excludes source-expired static codes',()=>fixture(async({profiles,journal})=>{
 const {planetLaunchCodes}=await import('./launch-code.ts');let reads=0;const writes:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url,init)=>{
  if(url.hostname==='petiti-planet.holyfox.net'){reads++;expect(new Headers(init.headers).has('Cookie')).toBe(false);return Response.json({codes:[...planetLaunchCodes.map(row=>({code:row.code,status:'expired'})),{code:'NEWDISCOVERY',server:'cn'}]});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes.push(url.searchParams.get('cdkey')!);return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:[role]}});
 },{journal,wait:async()=>{},signal:new AbortController().signal,notify:async()=>{}});
 await runner.run();await runner.run();expect(reads).toBe(1);expect(writes).toEqual(['NEWDISCOVERY']);
}));

test('automatic redemption uses the selected owned Planet UID and skips stale selections',()=>fixture(async({profiles,journal,profileFile})=>{
 const selected={...role,game_uid:'100000043',is_chosen:false};
 const document=Bun.YAML.parse(await Bun.file(profileFile).text()) as any;
 await Bun.write(profileFile,Bun.YAML.stringify({...document,account:{...document.account,current_uid:{hyg:selected.game_uid}}}));
 let owned=true;const writes:string[]=[];
 const runner=createPlanetAutoRedeemRunner(profiles,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes.push(url.searchParams.get('uid')!);return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:owned?[role,selected]:[role]}});
 },{journal,wait:async()=>{},signal:new AbortController().signal,codes,notify:async()=>{}});
 await runner.run();expect(writes).toEqual([selected.game_uid,selected.game_uid]);
 owned=false;await runner.run();expect(writes).toEqual([selected.game_uid,selected.game_uid]);
}));
