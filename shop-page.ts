import { string, type CommunityRow } from './community-api.ts';
import { vegetablePrices } from './community-market.ts';
import type { CatalogEntry, CatalogModel } from './catalog.ts';
export function shopPage(rows: readonly CommunityRow[], argument: string, title: string, source: string, codeLabel: string, itemLabel: string, authorLabel: string): CatalogModel {
  const parsed=/^(详细)(?:\s+(\d+))?$|^(\d+)(?:\s+(.*))?$/u.exec(argument);
  const detailed=!!parsed?.[1], requested=Number(parsed?.[2]??parsed?.[3]??1);
  const keyword=parsed ? parsed[4]??'' : argument;
  const name=(r:CommunityRow)=>string(r.itemName??r.item_name).trim();
  const star=(r:CommunityRow)=>string(r.starCode??r.star_code).trim();
  const ordered=rows.filter(r=>name(r)&&(!keyword||name(r).includes(keyword))).toSorted((a,b)=>string(a.createdAt??a.created_at).localeCompare(string(b.createdAt??b.created_at)));
  let entries:CatalogEntry[]=[];
  if(detailed)entries=ordered.map(r=>({name:name(r),fields:[[codeLabel,star(r)],[authorLabel,string(r.authorName??r.author_name)]]}));
  else {
    const seen=new Set<string>(),groups=new Map<string,string[]>();
    for(const r of ordered){const code=star(r);if(!/^[A-Za-z0-9]{4,20}$/u.test(code)||seen.has(name(r)))continue;seen.add(name(r));const items=groups.get(code)??[];items.push(name(r));groups.set(code,items);}
    entries=[...groups].map(([code,names])=>({name:`${codeLabel} ${code}`,fields:[[itemLabel,names.join('、')]]}));
  }
  const total=entries.length,pages=Math.max(1,Math.ceil(total/4)),page=Math.min(pages,Math.max(1,Number.isSafeInteger(requested)?requested:1));
  return {title,source,detailed:true,entries:entries.slice((page-1)*4,page*4),pagination:{page,pages,total}};
}
export function vegetablePage(rows: readonly CommunityRow[], argument: string, title: string, source: string, codeLabel: string, priceLabel: string): CatalogModel {
  const requested=Number(argument.match(/\d+$/u)?.[0]??1);
  const entries:CatalogEntry[]=vegetablePrices(rows).flatMap(([,items])=>items.map(r=>({
    name:string(r.cropName),fields:[[priceLabel,`${priceLabel} ${string(r.price)} · ${codeLabel} ${string(r.starCode)}`]]
  })));
  const total=entries.length,pages=Math.max(1,Math.ceil(total/30)),page=Math.min(pages,Math.max(1,Number.isSafeInteger(requested)?requested:1));
  return {title,source,detailed:false,entries:entries.slice((page-1)*30,page*30),pagination:{page,pages,total}};
}

export function tradePage(rows: readonly CommunityRow[], argument: string, title: string, source: string, labels: { code: string; author: string; price: string; count: string; note: string }): CatalogModel {
  const parsed = /^(\d+)(?:\s+(.+))?$/u.exec(argument);
  const requested = Number(parsed?.[1] ?? 1), keyword = (parsed ? parsed[2] ?? '' : argument).trim();
  const entries: CatalogEntry[] = rows.flatMap(row => {
    const name = string(row.itemName ?? row.item_name).trim();
    if (!name || keyword && !name.includes(keyword)) return [];
    const fields = [[labels.code, string(row.starCode ?? row.star_code)], [labels.author, string(row.authorName ?? row.author_name)],
      [labels.count, string(row.count ?? row.item_count)], [labels.price, string(row.price)], [labels.note, string(row.note ?? row.description)]] as const;
    return [{ name, fields: fields.filter(([, value]) => value !== '') }];
  });
  const total = entries.length, pages = Math.max(1, Math.ceil(total / 4));
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(requested) ? requested : 1));
  return { title, source, detailed: true, entries: entries.slice((page - 1) * 4, page * 4), pagination: { page, pages, total } };
}
