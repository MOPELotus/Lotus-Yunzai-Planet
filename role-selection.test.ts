import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProfileStore, type GameRole } from '@lotus-yunzai/account';
import { selectOwnedPlanetRole } from './role-selection.ts';
const roles: GameRole[] = [
 {uid:'100000001',region:'prod_gf_cn',gameBiz:'hyg_cn',chosen:true,nickname:'Official'},
 {uid:'100000002',region:'prod_gf_cn',gameBiz:'hyg_cn',chosen:false,nickname:'Selected'},
];
async function fixture(run:(directory:string,store:ReturnType<typeof createProfileStore>,save:(id:number,selected?:string)=>Promise<void>)=>Promise<void>) {
 const directory=await mkdtemp(join(tmpdir(),'planet-role-selection-'));
 const save=async(id:number,selected?:string)=>{
  await Bun.write(join(directory,id===1?'42.yaml':`42-${id}.yaml`),Bun.YAML.stringify({user:{qq:'42'},profile:{id},account:{ltuid:'123',stuid:'123',stoken:'fixture',cookie:'account_id=123; ltuid=123; cookie_token=fixture',current_uid:{hyg:selected??''}}}));
 };
 try{await save(1);await run(directory,createProfileStore(directory),save);}finally{await rm(directory,{recursive:true,force:true});}
}
test('selected owned Planet UID takes precedence over official chosen UID and saved selection follows the profile',()=>fixture(async(_dir,store,save)=>{
 await save(1,roles[1]!.uid);await save(2,roles[0]!.uid);
 expect((await selectOwnedPlanetRole(store,await store.accountContext('42',1),roles))?.uid).toBe(roles[1]!.uid);
 expect((await selectOwnedPlanetRole(store,await store.accountContext('42',2),roles))?.uid).toBe(roles[0]!.uid);
 await save(1,roles[0]!.uid);
 expect((await selectOwnedPlanetRole(store,await store.accountContext('42',1),roles))?.uid).toBe(roles[0]!.uid);
}));
test('selected UID absent from the fresh ownership response never falls back to another role',()=>fixture(async(_dir,store,save)=>{
 await save(1,roles[1]!.uid);const account=await store.accountContext('42');
 expect(await selectOwnedPlanetRole(store,account,[roles[0]!])).toBeUndefined();
 expect(await selectOwnedPlanetRole(store,account,[roles[0]!],'first')).toBeUndefined();
}));
test('unselected Planet profiles retain first-read and unique-write fallback policies',()=>fixture(async(_dir,store)=>{
 const account=await store.accountContext('42'),unselected=roles.map(role=>({...role,chosen:false}));
 expect((await selectOwnedPlanetRole(store,account,roles))?.uid).toBe(roles[0]!.uid);
 expect(await selectOwnedPlanetRole(store,account,unselected)).toBeUndefined();
 expect((await selectOwnedPlanetRole(store,account,unselected,'first'))?.uid).toBe(roles[0]!.uid);
 expect((await selectOwnedPlanetRole(store,account,[unselected[1]!]))?.uid).toBe(roles[1]!.uid);
}));
test('selection changed during official role fetch invalidates the old profile revision',()=>fixture(async(_dir,store,save)=>{
 const account=await store.accountContext('42');await save(1,roles[1]!.uid);
 await expect(selectOwnedPlanetRole(store,account,roles)).rejects.toMatchObject({code:'changed'});
}));
