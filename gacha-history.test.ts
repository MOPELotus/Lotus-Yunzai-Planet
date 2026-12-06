import { expect, test } from 'bun:test';
import { parsePlanetGachaCatalog } from './gacha-catalog.ts';
import { buildPlanetGachaCards } from './gacha-history.ts';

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
