import { test,expect } from 'bun:test';
import { shopPage } from './shop-page.ts';
const page=(rows:Record<string,unknown>[],arg='')=>shopPage(rows,arg,'shop','source','code','item','author');
test('shop uses earliest publication and groups distinct products while detail preserves duplicates',()=>{
 const rows=[{itemName:'apple',starCode:'LATE',createdAt:'2026-12-05'},{itemName:'apple',starCode:'FIRST',createdAt:'2026-12-04'},{item_name:'pear',star_code:'FIRST',created_at:'2026-12-04'}];
 const normal=page(rows);expect(normal.entries).toHaveLength(1);expect(normal.entries[0]!.name).toContain('FIRST');expect(normal.entries[0]!.fields[0]![1]).toBe('apple、pear');expect(page(rows,'详细').entries).toHaveLength(3);
});
test('shop only returns requested page and retains pagination total, numeric arguments are not product filters',()=>{
 const rows=Array.from({length:10},(_,i)=>({itemName:'item'+i,starCode:'CODE'+i}));
 expect(page(rows,'2').entries.map(r=>r.name)).toEqual(['code CODE4','code CODE5','code CODE6','code CODE7']);expect(page(rows,'2').pagination).toEqual({page:2,pages:3,total:10});expect(page(rows,'999').entries).toHaveLength(2);expect(page(rows,'item9').entries).toHaveLength(1);
});
test('vegetable image picks requested page after descending price ordering',async()=>{
 const {vegetablePage}=await import('./shop-page.ts');const rows=Array.from({length:35},(_,i)=>({cropName:'crop'+i,price:i,starCode:'STAR'+i}));
 const model=vegetablePage(rows,'图片2','veg','source','code','price');expect(model.entries).toHaveLength(5);expect(model.entries[0]!.name).toBe('crop4');expect(model.entries[0]!.fields[0]![1]).toContain('STAR4');expect(model.pagination).toEqual({page:2,pages:2,total:35});
});
