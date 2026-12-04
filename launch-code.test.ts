import { expect, test } from 'bun:test';
import { planetLaunchCodeReply } from './launch-code.ts';
test('planet launch code stays in its game module and expires at the official cutoff', () => {
  const cutoff = Date.parse('2027-01-03T10:00:00+08:00');
  for (const command of ['&兑换码', '＆code', '&公测兑换码', '#星布谷地公测兑换码', '#星布谷地兑换码', 'p兑换码', 'ppcode']) {
    const result = planetLaunchCodeReply(command, cutoff - 1);
    expect(result).toMatchObject({ type:'forward' });
    expect(JSON.stringify(result)).toContain('XBGD1204');
    expect(planetLaunchCodeReply(command, cutoff)).not.toContain('XBGD1204');
    expect(planetLaunchCodeReply(command, cutoff)).toContain('已过期');
  }
  for (const input of ['#星布谷地公测兑换码2', '&&code', 'AT&Tcode', '%code']) expect(planetLaunchCodeReply(input)).toBeUndefined();
});
