import { expect, test } from 'bun:test';
import { createOfficialMarketSession, normalizeOfficialMarketHome, normalizeOfficialMarketPosts, normalizeOfficialMarketPrices, type OfficialMarketSource } from './official-market-api.ts';

const source = { qq: '42', profileId: 1, revision: 'fixture', account: { cookie: 'account_id=123;cookie_token=fixture' }, device: {},
  role: { uid: '100000042', region: 'prod_gf_cn', gameBiz: 'hyg_cn', nickname: 'Fixture' } } as unknown as OfficialMarketSource;
const home = { crops: [{ item_id: 1, name: '苹果', price: 120 }], seeds: [{ item_id: 2, name: '种子' }], goods: [{ item_id: 3, name: '灯' }],
  visit_code: { available: true, code: 'STAR0042' }, crop_countdown: { remain_seconds: 60 }, seed_countdown: { remain_seconds: 120 } };
const authenticated = () => Response.json({ retcode: 0, data: { game_uid: source.role.uid, region: source.role.region } },
  { headers: [['Set-Cookie', 'e_hyg_token=fixture-session; Domain=.mihoyo.com; Path=/; Secure; HttpOnly'], ['Set-Cookie', 'foreign=must-ignore; Domain=example.org; Path=/']] });
const options = () => ({ signal: new AbortController().signal, verify: async () => {} });

test('official account SDK contract binds the selected role and only carries cookies within the official sequence', async () => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const session = await createOfficialMarketSession(source, async (url, init) => {
    calls.push({ url, init });
    return calls.length === 1 ? authenticated() : Response.json({ retcode: 0, data: home });
  }, options());
  const result = await session.home();
  expect(calls.map(c => c.url.pathname)).toEqual(['/common/badge/v1/login/account', '/event/hyg_wet_market/shop/home']);
  expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ game_biz: 'hyg_cn', lang: 'zh-cn', region: 'prod_gf_cn', uid: '100000042' });
  expect(new Headers(calls[1]!.init.headers).get('Cookie')).toBe('account_id=123; cookie_token=fixture; e_hyg_token=fixture-session');
  expect(calls[1]!.url.search).toBe('?game_biz=hyg_cn&lang=zh-cn');
  expect(new Headers(calls[0]!.init.headers).has('DS')).toBe(false);
  expect(result.seeds[0]).toEqual({ id: '2', name: '种子' });
  expect(result.visitCode).toBe('STAR0042');
  expect(JSON.stringify(result)).not.toContain('fixture-session');
});

test('missing or mismatched authenticated role identity prevents all market requests', async () => {
  for (const data of [{}, { game_uid: '100000043', region: 'prod_gf_cn' }, { game_uid: source.role.uid, region: 'other' }]) {
    let calls = 0;
    await expect(createOfficialMarketSession(source, async () => { calls++; return Response.json({ retcode: 0, data }); }, options())).rejects.toMatchObject({ code: 'response' });
    expect(calls).toBe(1);
  }
});

test('publish preflights home and sends declared Crop or Goods fields exactly once without user prices', async () => {
  const bodies: unknown[] = [];
  const session = await createOfficialMarketSession(source, async (url, init) => {
    if (url.pathname.endsWith('/shop/home')) return Response.json({ retcode: 0, data: home });
    bodies.push(JSON.parse(String(init.body)));
    return bodies.length === 1 ? authenticated() : Response.json({ retcode: 0, data: { publish_id: 42, batch_id: 7 } });
  }, options());
  expect(await session.publish('Crop')).toEqual({ id: '42', batchId: '7' });
  expect(await session.publish('Goods', true)).toEqual({ id: '42', batchId: '7' });
  expect(bodies.slice(1)).toEqual([{ type: 'Crop', with_visit_code: false }, { with_visit_code: true }]);
  await expect(session.publish('other' as never)).rejects.toMatchObject({ code: 'invalid' });
  await expect(session.publish('Seed')).rejects.toMatchObject({ code: 'seed-unavailable' });
  expect(bodies).toHaveLength(3);
});

test('authentication and uncertain publish failures are not retried', async () => {
  let authCalls = 0;
  await expect(createOfficialMarketSession(source, async () => { authCalls++; return Response.json({ retcode: -100, data: {} }); }, options())).rejects.toMatchObject({ code: 'expired' });
  expect(authCalls).toBe(1);
  let calls = 0;
  const session = await createOfficialMarketSession(source, async url => { calls++; if (calls === 1) return authenticated(); if (url.pathname.endsWith('/shop/home')) return Response.json({ retcode: 0, data: home }); throw Error('uncertain fixture write'); }, options());
  await expect(session.publish('Crop')).rejects.toMatchObject({ code: 'transport' });
  expect(calls).toBe(3);
});

test('profile revocation after authentication prevents a publish and response size is bounded', async () => {
  let active = true, calls = 0;
  await expect(createOfficialMarketSession(source, async () => { calls++; active = false; return authenticated(); }, {
    signal: options().signal, verify: async () => { if (!active) throw new DOMException('revoked', 'AbortError'); },
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toBe(1);
  let reads = 0;
  const session = await createOfficialMarketSession(source, async () => ++reads === 1 ? authenticated() : new Response(' '.repeat(2 * 1024 * 1024 + 1)), options());
  await expect(session.home()).rejects.toMatchObject({ code: 'response' });
});

test('official post and price normalization preserves periods, seed names and rejects malformed identity or price', async () => {
  const posts = normalizeOfficialMarketPosts({ posts: [{ type: 'Crop', publish_id: 1, stale_period: false, items: home.crops }, { type: 'seed', publish_id: 2, stale_period: true, items: home.seeds }, { type: 'goods', publish_id: 3, items: home.goods }] }, source.role);
  expect(posts.map(post => [post.type, post.stale])).toEqual([['crop', false], ['seed', true], ['goods', false]]);
  const entry = { item: home.crops[0], publisher: { uid: '100000043' }, visit_code: 'STAR0043', stale_period: false };
  expect(normalizeOfficialMarketPrices({ entries: [entry] })[0]).toMatchObject({ uid: '100000043', visitCode: 'STAR0043', item: { price: 120 } });
  expect(() => normalizeOfficialMarketHome({ ...home, game_uid: '999' }, source.role)).toThrow();
  expect(() => normalizeOfficialMarketPrices({ entries: [{ ...entry, visit_code: 'invalid code' }] })).toThrow();
  expect(() => normalizeOfficialMarketHome({ ...home, crops: [{ item_id: 1, name: 'bad', price: -1 }] }, source.role)).toThrow();
  expect(normalizeOfficialMarketHome({ crops: home.crops }, source.role).goods).toEqual([]);
  expect(normalizeOfficialMarketPosts({ posts: [{ type: 'goods', publish_id: 4 }] }, source.role)[0]!.items).toEqual([]);
});

test('official fallback multipliers are never treated as prices and unavailable home or visit code never publishes', async () => {
  const fallback = { ...home, crop_price_from_muip: true, crops: [{ item_id: 1, name: '苹果', price: 999, price_multiplier: 120 }] };
  expect(normalizeOfficialMarketHome(fallback, source.role).crops[0]).toEqual({ id: '1', name: '苹果', multiplier: 120 });
  for (const [value, type, withCode, code] of [[fallback, 'Crop', false, 'unavailable'], [{ ...home, crops: [] }, 'Crop', false, 'unavailable'], [{ ...home, goods: [] }, 'Goods', false, 'unavailable'], [{ ...home, visit_code: { available: false } }, 'Goods', true, 'visit-code']] as const) {
    let publishes = 0;
    const session = await createOfficialMarketSession(source, async url => {
      if (url.pathname.endsWith('/login/account')) return authenticated();
      if (url.pathname.endsWith('/shop/home')) return Response.json({ retcode: 0, data: value });
      publishes++; throw Error('must not publish');
    }, options());
    await expect(session.publish(type, withCode)).rejects.toMatchObject({ code });
    expect(publishes).toBe(0);
  }
});

test('same-name cookie scopes remain separate and positive Max-Age takes precedence over Expires', async () => {
  let sent = '';
  const session = await createOfficialMarketSession(source, async (url, init) => {
    if (url.pathname.endsWith('/login/account')) return Response.json({ retcode: 0, data: { game_uid: source.role.uid, region: source.role.region, uid: '123' } }, { headers: [
      ['Set-Cookie', 'cookie_token=; Path=/common/badge/v1; Max-Age=0'],
      ['Set-Cookie', 'e_hyg_token=fixture-valid; Domain=.mihoyo.com; Path=/; Max-Age=60; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      ['Set-Cookie', 'account_id=narrow; Path=/common/badge/v1'],
    ] });
    sent = new Headers(init.headers).get('Cookie') ?? '';
    return Response.json({ retcode: 0, data: home });
  }, options());
  await session.home();
  expect(sent).toBe('account_id=123; cookie_token=fixture; e_hyg_token=fixture-valid');
});

test('fresh official session cookies override imported cookies of the same name without sending the old role session', async () => {
  let sent = '';
  const session = await createOfficialMarketSession({ ...source, account: { ...source.account, cookie: source.account.cookie + ';e_hyg_token=old-role-session' } }, async (url, init) => {
    if (url.pathname.endsWith('/login/account')) return authenticated();
    sent = new Headers(init.headers).get('Cookie') ?? '';
    return Response.json({ retcode: 0, data: home });
  }, options());
  await session.home();
  expect(sent).toContain('e_hyg_token=fixture-session');
  expect(sent).not.toContain('old-role-session');
  expect(sent.match(/e_hyg_token=/gu)).toHaveLength(1);
});

test('official price supplement uses only the frontend list parameters', async () => {
  const paths: string[] = [];
  const session = await createOfficialMarketSession(source, async url => {
    paths.push(url.pathname + url.search);
    return paths.length === 1 ? authenticated() : Response.json({ retcode: 0, data: { entries: [] } });
  }, options());
  expect(await session.prices()).toEqual([]);
  expect(paths[1]).toBe('/event/hyg_wet_market/market/list?game_biz=hyg_cn&lang=zh-cn&type=Crop&filter_item_id=0');
  expect(paths).toHaveLength(2);
});
