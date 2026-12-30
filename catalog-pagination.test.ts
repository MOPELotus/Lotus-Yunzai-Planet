import { expect, test } from 'bun:test';
import { makeReply } from '../../adapters/qqbot/api.ts';
import { prepareQqBotParts } from '../../adapters/qqbot/outgoing.ts';
import { catalogQuery, catalogPage, parseCatalogPage, createCatalogCommands } from './catalog.ts';

test('catalog paging keeps names and filters distinct from bounded page selection', () => {
 const model=catalogQuery('家具');
 const page=catalogPage(model,2);
 expect(page.pagination).toEqual({page:2,pages:Math.ceil(model.entries.length/30),total:model.entries.length});
 expect(page.entries).toEqual(model.entries.slice(30,60));
 expect(catalogPage(model,999999).pagination?.page).toBe(Math.ceil(model.entries.length/30));
 expect(parseCatalogPage('家具','2',true)).toEqual({query:'',page:2});
 expect(parseCatalogPage('图鉴','绿色 2')).toEqual({query:'绿色',page:2});
 expect(parseCatalogPage('星屿','规划 竹子 大蒜')).toEqual({query:'规划 竹子 大蒜',page:1});
});
test('generic codex searches all existing datasets and tags while exact entries win',()=>{
 for(const name of ['草鱼','黄百合','菌菇汤']) expect(catalogQuery('图鉴',name).entries[0]?.name).toBe(name);
 expect(catalogQuery('图鉴','绿色').entries.length).toBeGreaterThan(30);
 expect(catalogQuery('图鉴','灯').entries.length).toBeGreaterThan(30);
});
test('flower family and individual queries retain complete existing crossbreeding routes',()=>{
 const family=catalogQuery('花卉','百合');
 expect(family.entries.length).toBeGreaterThan(1);
 expect(family.entries.some(row=>row.parents?.length)).toBe(true);
 const flower=catalogQuery('花卉','黄百合');
 expect(flower.entries[0]?.name).toBe('黄百合');
 expect(flower.entries.some(row=>row.parents?.length)).toBe(true);
});
test('only requested page renders and QQBot navigation buttons share one row',async()=>{
 const rendered:number[]=[]; const delivered:unknown[]=[];
 const module=createCatalogCommands(new AbortController().signal,{render:async model=>{rendered.push(model.entries.length);return [{png:Buffer.from('fixture')}];}});
 const result=await module.fallback!('&家具列表 2',{reply:async(message:unknown)=>{delivered.push(message);return true;},protocolMessage:{scope:{adapter:'qqbot'}}} as never);
 expect(rendered).toEqual([30]);
 expect(delivered).toHaveLength(1);
 expect(delivered[0]).toMatchObject({type:'image'});
 expect(Array.isArray(result)).toBe(true);
 expect((result as any[])[0]?.type).toBe('markdown');
 const keyboard=(result as any[]).find(row=>row?.type==='keyboard');
 expect(keyboard.rows).toHaveLength(1);
 expect(keyboard.rows[0].buttons.map((button:any)=>button.action.data)).toEqual(['&家具列表 1','&家具列表 3']);
 expect((result as any[]).some(row=>row?.type==='forward')).toBe(false);
 const conversation={kind:'group',id:'fixture-group',transportKind:'group'} as const;
 const parts=await prepareQqBotParts({markdown:{mode:'inline'}} as never,{},conversation,result as never,new AbortController().signal);
 const wire=makeReply(conversation,parts);
 expect(wire?.markdown).toBeDefined();
 expect(wire?.keyboard).toMatchObject({content:{rows:[{buttons:[{action:{data:'&家具列表 1'}},{action:{data:'&家具列表 3'}}]}]}});

});
