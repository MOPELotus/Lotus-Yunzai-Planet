import { tradePage } from './shop-page.ts';
import { test,expect } from 'bun:test';
import { shopPage } from './shop-page.ts';
const page=(rows:Record<string,unknown>[],arg='')=>shopPage(rows,arg,'shop','source','code','item','author');
test('shop groups by product with at most three unique valid codes and preserves raw detail',()=>{
 const rows=['FIRST001','FIRST001','ALSO0002','THIRD003','LAST0004','12345678'].map(starCode=>({itemName:'apple',starCode}));
 expect(page(rows).entries).toEqual([{name:'apple',fields:[['code','FIRST001、ALSO0002、THIRD003']]}]);
 expect(page(rows,'详细').pagination?.total).toBe(6);
});
test('shop only returns requested page and retains pagination total, numeric arguments are not product filters',()=>{
 const rows=Array.from({length:10},(_,i)=>({itemName:'item'+i,starCode:'CODE000'+i}));
 expect(page(rows,'2').entries.map(r=>r.name)).toEqual(['item4','item5','item6','item7']);expect(page(rows,'2').pagination).toEqual({page:2,pages:3,total:10});expect(page(rows,'999').entries).toHaveLength(2);expect(page(rows,'item9').entries).toHaveLength(1);
});
test('vegetable image picks requested page after descending price ordering',async()=>{
 const {vegetablePage}=await import('./shop-page.ts');const rows=Array.from({length:35},(_,i)=>({cropName:'crop'+i,price:i,starCode:'STAR'+i}));
 const model=vegetablePage(rows,'图片2','veg','source','code','price');expect(model.entries).toHaveLength(5);expect(model.entries[0]!.name).toBe('crop4');expect(model.entries[0]!.fields[0]![1]).toContain('STAR4');expect(model.pagination).toEqual({page:2,pages:2,total:35});
});

test('trade cards paginate filtered items without dropping quantity, zero price, author or note',()=>{
 const rows=Array.from({length:9},(_,i)=>({itemName:'苹果'+i,starCode:'STAR'+i,authorName:'种星人'+i,count:i+1,price:0,note:'留言'+i}));
 const labels={code:'code',author:'author',price:'price',count:'count',note:'note'};
 const model=tradePage(rows,'2 苹果','title','source',labels);
 expect(model.pagination).toEqual({page:2,pages:3,total:9});expect(model.entries).toHaveLength(4);
 expect(model.entries[0]).toEqual({name:'苹果4',fields:[['code','STAR4'],['author','种星人4'],['count','5'],['price','0'],['note','留言4']]});
 expect(tradePage(rows,'999','title','source',labels).pagination?.page).toBe(3);
 expect(tradePage(rows,'橘子','title','source',labels).entries).toHaveLength(0);
 expect(tradePage([{item_name:'苹果',star_code:'STAR1',item_count:3}], '', 'title','source',labels).entries[0]?.fields).toContainEqual(['count','3']);
});
