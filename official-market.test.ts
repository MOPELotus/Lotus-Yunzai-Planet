import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOfficialMarketCommands } from './official-market.ts';
import { createCommunityState } from './community-state.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
import { createProfileStore } from '@lotus-yunzai/account';
import { issueScopedBusinessIdentity } from '../../lib/scoped-business-identity.ts';
import { protocolConversationKey, type ProtocolIncomingMessage } from '../../lib/adapters/optional-protocol.ts';

const roles = [{ game_biz: 'hyg_cn', game_uid: '100000042', region: 'prod_gf_cn', nickname: 'Other', is_chosen: true },
  { game_biz: 'hyg_cn', game_uid: '100000043', region: 'prod_gf_cn', nickname: 'Selected' }];
const home = { crops: [{ item_id: 1, name: '苹果', price: 123 }], seeds: [{ item_id: 2, name: '种子' }], goods: [{ item_id: 3, name: '灯' }], visit_code: { available: true, code: 'STAR0043' } };
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'planet-market-')), profileDirectory = join(directory, 'users'), stateDirectory = join(directory, 'state');
  await mkdir(profileDirectory);
  const profileFile = join(profileDirectory, '42.yaml');
  const profile = { user: { qq: '42' }, profile: { id: 1 }, account: { stuid: '123', ltuid: '123', stoken: 'fixture', cookie: 'ltuid=123;cookie_token=fixture', current_uid: { hyg: '100000043' } } };
  await Bun.write(profileFile, Bun.YAML.stringify(profile));
  const abort = new AbortController(), calls: { path: string; body: unknown; cookie: string | null }[] = [];
  let owned = true, currentHome: unknown = home, hook = async (_path: string) => {};
  const module = createOfficialMarketCommands({ signal: abort.signal, profileDirectory, directory: stateDirectory, hoyoTransport: async (url, init) => {
    calls.push({ path: url.pathname + url.search, body: init.body ? JSON.parse(String(init.body)) : undefined, cookie: new Headers(init.headers).get('Cookie') });
    await hook(url.pathname);
    if (url.pathname.includes('getUserGameRoles')) return Response.json({ retcode: 0, data: { list: owned ? roles : roles.slice(0, 1) } });
    if (url.pathname.endsWith('/login/account')) return Response.json({ retcode: 0, data: { game_uid: '100000043', region: 'prod_gf_cn' } }, { headers: { 'Set-Cookie': 'e_hyg_token=fixture-session; Domain=.mihoyo.com; Path=/; Secure' } });
    if (url.pathname.endsWith('/shop/home')) return Response.json({ retcode: 0, data: currentHome });
    if (url.pathname.endsWith('/market/publish') || url.pathname.endsWith('/goods/publish')) return Response.json({ retcode: 0, data: { publish_id: 77, batch_id: 1 } });
    if (url.pathname.endsWith('/market/my_posts')) return Response.json({ retcode: 0, data: { posts: [{ type: 'crop', publish_id: 77, items: home.crops, stale_period: false }, { type: 'Seed', publish_id: 76, items: home.seeds, stale_period: true }, { type: 'goods', publish_id: 78, items: home.goods }] } });
    if (url.pathname.endsWith('/market/list')) return Response.json({ retcode: 0, data: { entries: [
      { item: home.crops[0], publisher: { uid: '100000044' }, visit_code: 'STAR0044' },
      { item: { ...home.crops[0], price: 100 }, publisher: { uid: '100000044' }, visit_code: 'STAR0044' },
      { item: { ...home.crops[0], price: 999 }, publisher: { uid: '100000045' }, stale_period: true },
      { item: { item_id: 4, name: '竹笋', price: 90 }, publisher: { uid: '100000046' } },
    ] } });
    throw Error('unexpected fixture endpoint');
  } });
  const context = { user_id: 42 } as MessageFallbackContext;
  return { directory, stateDirectory, calls, context, module, profile, profileFile, abort, setHome(value: unknown) { currentHome = value; }, setOwned(value: boolean) { owned = value; }, setHook(value: typeof hook) { hook = value; }, async close() { module.dispose(); abort.abort(); await rm(directory, { recursive: true, force: true }); } };
}

test('personal home and published entries follow the selected owned UID and distinguish stale posts', async () => {
  const f = await fixture();
  try {
    const home = JSON.stringify(await f.module.fallback!('&自家菜市 档案1', f.context));
    expect(home).toContain('苹果'); expect(home).toContain('灯'); expect(home).toContain('STAR0043');
    const posts = JSON.stringify(await f.module.fallback!('&市集发布', f.context));
    expect(posts).toContain('77'); expect(posts).toContain('本期'); expect(posts).toContain('上一期');
    const login = f.calls.filter(c => c.path.endsWith('/login/account'));
    expect(login).toHaveLength(2); expect(login[0]!.body).toMatchObject({ uid: '100000043' });
    f.setOwned(false); const before = f.calls.filter(c => c.path.includes('/hyg_wet_market/')).length;
    expect(String(await f.module.fallback!('&自家菜市', f.context))).toContain('档案');
    expect(f.calls.filter(c => c.path.includes('/hyg_wet_market/'))).toHaveLength(before);
  } finally { await f.close(); }
});

test('explicit publish uses game data and only shares visit code on the explicit option', async () => {
  const f = await fixture();
  try {
    expect(String(await f.module.fallback!('&市集发布 菜价', f.context))).toContain('77');
    expect(String(await f.module.fallback!('&市集发布 商品 含星空码', f.context))).toContain('77');
    expect(f.calls.filter(c => c.path.includes('/market/publish') || c.path.includes('/goods/publish')).map(c => c.body)).toEqual([{ type: 'Crop', with_visit_code: false }, { with_visit_code: true }]);
    const before = f.calls.length;
    expect(String(await f.module.fallback!('&市集发布 菜价 999', f.context))).toContain('参数');
    expect(String(await f.module.fallback!('&市集发布 菜价', { ...f.context, isDelegated: true }))).toContain('本人');
    expect(String(await f.module.fallback!('&市集发布 种子', f.context))).toContain('未开放');
    expect(f.calls).toHaveLength(before);
  } finally { await f.close(); }
});

test('fallback crop multipliers are labelled as reference and block publishing before any business POST', async () => {
  const f = await fixture();
  try {
    f.setHome({ ...home, crop_price_from_muip: true, crops: [{ item_id: 1, name: '苹果', price: 999, price_multiplier: 120 }] });
    const reply = JSON.stringify(await f.module.fallback!('&自家菜市', f.context));
    expect(reply).toContain('+20'); expect(reply).not.toContain('999'); expect(reply).toContain('实际菜价');
    expect(String(await f.module.fallback!('&市集发布 菜价', f.context))).toContain('未提交');
    expect(f.calls.some(c => c.path.includes('/market/publish'))).toBe(false);
  } finally { await f.close(); }
});

test('profile changes after the publish was sent preserve the uncertain result notice', async () => {
  const f = await fixture();
  try {
    f.setHook(async path => { if (path.endsWith('/market/publish')) await Bun.write(f.profileFile, Bun.YAML.stringify({ ...f.profile, account: { ...f.profile.account, cookie: 'ltuid=123;cookie_token=changed' } })); });
    expect(String(await f.module.fallback!('&市集发布 菜价', f.context))).toContain('核对');
    expect(f.calls.filter(call => call.path.includes('/market/publish'))).toHaveLength(1);
  } finally { await f.close(); }
});

test('explicit official code sync only stores the current profile selected role and never a temporary cookie', async () => {
  const f = await fixture();
  try {
    expect(String(await f.module.fallback!('&星空码 同步', f.context))).toContain('STAR0043');
    const db = createCommunityState(f.stateDirectory);
    try { expect(db.code('42', 1, '100000043')).toBe('STAR0043'); expect(db.code('42', 1, '100000042')).toBeUndefined(); expect(db.code('42', 2, '100000043')).toBeUndefined(); } finally { db.close(); }
    expect(await Bun.file(f.profileFile).text()).not.toContain('fixture-session');
    expect(f.calls.every(call => call.path.includes('getUserGameRoles') || call.path.startsWith('/common/badge/') || call.path.startsWith('/event/hyg_wet_market/'))).toBe(true);
  } finally { await f.close(); }
});

test('official price supplement filters old periods and search locally without changing the community route', async () => {
  const f = await fixture();
  try {
    const prices = JSON.stringify(await f.module.fallback!('&菜价 官方 苹果', f.context));
    expect(prices).toContain('好星友市集'); expect(prices).toContain('123'); expect(prices).toContain('STAR0044');
    expect(prices).not.toContain('999'); expect(prices).not.toContain('竹笋'); expect(prices).not.toContain('fixture-session');
    expect(await f.module.fallback!('&菜价', f.context)).toBeUndefined();
    expect(f.calls.filter(call => call.path.includes('/market/list'))).toHaveLength(1);
  } finally { await f.close(); }
});

test('account changes during authentication stop before publishing and identity cancellation stops local sync', async () => {
  const f = await fixture();
  try {
    f.setHook(async path => { if (path.endsWith('/login/account')) await Bun.write(f.profileFile, Bun.YAML.stringify({ ...f.profile, account: { ...f.profile.account, cookie: 'ltuid=123;cookie_token=changed' } })); });
    expect(String(await f.module.fallback!('&市集发布 菜价', f.context))).toContain('变更');
    expect(f.calls.some(call => call.path.includes('/market/publish'))).toBe(false);
  } finally { await f.close(); }
  const g = await fixture();
  try {
    const cancel = new AbortController();
    g.setHook(async path => { if (path.endsWith('/shop/home')) cancel.abort(); });
    expect(await g.module.fallback!('&星空码 同步', { ...g.context, privateCredentialSignal: cancel.signal })).toBeUndefined();
    expect(await Bun.file(join(g.stateDirectory, 'community.sqlite')).exists()).toBe(false);
  } finally { await g.close(); }
});

test('opaque identity code synchronization stays in its issued store and rejects a different protocol actor', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'planet-market-opaque-')), profileDirectory = join(directory, 'profiles'), dataRoot = join(directory, 'business');
  await mkdir(profileDirectory);
  const principal = 'a'.repeat(64), owner = 'qqbot_' + principal, abort = new AbortController();
  await Bun.write(join(profileDirectory, owner + '.yaml'), Bun.YAML.stringify({ user: { qq: owner }, profile: { id: 1 }, account: { ltuid: '123', stuid: '123', stoken: 'fixture', cookie: 'ltuid=123;cookie_token=fixture', current_uid: { hyg: '100000043' } } }));
  let active = true, calls = 0;
  const store = createProfileStore(profileDirectory, { scopedOwner: owner, current: () => active });
  const message: ProtocolIncomingMessage = { scope: { adapter: 'qqbot', instance: 'fixture', platform: 'qq', account: 'fixture-app' }, conversation: { kind: 'private', transportKind: 'c2c', id: 'fixture-conversation' }, actor: 'opaque-owner', messageId: 'fixture', parts: [] };
  const scope = issueScopedBusinessIdentity({ realmKey: 'b'.repeat(64), principal, conversationKey: protocolConversationKey(message), protocolActor: message.actor, authRevision: 'fixture-1', permissions: [], store, dataRoot, storageOwnerKey: owner, current: () => active, signal: abort.signal });
  const context = { profileOwner: scope, protocolMessage: message } as MessageFallbackContext;
  const module = createOfficialMarketCommands({ signal: abort.signal, profileScope: scope, hoyoTransport: async url => {
    calls++;
    if (url.pathname.includes('getUserGameRoles')) return Response.json({ retcode: 0, data: { list: roles } });
    if (url.pathname.endsWith('/login/account')) return Response.json({ retcode: 0, data: { game_uid: '100000043', region: 'prod_gf_cn' } });
    if (url.pathname.endsWith('/shop/home')) return Response.json({ retcode: 0, data: home });
    throw Error('unexpected fixture network');
  } });
  try {
    expect(String(await module.fallback!('&星空码 同步', context))).toContain('STAR0043');
    const db = createCommunityState(join(dataRoot, 'planet'));
    try { expect(db.code(owner, 1, '100000043')).toBe('STAR0043'); expect(db.code('42', 1, '100000043')).toBeUndefined(); } finally { db.close(); }
    const before = calls;
    await expect(module.fallback!('&自家菜市', { ...context, protocolMessage: { ...message, actor: 'different' } })).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(before);
    active = false; abort.abort();
    await expect(module.fallback!('&市集发布 菜价', context)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(before);
  } finally { module.dispose(); abort.abort(); await rm(directory, { recursive: true, force: true }); }
});
