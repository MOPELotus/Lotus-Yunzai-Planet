import { expect, test } from 'bun:test';
import { parsePlanetGachaCatalog } from './gacha-catalog.ts';
import { buildPlanetGachaCards, planetGachaFeaturedRows, planetGachaMaterialName, planetGachaPages } from './gacha-history.ts';

const publicPool = (activity_id: number, amount = 8) => ({ activity_id, contents: [{ language: 'sc', activity_name: `Pool ${activity_id}`, content: 'Official rules',
  item_probability_list: [{item_id:200017,item_name:`Material x${amount}`,rank:3,ind:5,probability:'22.5000%'},
    {item_id:200017,item_name:'Material x6',rank:3,ind:7,probability:'22.5000%'}] }] });
const record = (id: string, slot: string, item = '200017') => ({cursor_id:id,item_id:item,slot_index:slot,draw_time:'2026-12-06 12:30:00'});

test('retains all six pools and identifies repeated currency amounts by slot, not by item ID', () => {
  const pools = parsePlanetGachaCatalog({code:0,data:Array.from({length:6},(_,i)=>publicPool(300001+i))});
  const cards = buildPlanetGachaCards(pools,[{poolId:10006,records:[record('9007199254740993','5'),record('9007199254740994','7'),record('9007199254740993','5')]}]);
  expect(cards).toHaveLength(6); expect(cards.slice(0,5).every(c=>c.total===0)).toBe(true);
  expect(cards[5]!.total).toBe(2); expect(cards[5]!.quantity).toBe(14);
  expect(cards[5]!.rows.map(r=>r.item!.name)).toEqual(['Material x6','Material x8']);
  expect(cards[5]!.rankCounts).toEqual({3:2});
});

test('keeps unknown slots/items visible and rejects a conflicting record instead of misnaming it', () => {
  const pools=parsePlanetGachaCatalog({code:0,data:[publicPool(300006)]});
  const card=buildPlanetGachaCards(pools,[{poolId:10006,records:[record('1','5','999'),record('2','9')]}])[0]!;
  expect(card.unknown).toBe(2); expect(card.quantity).toBe(0); expect(card.rows.every(r=>r.item===undefined)).toBe(true);
  expect(()=>buildPlanetGachaCards(pools,[{poolId:10006,records:[record('1','5'),record('1','7')]}])).toThrow();
});

test('reads only published activities, handles unknown future activities without guessing a history pool ID', () => {
  const pools=parsePlanetGachaCatalog({code:0,data:[publicPool(300011),publicPool(300099)]});
  expect(pools[0]!.poolId).toBe(10011); expect(pools[1]!.poolId).toBeUndefined();
  expect(pools).toHaveLength(2);
  expect(()=>parsePlanetGachaCatalog({code:0,data:[publicPool(300001),publicPool(300001)]})).toThrow();
  const bad=publicPool(300001);bad.contents[0]!.item_probability_list[1]!.ind=5;
  expect(()=>parsePlanetGachaCatalog({code:0,data:[bad]})).toThrow();
});

test('large-pool detail keeps only rainbow/gold while intervals count every underlying draw', () => {
 const pool={activityId:300001,poolId:10001,name:'Costume',rules:'rules',items:[
  {id:'60598',slot:1,name:'Rainbow',rank:4,probability:'0.0350%',quantity:1},
  {id:'60599',slot:2,name:'Gold',rank:3,probability:'1.0500%',quantity:1},
  {id:'61430',slot:3,name:'Purple',rank:2,probability:'8.1375%',quantity:1},
  {id:'61434',slot:4,name:'Blue',rank:1,probability:'15.1125%',quantity:1}]};
 const rows=[record('6','3','61430'),record('5','1','60598'),record('4','4','61434'),record('3','3','61430'),record('2','2','60599'),record('1','4','61434')];
 const model=buildPlanetGachaCards([pool],[{poolId:10001,records:rows}])[0]!;
 expect(model.total).toBe(6);expect(model.rankCounts).toEqual({1:2,2:2,3:1,4:1});
 const featured=planetGachaFeaturedRows(model);expect(featured.map(r=>r.item!.rank)).toEqual([4,3]);expect(featured.map(r=>r.interval)).toEqual([3,undefined]);
 const unknown=buildPlanetGachaCards([pool],[{poolId:10001,records:[rows[1]!,record('4','9','999'),rows[4]!]}])[0]!;
 expect(planetGachaFeaturedRows(unknown)[0]!.interval).toBeUndefined();
});

test('groups small pools into one summary without mixing currencies or counting records as material units', () => {
 const data=[publicPool(300001),publicPool(300004),publicPool(300005),publicPool(300006)];
 data[0]!.contents[0]!.item_probability_list=[{item_id:60599,item_name:'Boots',rank:3,ind:1,probability:'1.0500%'}];
 data[2]!.contents[0]!.item_probability_list=data[2]!.contents[0]!.item_probability_list.map(i=>({...i,item_id:200018,item_name:i.item_name.replace('Material','Blocks')}));
 const catalog=parsePlanetGachaCatalog({code:0,data});
 const cards=buildPlanetGachaCards(catalog,[{poolId:10004,records:[record('1','5'),record('2','7'),record('2','7')]},{poolId:10005,records:[record('3','5','200018')]},{poolId:10006,records:[record('4','99')]}]);
 const pages=planetGachaPages(cards);expect(pages).toHaveLength(2);expect(pages[0]!.kind).toBe('pool');
 const summary=pages[1]!;if(summary.kind!=='materials')throw Error('expected summary');
 expect(summary.models.map(m=>m.quantity)).toEqual([14,8,0]);expect(summary.models.map(m=>m.unknown)).toEqual([0,0,1]);
 expect(summary.models.map(planetGachaMaterialName)).toEqual(['Material','Blocks','Material']);
});
