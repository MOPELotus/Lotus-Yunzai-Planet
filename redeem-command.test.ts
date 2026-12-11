import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPlanetRedeemCommand } from './redeem-command.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
const context = {user_id:42,message_type:'group',group_id:99} as MessageFallbackContext;
const role = {game_uid:'100000042',region:'prod_gf_cn',game_biz:'hyg_cn',is_chosen:true,nickname:'fixture',level:'1'};
async function fixture(run: (directory:string,profile:string)=>Promise<void>) {
 const root=await mkdtemp(join(tmpdir(),'planet-redeem-command-'));const directory=join(root,'users');await mkdir(directory);
 const profile=join(directory,'42.yaml');
 await Bun.write(profile,Bun.YAML.stringify({user:{qq:'42'},profile:{id:1},account:{ltuid:'123',stuid:'123',stoken:'fixture',stoken_cookie:'stuid=123; stoken=fixture',cookie:'account_id=123; ltuid=123; cookie_token=fixture'}}));
 try {await run(directory,profile);} finally {await rm(root,{recursive:true,force:true});}
}
test('planet redemption binds sender profile, reserves once, and never consumes code-list queries',()=>fixture(async(directory)=>{
 let writes=0;const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url,init)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;expect(url.searchParams.get('uid')).toBe(role.game_uid);return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:[role]}});
 });
 expect(await redeem('#星布谷地兑换码',context)).toBeUndefined();
 expect(await redeem('#星布谷地兑换码使用',{...context,isDelegated:true})).toBeUndefined();
 expect(await redeem('#星布谷地兑换码使用',context)).toContain('格式');
 expect(await redeem('#星布谷地兑换码使用 XBGD1204CC',context)).toContain('成功');
 expect(await redeem('#星布谷地兑换 XBGD1204CC',context)).toContain('请勿重复');
 expect(writes).toBe(1);
}));
test('ambiguous roles do not submit; unknown results keep reservation and are not retried',()=>fixture(async(directory)=>{
 let writes=0,ambiguous=true;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;throw Error('connection reset');}
  return Response.json({retcode:0,data:{list:ambiguous?[role,{...role,game_uid:'100000043'}]:[role]}});
 });
 expect(await redeem('#星布谷地兑换 CODE',context)).toContain('唯一');expect(writes).toBe(0);
 ambiguous=false;await redeem('#星布谷地兑换 CODE',context);await redeem('#星布谷地兑换 CODE',context);expect(writes).toBe(1);
}));

test('profile changed during role lookup never reaches the redemption write',()=>fixture(async(directory,profile)=>{
 let writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:0});}
  const doc=Bun.YAML.parse(await Bun.file(profile).text()) as Record<string,unknown>;
  await Bun.write(profile,Bun.YAML.stringify({...doc,enabled:true}));
  return Response.json({retcode:0,data:{list:[role]}});
 });
 await redeem('#星布谷地兑换 CODE',context);expect(writes).toBe(0);
}));
test('manual explicit cooldown releases the claim, gives an accurate prompt and does not retry automatically',()=>fixture(async(directory)=>{
 let writes=0;const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
 if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:writes===1?-2016:0});}
 return Response.json({retcode:0,data:{list:[role]}});
 });
 expect(await redeem('#星布谷地兑换 MANUAL_COLD',context)).toContain('兑换冷却');expect(writes).toBe(1);
 expect(await redeem('#星布谷地兑换 MANUAL_COLD',context)).toContain('成功');expect(writes).toBe(2);
}));
test('manual Planet redemption refreshes explicitly rejected CookieToken and retries same bound UID once',()=>fixture(async(directory)=>{
 let lt=0,ck=0,writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url,init)=>{
  if(url.pathname==='/account/auth/api/getLTokenBySToken'){lt++;return Response.json({retcode:0,data:{ltoken:'renewed-ltoken',uid:'123'}});}
  if(url.pathname==='/auth/api/getCookieAccountInfoBySToken'){ck++;return Response.json({retcode:0,data:{cookie_token:'renewed-cookie',uid:'123'}});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){
   writes++;expect(url.searchParams.get('uid')).toBe(role.game_uid);
   return Response.json(new Headers(init.headers).get('Cookie')?.includes('renewed-cookie')?{retcode:0,data:{}}:{retcode:-1071,message:'请先登录账号'});
  }
  return Response.json({retcode:0,data:{list:[role]}});
 });
 expect(await redeem('#星布谷地兑换 CODE_ONE',context)).toContain('成功');expect(writes).toBe(2);expect(lt).toBe(1);expect(ck).toBe(1);
 expect(await redeem('#星布谷地兑换 CODE_ONE',context)).toContain('请勿重复');expect(writes).toBe(2);
}),10000);
test('manual Planet unknown and risk results never attempt credential renewal',()=>fixture(async(directory)=>{
 let exchanges=0,writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
  if(url.pathname.includes('SToken')){exchanges++;throw Error('unexpected refresh');}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:1034,message:'captcha'});}
  return Response.json({retcode:0,data:{list:[role]}});
 });
 await redeem('#星布谷地兑换 CODE_RISK',context);expect(writes).toBe(1);expect(exchanges).toBe(0);
}));
test('manual initial Planet role login refusal renews LToken without losing the refreshed profile revision',()=>fixture(async(directory)=>{
 let lt=0,ck=0,lookups=0,writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url,init)=>{
  if(url.pathname==='/account/auth/api/getLTokenBySToken'){lt++;return Response.json({retcode:0,data:{ltoken:'initial-renewed-ltoken',uid:'123'}});}
  if(url.pathname==='/auth/api/getCookieAccountInfoBySToken'){ck++;return Response.json({retcode:0,data:{cookie_token:'initial-renewed-cookie',uid:'123'}});}
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;expect(new Headers(init.headers).get('Cookie')).toContain('initial-renewed-cookie');return Response.json({retcode:0,data:{}});}
  lookups++;
  return Response.json(new Headers(init.headers).get('Cookie')?.includes('initial-renewed-ltoken')?{retcode:0,data:{list:[role]}}:{retcode:-100,message:'登录失效'});
 });
 expect(await redeem('#星布谷地兑换 CODE_INIT',context)).toContain('成功');expect(lt).toBe(1);expect(ck).toBe(1);expect(lookups).toBe(2);expect(writes).toBe(1);
}));
test('manual failed login renewal does not permanently consume the code after relogin',()=>fixture(async(directory,profile)=>{
 let writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url,init)=>{
  if(url.pathname.includes('SToken'))return Response.json({retcode:-100,message:'登录失效'});
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json(new Headers(init.headers).get('Cookie')?.includes('relogged-cookie')?{retcode:0,data:{}}:{retcode:-1071,message:'请先登录账号'});}
  return Response.json({retcode:0,data:{list:[role]}});
 });
 expect(await redeem('#星布谷地兑换 CODE_RELOGIN',context)).toContain('登录');expect(writes).toBe(1);
 const doc=Bun.YAML.parse(await Bun.file(profile).text()) as any;doc.account.cookie='account_id=123; ltuid=123; cookie_token=relogged-cookie';await Bun.write(profile,Bun.YAML.stringify(doc));
 expect(await redeem('#星布谷地兑换 CODE_RELOGIN',context)).toContain('成功');expect(writes).toBe(2);
 expect(await redeem('#星布谷地兑换 CODE_RELOGIN',context)).toContain('请勿重复');expect(writes).toBe(2);
}));
test('manual risk rejection retains the ledger instead of reopening the same write',()=>fixture(async(directory)=>{
 let writes=0;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes++;return Response.json({retcode:1034,message:'captcha'});}
  return Response.json({retcode:0,data:{list:[role]}});
 });
 await redeem('#星布谷地兑换 CODE_RISK_HOLD',context);expect(await redeem('#星布谷地兑换 CODE_RISK_HOLD',context)).toContain('请勿重复');expect(writes).toBe(1);
}));


test('manual redemption honors only the selected owned UID instead of official chosen and never falls back from stale selection',()=>fixture(async(directory,profile)=>{
 const selected={...role,game_uid:'100000043',is_chosen:false};
 const document=Bun.YAML.parse(await Bun.file(profile).text()) as any;
 await Bun.write(profile,Bun.YAML.stringify({...document,account:{...document.account,current_uid:{hyg:selected.game_uid}}}));
 const writes:string[]=[];let owned=true;
 const redeem=createPlanetRedeemCommand(directory,new AbortController().signal,async(url)=>{
  if(url.hostname==='hyg-sdk-s.mihoyo.com'){writes.push(url.searchParams.get('uid')!);return Response.json({retcode:0,data:{}});}
  return Response.json({retcode:0,data:{list:owned?[role,selected]:[role]}});
 });
 expect(await redeem('#星布谷地兑换 SELECTED_ONE',context)).toContain('成功');
 expect(writes).toEqual([selected.game_uid]);
 owned=false;
 expect(await redeem('#星布谷地兑换 SELECTED_TWO',context)).toContain('唯一');
 expect(writes).toEqual([selected.game_uid]);
}));
