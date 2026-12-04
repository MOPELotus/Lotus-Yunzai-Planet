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
