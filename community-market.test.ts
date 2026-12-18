import {test,expect} from 'bun:test';
import {vegetableTickets,vegetablePrices,shopItems,habitatItems,habitatSummary} from './community-market.ts';
test('vegetable cursor continuation reads later prices and rejects repeated cursors',async()=>{
 const paths:string[]=[];
 const rows=await vegetableTickets(async path=>{paths.push(path);return paths.length===1?{tickets:[{cropName:'a',price:1}],hasMore:true,nextCursor:'a/b'}:{tickets:[{cropName:'a',price:9}],hasMore:false};});
 expect(paths).toEqual(['/tickets?type=vegetable_price&limit=100','/tickets?type=vegetable_price&limit=100&cursor=a%2Fb']);expect(vegetablePrices(rows)[0]![1][0]!.price).toBe(9);
 await expect(vegetableTickets(async()=>({hasMore:true,nextCursor:'repeat'}))).rejects.toThrow('pagination');
});
test('prices expands multi-crop ticket variants, rejects invalid prices and deduplicates top ten per crop',()=>{
 const tickets=[{crops_data:'{"crops":["a","b"],"prices":[0,20]}',star_code:'S1'},{cropsData:'a:30;b：40',starCode:'S2'},{related_name:'b',related_value:40,star_code:'S2'},{related_name:'b',related_value:35,star_code:'S2'},{related_name:'b',related_value:40,star_code:'S3'},...Array.from({length:8},(_,i)=>({cropName:'a',price:i,starCode:'N'+i})),{cropName:'bad',price:null}];
 const groups=vegetablePrices(tickets);expect(groups[0]![0]).toBe('b');expect(groups[0]![1].map(x=>x.price)).toEqual([40,40,20]);expect(groups[1]![1].map(x=>x.price)).toEqual([30,7,6,5,4,3,2,1,0,0]);expect(groups.some(([name])=>name==='bad')).toBe(false);
});
test('habitat filter reads all pages and summary keeps up to three distinct share codes per item',async()=>{
 const paths:string[]=[];const items=await habitatItems(async path=>{paths.push(path);return {items:[{item_name:'lamp',star_code:'STAR'+paths.length}],pagination:{totalPages:2}};});expect(paths[1]).toContain('page=2');expect(paths[0]).toContain('habitat=1');expect(habitatSummary([...items,...items,{item_name:'lamp',star_code:'STAR3'},{item_name:'lamp',star_code:'STAR4'}])).toEqual([{item_name:'lamp',star_code:'STAR1、STAR2、STAR3'}]);
});
test('command text and images consume cursor continuation and multi-crop prices',async()=>{
 const {createCommunityCommands}=await import('./community.ts');const controller=new AbortController();let model:any;
 const mod=createCommunityCommands({signal:controller.signal,transport:async(url)=>Response.json({data:url.searchParams.has('cursor')?{items:[{crops_data:{crops:['番茄','土豆'],prices:[99,120]},star_code:'NEXT'}],hasMore:false}:{items:[{related_name:'番茄',related_value:1,star_code:'OLD'}],hasMore:true,nextCursor:'next'}}),renderShop:async m=>{model=m;return[{png:Buffer.from('fixture')} as never];}});
 try{const reply=await mod.fallback!('&菜价 番茄',{user_id:1} as never);expect(JSON.stringify(reply)).toContain('99');expect(JSON.stringify(reply)).not.toContain('土豆');await mod.fallback!('&菜价 图片',{user_id:1} as never);expect(model.entries[0].name).toBe('土豆');expect(model.entries[1].name).toBe('番茄');expect(model.entries[1].fields[0][1]).toContain('99');}finally{mod.dispose();controller.abort();}
});

test('shop search preserves encoded terms across cursor pages and rejects incomplete pagination',async()=>{
 const paths:string[]=[];
 const items=await shopItems(async path=>{paths.push(path);return paths.length===1?{items:[{item_name:'a'}],hasMore:true,nextCursor:'a/b'}:{items:[{item_name:'b'}],hasMore:false};},'小灯 & 台');
 expect(items).toHaveLength(2);expect(paths[0]).toContain('search='+encodeURIComponent('小灯 & 台'));expect(paths[1]).toContain('cursor=a%2Fb');expect(paths[1]).toContain('search=');
 await expect(shopItems(async()=>({hasMore:true,nextCursor:'repeat'}))).rejects.toThrow('pagination');
});

test('shop commands keep pagination and detail modes out of server search',async()=>{
 const {shopSearch}=await import('./shop-page.ts');
 expect(shopSearch('详细 2')).toBe('');expect(shopSearch('3')).toBe('');expect(shopSearch('2 小灯')).toBe('小灯');expect(shopSearch('小灯 2')).toBe('小灯 2');
});

test('trade cursor reads include later results and encode the backend search',async()=>{
 const {tradeItems}=await import('./community-market.ts');const paths:string[]=[];
 const items=await tradeItems(async path=>{paths.push(path);return paths.length===1?{items:[{id:1}],hasMore:true,nextCursor:'next & cursor'}:{items:[{id:2}],hasMore:false};},'/shop/consignment/items','苹果 & 竹笋');
 expect(items.map(x=>x.id)).toEqual([1,2]);expect(paths[0]).toContain('search='+encodeURIComponent('苹果 & 竹笋'));expect(paths[1]).toContain('cursor='+encodeURIComponent('next & cursor'));
 let reads=0;await expect(tradeItems(async()=>{reads++;return {items:[],hasMore:true,nextCursor:'repeat'};},'/shop/wanted/items')).rejects.toThrow('community-pagination');expect(reads).toBe(2);
});
