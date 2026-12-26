import { ProfileError } from '@lotus-yunzai/account';
import { createProfileHoyoClient } from '@lotus-yunzai/hoyo-client';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import type { CommandModule, CommandReply } from '../../lib/commands.ts';
import { createPlanetBusinessAccess, type PlanetBusinessOptions } from './business-scope.ts';
import { selectOwnedPlanetRole } from './role-selection.ts';
import { createCommunityState } from './community-state.ts';
import { createOfficialMarketSession, OfficialMarketError, officialMarketPage, type OfficialMarketItem } from './official-market-api.ts';
import catalog from './i18n/zh-CN.json';

const translate = createTranslator('planet', catalog.messages);
const t = (key: string, values?: Record<string, string | number>) => translate('market.' + key, values);
const prefix = /^(?:[&＆]|#(?:星布谷地|星布|杏鲍菇)|planet|pp|p)\s*/iu;
const itemText = (item: OfficialMarketItem) => item.price !== undefined ? t('item', { name: item.name, price: item.price })
  : item.multiplier !== undefined ? t('multiplier', { name: item.name, change: (item.multiplier >= 100 ? '+' : '') + (item.multiplier - 100) + '%' }) : item.name;
function reply(title: string, entries: readonly string[]): CommandReply {
  if (!entries.length) return t('empty', { title });
  return entries.length === 1 ? title + '\n' + entries[0] : { type: 'forward', nodes: entries.map(entry => title + '\n' + entry), batchSize: 20 };
}

export function createOfficialMarketCommands(options: {
  readonly signal: AbortSignal;
  readonly profileDirectory?: string;
  readonly directory?: string;
  readonly hoyoTransport?: HoyoTransport;
} & PlanetBusinessOptions): CommandModule & { dispose(): void } {
  const access = createPlanetBusinessAccess(options.profileDirectory, options.signal, options.profileScope), profiles = access.profiles;
  const transport = options.hoyoTransport ?? fetch, client = createProfileHoyoClient(profiles, transport);
  let database: ReturnType<typeof createCommunityState> | undefined, closed = false;
  const inflight = new Set<string>();
  const close = () => { closed = true; database?.close(); database = undefined; };
  access.signal.addEventListener('abort', close, { once: true });
  return { name: '@lotus-yunzai/planet-official-market', commands: {}, dispose() { close(); access.signal.removeEventListener('abort', close); }, async fallback(message, context) {
    if (!prefix.test(message)) return;
    let command = message.replace(prefix, '').trim();
    const profile = /\s+档案\s*([1-9]\d{0,2})$/u.exec(command), id = Number(profile?.[1] ?? 1);
    if (profile) command = command.slice(0, profile.index).trim();
    const publish = /^市集发布\s+(菜价|商品|种子)(?:\s+(含星空码))?$/u.exec(command);
    const prices = /^菜价\s+官方(?:\s+(.{1,64}))?$/u.exec(command);
    const kind = command === '自家菜市' ? 'home' : command === '市集发布' ? 'posts' : command === '星空码 同步' ? 'code' : prices ? 'prices' : publish ? 'publish' : undefined;
    if (!kind) return /^(?:自家菜市|市集发布)(?:\s|$)/u.test(command) ? t('invalid') : undefined;
    if (context.isDelegated) return t('permission');
    if (publish?.[1] === '种子') return t('seedUnavailable', { url: officialMarketPage });
    const actor = access.identity(context, message), owner = actor?.owner;
    if (!owner) return t('missingProfile', { id });
    const key = owner + ':' + id;
    if (inflight.has(key)) return t('rate');
    const signal = AbortSignal.any([access.signal, context.privateCredentialSignal ?? access.signal, AbortSignal.timeout(100_000)]);
    let writing = false;
    inflight.add(key);
    try {
      await actor.verify();
      const bound = await client.fetchBoundCheckinRoles(await profiles.accountContext(owner, id), 'hyg', signal);
      const account = bound.context, role = await selectOwnedPlanetRole(profiles, account, bound.roles, 'first');
      if (!role) return t('missingProfile', { id });
      const verify = async () => {
        signal.throwIfAborted(); await actor.verify(); access.verifyCurrent();
        if (closed || (await profiles.accountContext(owner, id)).revision !== account.revision) throw new ProfileError('changed', 'planet-official-market-profile');
      };
      await verify();
      const session = await createOfficialMarketSession({ ...account, role }, transport, { signal, verify, onPublish: () => { writing = true; } });
      if (kind === 'publish') {
        const published = await session.publish(publish![1] === '菜价' ? 'Crop' : 'Goods', Boolean(publish![2]));
        await verify();
        return t('published', { id: published.id });
      }
      if (kind === 'posts') {
        const posts = await session.posts(); await verify();
        return reply(t('posts'), posts.map(post => t('post', { type: [t(post.type === 'crop' ? 'crops' : post.type === 'goods' ? 'goods' : 'seeds'), t(post.stale ? 'previous' : 'current')].join(' · '), id: post.id, items: post.items.map(itemText).join('、') })));
      }
      if (kind === 'prices') {
        const keyword = prices![1]?.trim() ?? '', entries = await session.prices(); await verify();
        const seen = new Set<string>();
        const selected = entries.filter(entry => !entry.stale && (!keyword || entry.item.name.includes(keyword)))
          .toSorted((a, b) => (b.item.price ?? 0) - (a.item.price ?? 0))
          .filter(entry => { const key = entry.item.id + ':' + (entry.visitCode ?? entry.uid); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 100);
        return reply(t('prices'), selected.map(entry => [itemText(entry.item), 'UID ' + entry.uid,
          entry.visitCode ? t('starCode') + '：' + entry.visitCode : undefined].filter(Boolean).join('\n')));
      }
      const home = await session.home(); await verify();
      if (kind === 'code') {
        if (!home.visitCode) return t('codeUnavailable');
        database ??= createCommunityState(options.profileScope ? access.dataDirectory : options.directory ?? access.dataDirectory, { current: access.current });
        database.setCode(owner, id, role.uid, home.visitCode);
        return t('codeSaved', { code: home.visitCode });
      }
      const groups: string[] = [];
      for (const [label, items, seconds] of [[t('crops'), home.crops, home.cropRefresh], [t('goods'), home.goods, undefined]] as const) {
        groups.push([label, items.length ? items.map(itemText).join('\n') : t('empty', { title: label }), seconds === undefined ? undefined : t('refresh', { seconds })].filter(Boolean).join('\n'));
      }
      if (home.cropPriceFromMuip) groups.unshift(t('priceUnavailable'));
      if (home.visitCode) groups.push(t('starCode') + '：' + home.visitCode);
      return reply(t('home'), groups);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProfileError) return writing ? t('writeFailure', { url: officialMarketPage }) : t(error.code === 'changed' ? 'changed' : 'missingProfile', { id });
      if (error instanceof OfficialMarketError && ['expired', 'risk', 'rate'].includes(error.code)) return t(error.code, { url: officialMarketPage });
      if (error instanceof OfficialMarketError && error.code === 'unavailable') return t('unavailable');
      if (error instanceof OfficialMarketError && error.code === 'visit-code') return t('codeUnavailable');
      if (error instanceof OfficialMarketError && error.code === 'seed-unavailable') return t('seedUnavailable', { url: officialMarketPage });
      return t(writing ? 'writeFailure' : 'failed', { url: officialMarketPage });
    } finally { inflight.delete(key); }
  } };
}
