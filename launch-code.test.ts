import { expect, test } from 'bun:test';
import { planetLaunchCodeReply, planetLaunchMessages, planetLaunchCodes } from './launch-code.ts';
test('planet launch code stays in its game module and expires at the official cutoff', () => {
  const cutoff = Date.parse('2027-01-03T10:00:00+08:00');
  for (const command of ['&兑换码', '＆code', '&公测兑换码', '#星布谷地公测兑换码', '#星布谷地兑换码', '#星布兑换码', '#星布公测兑换码', 'p兑换码', 'ppcode']) {
    const result = planetLaunchCodeReply(command, cutoff - 1);
    expect(result).toMatchObject({ type:'forward' });
    expect(JSON.stringify(result)).toContain('XBGD1204');
    const after = planetLaunchMessages(cutoff);
    expect(after.messages.some(message => /^XBGD1204(?:\n|$)/u.test(message))).toBe(false);
    expect(after.messages).toContain('XBGD1204CC');
    expect(after.expired).toBe(false);
  }
  for (const input of ['#星布谷地公测兑换码2', '&&code', 'AT&Tcode', '%code']) expect(planetLaunchCodeReply(input)).toBeUndefined();
});

test('channel codes preserve case, have separate expiry and never inherit launch deadline', () => {
 expect(planetLaunchCodes.map(row => row.code)).toEqual(['XBGDGOGO','XBGD1204','XBGD1204CC','XBGDbzYY','XBGDtapHP','XBGDhykbFX','XBGD4399ICON','XBGDmysGZ','HANVT5WDAL86','XBGDwbTT','MWDX1204','XBGD666','XBGDYYDS','XBGDKLxhs','XBGDdyHAO']);
 expect(planetLaunchCodes.filter(row => row.expiresAt !== undefined)).toHaveLength(2);
 const result=planetLaunchMessages(Date.parse('2030-01-01T00:00:00Z'));
 for(const row of planetLaunchCodes.filter(row=>row.expiresAt===undefined))expect(result.messages).toContain(row.code);
 expect(result.messages.some(message=>message.includes('实际兑换结果'))).toBe(true);
});

 test('official launch PV code is unique and does not inherit another campaign cutoff', () => {
 const rows=planetLaunchCodes.filter(row=>row.code==='MWDX1204');expect(rows).toHaveLength(1);expect(rows[0]?.source).toBe('https://www.bilibili.com/video/BV15Pkvz1Ejj');expect(rows[0]?.expiresAt).toBeUndefined();expect(new Set(planetLaunchCodes.map(row=>row.code.toLowerCase())).size).toBe(planetLaunchCodes.length);expect(planetLaunchMessages(Date.parse('2030-01-01T00:00:00Z')).messages).toContain('MWDX1204');
 });

test('public third-party additions retain their source and do not inherit launch expiry', () => {
 for (const code of ['XBGDKLxhs', 'XBGDdyHAO']) {
  const entry=planetLaunchCodes.find(row=>row.code===code);
  expect(entry?.source).toBe('https://petiti-planet.holyfox.net/api/codes');
  expect(entry?.expiresAt).toBeUndefined();
  expect(planetLaunchMessages(Date.parse('2030-01-01T00:00:00Z')).messages).toContain(code);
 }
});


test('official winter gift follows its own minute-precision CN cutoff', () => {
 const entry=planetLaunchCodes.find(row=>row.code==='XBGDGOGO');
 const cutoff=Date.parse('2027-01-05T23:59:00+08:00');
 expect(entry).toMatchObject({source:'https://www.miyoushe.com/planet/article/80185205',expiresAt:cutoff});
 expect(planetLaunchMessages(cutoff-1).messages).toContain('XBGDGOGO');
 expect(planetLaunchMessages(cutoff).messages).not.toContain('XBGDGOGO');
 expect(planetLaunchMessages(cutoff).messages).toContain('XBGD666');
});
