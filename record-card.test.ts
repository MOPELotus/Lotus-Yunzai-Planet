import { expect, test } from 'bun:test';
import { planetOverviewModel } from './record-card.ts';
import type { PlanetRecord } from './record-api.ts';

test('planet overview retains every collection count and uses resident favor levels without modifying its source', () => {
  const record: PlanetRecord = { uid:'100000001',nickname:'Fixture',planet:'Planet',galaxy:'Galaxy',treeLevel:3,loginDays:7,online:false,
    codex:{score:812,current:71,total:2520,percent:2.8,items:Array.from({length:6},(_,i)=>({name:`Collection${i}`,current:i+1,total:100+i}))},
    recentAchievement:20,residents:Array.from({length:10},(_,i)=>({id:i+1,name:`Resident${i}`,level:12+i})) };
  const before=JSON.stringify(record), model=planetOverviewModel(record,2);
  expect(model.uid).toBe(record.uid);expect(model.name).toContain(record.nickname);
  expect(model.rows.flat().map(row=>row[1])).toEqual([7,3,812,'1/100','2/101','3/102','4/103','5/104','6/105','离线',20]);
  const enriched = planetOverviewModel({...record,houseScore:0},2);
  expect(enriched.rows.flat().some(([name,value])=>name==='房屋评分' && value===0)).toBe(true);
  expect(enriched.rows).toHaveLength(4);
  expect(model.avatars).toHaveLength(8);expect(model.avatars[0]).toMatchObject({name:'Resident0',level:12});
  expect(planetOverviewModel(record,2,'居民').rows.flat()).toEqual(record.residents.slice(0,8).map(row=>[row.name,row.level]));
  expect(planetOverviewModel(record,2,'图鉴').rows.flat().map(row=>row[1])).toEqual([812,'71/2520 (2.8%)','1/100','2/101','3/102','4/103','5/104','6/105']);
  expect(JSON.stringify(record)).toBe(before);
});
