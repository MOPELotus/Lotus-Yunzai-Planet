import { selectOwnedPlanetRole } from './role-selection.ts';
import { createPlanetBusinessAccess, type PlanetBusinessOptions } from './business-scope.ts';
import type { ProtocolBusinessTaskHandler } from '../../lib/protocol-business-tasks.ts';
import { systemHelpReply } from '../system/help-command.ts';
import { ProfileError } from '@lotus-yunzai/account';
import { createProfileHoyoClient } from '@lotus-yunzai/hoyo-client';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import type { CommandModule, CommandReply, MessageFallbackContext } from '../../lib/commands.ts';
import type { GroupTransport } from '../../lib/adapters/onebot-groups.ts';
import { createCommunityApi, officialInvite, row, string, type CommunityRow } from './community-api.ts';
import { createCommunityState, type ReminderKind } from './community-state.ts';
import { segment } from '../../lib/messages.ts';
import { vegetableTickets, vegetablePrices, shopItems, tradeItems, habitatItems, habitatSummary } from './community-market.ts';
import { shopSearch, shopPage, vegetablePage, tradePage } from './shop-page.ts';
import catalog from './i18n/zh-CN.json';
const translate = createTranslator('planet', catalog.messages);
const communityText = (key:string, data?:Record<string,string|number>) => translate(`community.${key}`,data);
const prefix = /^(?:[&＆]|#(?:星布谷地|星布|杏鲍菇)|planet|pp|p)\s*/iu;
const reminderKinds: Record<string,ReminderKind> = { 活动:'activity',菜价:'veg',截止:'deadline',资讯:'news',生日:'birthday' };
const listPaths = { 菜价:'/tickets?type=vegetable_price&limit=50',商店:'/shop/shop/items?limit=200',花卉种子:'/featured-flowers?limit=100',寄售:'/shop/consignment/items?limit=200',求购:'/shop/wanted/items?limit=200',组队:'/team-up?limit=60',排行:'/rankings/top',社区活动:'/activities?limit=50',邀请码:'/invites',谷地工坊:'/planet-share?limit=60' };
const labels = { 菜价:'veg',商店:'shop',花卉种子:'seeds',寄售:'consignment',求购:'wanted',组队:'team',排行:'ranking',社区活动:'activities',邀请码:'invites',谷地工坊:'workshop',公告:'official',热帖:'hot',攻略帖:'guide',资讯:'news',智能问答:'qa' };
function rows(data:unknown): CommunityRow[] { if(Array.isArray(data))return data.map(row);const d=row(data);if(Array.isArray(d.groups))return d.groups.flatMap(group=>{const g=row(group),size=row(g.size);return rows(size.items??g.items).map(item=>({...item,category:g.category}));});for(const k of ['items','tickets','rankings','list'])if(Array.isArray(d[k]))return (d[k] as unknown[]).map(row);return []; }
function number(value:string|undefined,min=0,max=1_000_000) { const n=Number(value);if(!value||!Number.isFinite(n)||n<min||n>max)return;return n; }
function safeUrl(value:unknown) { try { const u=new URL(string(value));return u.protocol==='https:'&&!u.username&&!u.password?u.href:''; }catch{return '';} }
function compact(value:unknown) { return string(value,500).replace(/\s+/gu,' ').trim(); }
function lines(item:CommunityRow): string {
  const fields: [string,unknown][] = [
    ['id',item.id],['item',item.item_name??item.itemName??item.related_name??item.flower??item.creature_name??item.species],['title',item.title],['note',item.content??item.description??item.detail],
    ['author',item.author_name??item.authorName??item.player_name??item.uploaderName??item.author],['starCode',item.star_code??item.starCode],['price',item.price??item.related_value],
    ['count',item.item_count??item.count],['size',item.size??item.size_cm??item.sizeCm??item.size_value],['catchCount',item.catch_count??item.catchCount],
    ['game',item.game],['participants',item.max_players??item.maxPlayers],['start',item.start_at??item.startAt??item.start_time],['end',item.end_at??item.endAt??item.end_time],
    ['reward',item.reward],['link',safeUrl(item.url??item.link)],
  ];
  if(item.code)fields.unshift(['invites',item.code]);
  return fields.filter(([,value])=>value!==null&&value!==undefined&&value!=='').map(([key,value])=>`${communityText(key)}：${compact(value)}`).join('\n');
}
function forward(title:string,entries:readonly string[]): CommandReply { if(!entries.length)return communityText('empty',{title});if(entries.length===1)return `${title}\n${entries[0]}`;return {type:'forward',nodes:entries.map(entry=>`${title}\n${entry}`),batchSize:30}; }
export function createCommunityCommands(options:{signal:AbortSignal;directory?:string;profileDirectory?:string;hoyoTransport?:HoyoTransport;transport?:HoyoTransport;groups?:GroupTransport;now?:()=>number;renderShop?:typeof import('./catalog-card.ts').renderCatalogCards} & PlanetBusinessOptions): CommandModule & { dispose(): void; runReminders(): Promise<void> } {
  const access=createPlanetBusinessAccess(options.profileDirectory,options.signal,options.profileScope),profiles=access.profiles;
  options={...options,signal:access.signal};
  const client=createProfileHoyoClient(profiles,options.hoyoTransport??fetch),api=createCommunityApi(options.transport??fetch);
  let state:ReturnType<typeof createCommunityState>|undefined;
  const database=()=>state??=createCommunityState(options.profileScope ? access.dataDirectory : options.directory??access.dataDirectory, {current:access.current});
  const inflight=new Set<string>();let ticking=false,closed=false;
  async function identity(qq:string,id:number,signal:AbortSignal,needsCode=true) {
    const account=await profiles.accountContext(qq,id),roles=await client.fetchCheckinRoles(account,'hyg',signal),role=await selectOwnedPlanetRole(profiles,account,roles,'first');
    if(!role)throw new ProfileError('missing','planet-role');
    const verify=async()=>{signal.throwIfAborted();access.verifyCurrent();if((await profiles.accountContext(qq,id)).revision!==account.revision)throw new ProfileError('changed','planet-profile');};
    await verify();const starCode=database().code(qq,id,role.uid);
    return {uid:role.uid,name:role.nickname,starCode,verify,missingCode:needsCode&&!starCode};
  }
  async function news(kind:'official'|'hot'|'guide',signal:AbortSignal) { return (await api.news(kind,signal)).map(value=>{const post=row(value.post??value),id=string(post.post_id);const created=Number(post.created_at),publishedAt=Number.isFinite(created)&&created>0?created*1000:undefined;return {id,publishedAt,title:compact(post.subject),url:/^\d+$/u.test(id)?`https://www.miyoushe.com/planet/article/${id}`:''};}); }
  async function reminderMessages(kind:ReminderKind,now:number,signal:AbortSignal,since?:number) {
    const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now).split(':').map(Number),hour=parts[0],minute=parts[1]??0;
    const get=(path:string)=>path===listPaths.菜价?vegetableTickets(p=>api.get(p,signal)):api.get(path,signal);
    const messages:{identity:string;text:string;publishedAt?:number}[]=[];
    if(kind==='news'){
      if(since===undefined)return messages;
      for(const entry of (await news('official',signal)).sort((a,b)=>(a.publishedAt??0)-(b.publishedAt??0)))if(entry.id&&entry.publishedAt!==undefined&&entry.publishedAt>since)messages.push({identity:entry.id,publishedAt:entry.publishedAt,text:communityText('newsReminder',{lines:[entry.title,entry.url].filter(Boolean).join('\n')})});
    }
    if(kind==='veg'&&(hour===11||hour===19)&&minute<10)messages.push({identity:`${date}:${hour}`,text:communityText('vegReminder',{lines:vegetablePrices(await vegetableTickets(get)).flatMap(([,items])=>items).map(lines).join('\n\n')})});
    if(kind==='activity'||kind==='deadline')for(const entry of rows(await get(listPaths.社区活动))) {
      const time=string(kind==='activity'?entry.start_at??entry.startAt??entry.start_time:entry.end_at??entry.endAt??entry.end_time);
      const parsed=Date.parse(/(?:Z|[+-]\d\d:\d\d)$/u.test(time)?time:time.includes('T')?time+'+08:00':time.replace(' ','T')+'+08:00');
      const remaining=parsed-now,offset=kind==='activity'?3_600_000:86_400_000;
      if(remaining>0&&remaining<=offset&&remaining>offset-600_000)messages.push({identity:`${string(entry.id)}:${time}`,text:communityText(kind==='activity'?'activitySoon':'deadlineSoon',{title:compact(entry.title),time,link:safeUrl(entry.link)})});
    }
    if(kind==='birthday'&&hour===9&&minute<10){
      const data=await import('./assets/data/neighbors.json');const neighbors=Array.isArray(data.default.items)?data.default.items:[];
      const monthDay=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit'}).format(now).replace('/','-');
      for(const item of neighbors as CommunityRow[])if((()=>{const b=string(item.birthday),m=/^(\d{1,2})月(\d{1,2})日$/u.exec(b);return m?`${m[1]!.padStart(2,'0')}-${m[2]!.padStart(2,'0')}`:b;})()===monthDay)messages.push({identity:`${date}:${string(item.name)}`,text:communityText('birth',{name:string(item.name)})});
    }
    return messages;
  }
  async function tick() {
    if(ticking||closed||options.signal.aborted||!options.groups)return;ticking=true;
    try {
      const subscriptions=database().reminders();if(!subscriptions.length)return;
      const online=new Set(options.groups.onlineBots()),now=(options.now??Date.now)();
      const signal=AbortSignal.any([options.signal,AbortSignal.timeout(100_000)]);
      for(const sub of subscriptions) {try {
        if(!online.has(sub.bot))continue;
        const since=sub.kind==='news'?database().newsSince(sub.bot,sub.group_id):undefined;
        if(sub.kind==='news'&&since===undefined){database().setNewsSince(sub.bot,sub.group_id,now);continue;}
        const messages=await reminderMessages(sub.kind,now,signal,since);
        for(const message of messages){if(closed||options.signal.aborted)break;if(database().sent(sub.bot,sub.group_id,sub.kind,message.identity)||(sub.kind==='news'&&message.publishedAt!==undefined&&database().newsSeen(sub.bot,sub.group_id,message.publishedAt,message.identity)))continue;if(sub.kind==='news'&&message.publishedAt!==undefined)database().markNews(sub.bot,sub.group_id,message.publishedAt,message.identity);database().mark(sub.bot,sub.group_id,sub.kind,message.identity);await options.groups.sendGroup(sub.bot,sub.group_id,message.text);}
      }catch{continue;}}
      database().prune();
    }catch{}finally{ticking=false;if(closed){state?.close();state=undefined;}}
  }
  const scopedReminder:ProtocolBusinessTaskHandler=async({payload,signal,notify})=>{
    if(closed)return;
    access.verifyCurrent();
    const value=row(payload),kind=value.kind;
    if(!access.conversationKey||!options.profileScope?.allows('game-settings')||!Object.values(reminderKinds).includes(kind as ReminderKind))return;
    const active=database().scopedReminders(access.conversationKey).find(entry=>entry.kind===kind);
    if(!active||active.since!==value.enabledAt)return;
    const combined=AbortSignal.any([access.signal,signal,AbortSignal.timeout(100_000)]);
    for(const message of await reminderMessages(active.kind,(options.now??Date.now)(),combined,active.since)){
      if(closed)return;combined.throwIfAborted();access.verifyCurrent();
      if(database().scopedSent(access.conversationKey,active.kind,message.identity)||(active.kind==='news'&&message.publishedAt!==undefined&&database().scopedNewsSeen(access.conversationKey,message.publishedAt,message.identity)))continue;
      if(active.kind==='news'&&message.publishedAt!==undefined)database().markScopedNews(access.conversationKey,message.publishedAt,message.identity);
      // A transport failure is an uncertain send: claim before notify, never replay blindly.
      database().markScoped(access.conversationKey,active.kind,message.identity);
      await notify(message.text);access.verifyCurrent();
    }
  };
  const timer=options.groups?setInterval(()=>{void tick();},60_000):undefined;timer?.unref();
  const stop=()=>{closed=true;if(timer)clearInterval(timer);if(!ticking){state?.close();state=undefined;}};
  options.signal.addEventListener('abort',stop,{once:true});
  return {name:'@lotus-yunzai/planet-community',commands:{},protocolTasks:{'planet.community-reminder':scopedReminder},runReminders:tick,dispose(){stop();options.signal.removeEventListener('abort',stop);},async fallback(message,context){
    if(!prefix.test(message))return;let command=message.replace(prefix,'').trim();
    const profile=/\s+档案\s*([1-9]\d{0,2})$/u.exec(command),id=Number(profile?.[1]??1);if(profile)command=command.slice(0,profile.index).trim();
    if(command==='社区帮助')return systemHelpReply();
    const matched=/^(星空码|绑定信息|提醒|智能问答|公告|热帖|攻略帖|资讯|菜价|商店|花卉种子|寄售|求购|组队|排行|社区活动|邀请码|谷地工坊)(?:\s+(.*))?$/su.exec(command);if(!matched)return;
    const kind=matched[1]!,argument=matched[2]?.trim()??'',title=communityText(labels[kind as keyof typeof labels]??'community'),signal=AbortSignal.any([options.signal,context.privateCredentialSignal??options.signal,AbortSignal.timeout(100_000)]);
    const actor=access.identity(context, message),qq=actor?.owner??'',session=`${qq}:${id}`;
    let writing=false;
    try {
      if(kind==='提醒') {
        if(options.profileScope?.kind==='qqbot'){
          if(context.message_type!=='group'||!access.conversationKey)return communityText('groupOnly');
          const toggle=/^(开|关)\s*(活动|菜价|截止|资讯|生日)$/u.exec(argument);
          if(toggle){
            if(context.isDelegated||!options.profileScope.allows('game-settings'))return communityText('permission');
            if(!context.protocolDelivery?.available)return communityText('failure',{title});
            const reminder=reminderKinds[toggle[2]!]!,key=`planet:community:${reminder}`,enabledAt=(options.now??Date.now)();
            const saved=toggle[1]==='开'?await context.protocolDelivery.subscribe({key,scope:'conversation-singleton',type:'planet.community-reminder',intervalMs:60_000,payload:{kind:reminder,enabledAt}}):await context.protocolDelivery.unsubscribe(key,'conversation-singleton','planet.community-reminder');
            access.verifyCurrent();if(!saved)return communityText('failure',{title});
            database().setScopedReminder(access.conversationKey,reminder,toggle[1]==='开'?enabledAt:undefined);
            return communityText('reminderSaved',{title:communityText(reminder),state:communityText(toggle[1]==='开'?'on':'off')});
          }
          if(argument&&argument!=='设置')return communityText('invalid');
          const enabled=new Set(database().scopedReminders(access.conversationKey).map(entry=>entry.kind));
          return communityText('reminderStatus',{lines:Object.values(reminderKinds).map(k=>`${communityText(k)}：${communityText(enabled.has(k)?'on':'off')}`).join('\n')});
        }

        if(!context.group_id||!context.self_id)return communityText('groupOnly');
        const toggle=/^(开|关)\s*(活动|菜价|截止|资讯|生日)$/u.exec(argument);
        if(toggle){if(!(context.isMaster||context.member?.is_admin||context.member?.is_owner)||context.isDelegated)return communityText('permission');database().setReminder(context.self_id,context.group_id,reminderKinds[toggle[2]!]!,toggle[1]==='开');if(toggle[1]==='开'&&toggle[2]==='资讯')database().setNewsSince(context.self_id,context.group_id,(options.now??Date.now)());return communityText('reminderSaved',{title:communityText(reminderKinds[toggle[2]!]!),state:communityText(toggle[1]==='开'?'on':'off')});}
        if(argument&&argument!=='设置')return communityText('invalid');
        const enabled=new Set(database().reminders().filter(r=>r.bot===context.self_id&&r.group_id===context.group_id).map(r=>r.kind));return communityText('reminderStatus',{lines:Object.values(reminderKinds).map(k=>`${communityText(k)}：${communityText(enabled.has(k)?'on':'off')}`).join('\n')});
      }
      if(kind==='星空码'||kind==='绑定信息') {
        if(!actor)return communityText('missingProfile',{id});await actor.verify();
        const owner=await identity(qq,id,signal,false);if(!owner)return communityText('missingProfile',{id});
        if(!argument)return communityText('bindInfo',{name:owner.name,uid:owner.uid,code:owner.starCode??communityText('unknown')});
        if(kind==='绑定信息'||!/^[A-Za-z0-9]{4,16}$/u.test(argument)||context.isDelegated)return communityText('invalid');
        await owner.verify();database().setCode(qq,id,owner.uid,argument);return communityText('saved');
      }
      if(['公告','热帖','攻略帖','资讯'].includes(kind)){const items=kind==='资讯'?(await Promise.all([news('official',signal),news('hot',signal)])).flat():await news(kind==='热帖'?'hot':kind==='攻略帖'?'guide':'official',signal);return forward(title,[...new Map(items.map(n=>[n.id,n])).values()].slice(0,3).map(n=>[n.title,n.url].filter(Boolean).join('\n')));}
      if(kind==='智能问答') {if(!argument||argument.length>1000)return communityText('invalid');const answer=row(await api.post('/ai-qa/chat',{question:argument,message:argument},signal));return string(answer.answer??answer.reply??answer.content??answer.text,12000)||communityText('qaEmpty');}
      if(kind==='社区活动'&&/^\d+$/u.test(argument)) {const data=row(await api.get('/activities/'+argument,signal));return forward(title,[lines(row(data.item??data))]);}
      const publish=/^发布\s+(.+)$/su.exec(argument),joinTeam=kind==='组队'?/^加入\s+(\d+)$/u.exec(argument):null,ranking=kind==='排行'?/^提交\s+(\S+)\s+(\d+(?:\.\d+)?)\s+(\d+)$/u.exec(argument):null;
      if(publish||joinTeam||ranking||(kind==='邀请码'&&argument)){
        if(!actor)return communityText('missingProfile',{id});await actor.verify();
        if(context.isDelegated||inflight.has(session))return communityText('invalid');writing=true;inflight.add(session);
        const owner=await identity(qq,id,signal,kind!=='邀请码'&&!joinTeam);if(owner.missingCode)return communityText('missingCode');
        const identityBody={starCode:owner.starCode,authorUid:owner.uid,authorName:owner.name};
        await owner.verify();
        if(kind==='邀请码') {const invite=officialInvite(argument);if(!invite)return communityText('invalid');await api.post('/invites',{...invite,activity:'star_gift',author_name:owner.name},signal);}
        else if(joinTeam)await api.post(`/team-up/${joinTeam[1]}/join`,{uid:owner.uid,nickname:owner.name},signal);
        else if(ranking){
          const size=number(ranking[2],0.01,100_000),count=number(ranking[3],1,1_000_000);if(!size||!count||!Number.isInteger(count))return communityText('invalid');
          const image=typeof context.message==='string'?undefined:context.message?.find(segment=>segment.type==='image');if(!image||image.type!=='image')return communityText('imageRequired');
          const url=string(image.url??row(image.data).url??image.file);if(!url)return communityText('imageRequired');
          const creatureData=await import('./assets/data/creatures.json');const creature=creatureData.default.items.find(item=>item.name===ranking[1]);if(!creature)return communityText('invalid');const category=creature.subcategory==='水生生物'?'鱼类':creature.subcategory==='海岸生物'?'海岸生物':'昆虫';
          await api.submitRanking({type:'ranking',title:`${ranking[1]} - ${size}cm`,content:`${size}cm ×${count}`,...identityBody,additionalData:{itemName:ranking[1],itemCategory:category,category,sizeValue:size,captureCount:count}},url,signal,owner.verify);
        } else if(publish){
          const tokens=publish[1]!.split(/\s+/u);
          if(kind==='商店'){
            const results:string[]=[];
            for(const itemName of new Set(tokens)){
              await owner.verify();
              try{await api.post('/shop/shop/items',{...identityBody,itemName},signal);results.push(`${itemName}：${communityText('submitted')}`);}
              catch{signal.throwIfAborted();await owner.verify();results.push(`${itemName}：${communityText('writeFailure')}`);}
            }
            await owner.verify();return results.join('\n');
          }
          else if(kind==='寄售'||kind==='求购') {const item=tokens[0],count=number(tokens[1],1,1_000_000),price=number(tokens[2]);if(!item||count===undefined||!Number.isInteger(count)||(kind==='寄售'&&price===undefined))return communityText('invalid');await api.post(kind==='寄售'?'/shop/consignment/items':'/shop/wanted/items',{...identityBody,itemName:item,count,...(kind==='寄售'&&{price})},signal);}
          else if(kind==='组队'){const [game,name,players,startAt]=tokens,n=number(players,2,100);if(!game||!name||!n||!Number.isInteger(n)||!startAt||!Number.isFinite(Date.parse(startAt)))return communityText('invalid');await api.post('/team-up',{game,title:name,maxPlayers:n,startAt,uid:owner.uid,starCode:owner.starCode,nickname:owner.name},signal);}
          else if(kind==='菜价'){const preset=await api.get('/admin/vegetable-preset/public',signal),crops=Array.isArray(preset)?preset:rows(preset),prices=tokens.map(token=>number(token));if(prices.length!==crops.length||prices.some(p=>p===undefined||!Number.isInteger(p)))return communityText('invalid');let done=0;try{for(let i=0;i<crops.length;i++){await owner.verify();const crop=typeof crops[i]==='string'?String(crops[i]):string(row(crops[i]).name??row(crops[i]).crop);await api.post('/tickets',{type:'vegetable_price',title:`${crop} ${prices[i]}`,content:`${crop}：${prices[i]}`,...identityBody,additionalData:{cropName:crop,price:prices[i]}},signal);done++;}}catch{return communityText('partial',{done,total:crops.length});}}
          else return communityText('invalid');
        }
        await owner.verify();return communityText('submitted');
      }
      const path=listPaths[kind as keyof typeof listPaths];if(!path)return communityText('invalid');
      let list=kind==='菜价'?await vegetableTickets(p=>api.get(p,signal)):kind==='商店'&&argument==='小栖地相关'?await habitatItems(p=>api.get(p,signal)):kind==='商店'?await shopItems(p=>api.get(p,signal),shopSearch(argument)):(kind==='寄售'||kind==='求购')?await tradeItems(p=>api.get(p,signal),path.split('?')[0]!,shopSearch(argument)):rows(await api.get(path,signal));
      if(kind==='商店'&&argument==='小栖地相关')return forward(`${title} · ${communityText('source')}`,habitatSummary(list).map(lines));
      if(kind==='寄售'||kind==='求购'){
        const model=tradePage(list,argument,title,communityText('source'),{code:communityText('starCode'),author:communityText('author'),price:communityText('price'),count:communityText('count'),note:communityText('note')});
        if(!model.entries.length)return communityText('empty',{title});
        const render=options.renderShop??(await import('./catalog-card.ts')).renderCatalogCards;
        const images=await render(model,signal);return images[0]?segment.image(images[0].png):communityText('empty',{title});
      }
      if(kind==='商店'){
        const model=shopPage(list,argument,title,communityText('source'),communityText('starCode'),communityText('item'),communityText('author'));
        if(!model.entries.length)return communityText('empty',{title});
        const render=options.renderShop??(await import('./catalog-card.ts')).renderCatalogCards;
        const images=await render(model,signal);return images[0]?segment.image(images[0].png):communityText('empty',{title});
      }
      if(kind==='菜价'&&/^图片(?:\s*\d+)?$/u.test(argument)){
        const model=vegetablePage(list,argument,title,communityText('source'),communityText('starCode'),communityText('price'));
        if(!model.entries.length)return communityText('empty',{title});
        const render=options.renderShop??(await import('./catalog-card.ts')).renderCatalogCards;
        const images=await render(model,signal);return images[0]?segment.image(images[0].png):communityText('empty',{title});
      }
      if(kind==='菜价'){const keyword=argument.trim();return forward(`${title} · ${communityText('source')}`,vegetablePrices(list).filter(([crop])=>!keyword||crop.includes(keyword)).map(([crop,items])=>`${crop}\n${items.map(lines).join('\n\n')}`));}
      if(argument)list=list.filter(item=>Object.values(item).some(value=>string(value).includes(argument)));
      return forward(`${title} · ${communityText('source')}`,list.slice(0,200).map(lines));
    }catch(error){if(signal.aborted)return;if(error instanceof ProfileError)return communityText(error.code==='changed'?'changed':'missingProfile',{id});return writing?communityText('writeFailure'):communityText('failure',{title});}
    finally{if(writing)inflight.delete(session);}
  }};
}
