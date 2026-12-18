import { row, string, type CommunityRow } from './community-api.ts';
export async function vegetableTickets(get:(path:string)=>Promise<unknown>) {
 const result:CommunityRow[]=[],seen=new Set<string>();let cursor='';
 for(let page=0;page<30;page++){
  const data=row(await get('/tickets?type=vegetable_price&limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
  const items=data.tickets??data.items;if(Array.isArray(items))result.push(...items.map(row));
  if(!data.hasMore)break;
  const next=string(data.nextCursor);if(!next||seen.has(next))throw Error('community-pagination');seen.add(next);cursor=next;
  if(page===29)throw Error('community-pagination');
 }
 return result;
}
export async function shopItems(get:(path:string)=>Promise<unknown>,search='') {
 const result:CommunityRow[]=[],seen=new Set<string>();let cursor='';
 const maxPages=search?200:50;
 for(let page=0;page<maxPages;page++){
  const data=row(await get('/shop/shop/items?limit=100'+(search?'&search='+encodeURIComponent(search):'')+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
  if(Array.isArray(data.items))result.push(...data.items.map(row));
  if(!data.hasMore)return result;
  const next=string(data.nextCursor);if(!next||seen.has(next))throw Error('community-pagination');seen.add(next);cursor=next;
 }
 throw Error('community-pagination');
}
export async function habitatItems(get:(path:string)=>Promise<unknown>) {
 const result:CommunityRow[]=[];
 for(let page=1;page<=20;page++){
  const data=row(await get(`/shop/shop/items?limit=100&page=${page}&search=&habitat=1`));
  if(Array.isArray(data.items))result.push(...data.items.map(row));
  const total=Number(row(data.pagination).totalPages);if(!Number.isFinite(total)||page>=total)break;
  if(page===20)throw Error('community-pagination');
 }
 return result;
}
export function vegetablePrices(tickets:readonly CommunityRow[]) {
 const groups=new Map<string,CommunityRow[]>();
 for(const t of tickets){
  const add=(crop:unknown,raw:unknown)=>{const name=string(crop).trim();if(!name||raw===null||raw===undefined||raw===''||!Number.isFinite(Number(raw)))return;const items=groups.get(name)??[];items.push({cropName:name,price:Number(raw),starCode:string(t.starCode??t.star_code),authorName:string(t.authorName??t.author_name)});groups.set(name,items);};
  add(t.cropName??t.crop_name??t.related_name,t.price??t.related_value);
  let data=t.cropsData??t.crops_data;
  if(typeof data==='string'){try{data=JSON.parse(data);}catch{}if(typeof data==='string'){for(const part of data.split(/[|,;，；\n]+/u)){const m=/^(.+?)\s*[:：]\s*(-?\d+(?:\.\d+)?)\s*$/u.exec(part.trim());if(m)add(m[1],m[2]);}}}
  const d=row(data);if(Array.isArray(d.crops)&&Array.isArray(d.prices))d.crops.forEach((crop,i)=>add(crop,(d.prices as unknown[])[i]));
 }
 return [...groups].map(([crop,items])=>{const seen=new Set<string>();return [crop,items.toSorted((a,b)=>Number(b.price)-Number(a.price)).filter(item=>{const key=string(item.starCode)||JSON.stringify([null,item.price]);if(seen.has(key))return false;seen.add(key);return true;}).slice(0,10)] as const;}).sort((a,b)=>Number(b[1][0]?.price??-1)-Number(a[1][0]?.price??-1));
}

export function habitatSummary(items:readonly CommunityRow[]){
 const grouped=new Map<string,string[]>();
 for(const item of items){const name=string(item.item_name??item.itemName).trim(),code=string(item.star_code??item.starCode).trim();if(!name||!code)continue;const codes=grouped.get(name)??[];if(!codes.includes(code)&&codes.length<3)codes.push(code);grouped.set(name,codes);}
 return [...grouped].map(([item_name,codes])=>({item_name,star_code:codes.join('、')}));
}

export async function tradeItems(get:(path:string)=>Promise<unknown>,path:string,search='') {
 const result:CommunityRow[]=[],seen=new Set<string>();let cursor='';
 for(let page=0;page<400;page++){
  const data=row(await get(path+'?limit=100'+(search?'&search='+encodeURIComponent(search):'')+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
  if(Array.isArray(data.items))result.push(...data.items.map(row));
  if(!data.hasMore)return result;
  const next=string(data.nextCursor);if(!next||seen.has(next))throw Error('community-pagination');seen.add(next);cursor=next;
 }
 throw Error('community-pagination');
}
