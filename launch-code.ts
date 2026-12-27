import { createTranslator as createTextTranslator } from "../../packages/i18n/index.ts";
import messageCatalog from "./i18n/zh-CN.json";
const $t = createTextTranslator("planet", messageCatalog.messages);
export const planetLaunchCodes: readonly { readonly code: string; readonly expiresAt?: number; readonly source: string }[] = [
  { code: 'XBGDGOGO', expiresAt: Date.parse('2027-01-05T23:59:00+08:00'), source: 'https://www.miyoushe.com/planet/article/80185205' },
  { code: 'XBGD1204', expiresAt: Date.parse('2027-01-03T10:00:00+08:00'), source: 'https://www.miyoushe.com/planet/article/79269582' },
  ...['XBGD1204CC', 'XBGDbzYY', 'XBGDtapHP', 'XBGDhykbFX', 'XBGD4399ICON'].map(code => ({ code, source: 'https://www.miyoushe.com/planet/article/79884348' })),
  { code: 'XBGDmysGZ', source: 'https://www.miyoushe.com/planet/article/79969394' },
  { code: 'HANVT5WDAL86', source: 'https://www.miyoushe.com/planet/article/79971286' },
  { code: 'XBGDwbTT', source: 'https://ol.3dmgame.com/gl/360964.html' },
  { code: 'MWDX1204', source: 'https://www.bilibili.com/video/BV15Pkvz1Ejj' },
  ...['XBGD666', 'XBGDYYDS'].map(code => ({ code, source: 'https://www.easck.net/handbook/2026/12-04/1224147.shtml' })),
  ...['XBGDKLxhs', 'XBGDdyHAO'].map(code => ({ code, source: 'https://petiti-planet.holyfox.net/api/codes' })),
];

export function planetLaunchMessages(now: number, codes: readonly { readonly code: string; readonly source: string; readonly expiresAt?: number; readonly status?: string }[] = planetLaunchCodes) {
  const available = codes.filter(entry => entry.status !== 'expired' && entry.status !== 'pending' && (entry.expiresAt === undefined || now < entry.expiresAt));
  const expired = available.length === 0;
  return {
    expired,
    messages: [
      $t("redeem-preview.planet-launch.text_3220c0ee9b"),
      ...(expired ? [$t("redeem-preview.planet-launch.text_538aa1829d")] : available.map(entry =>
        entry.code === 'XBGD1204' ? [entry.code, $t("redeem-preview.planet-launch.text_7d4c901997"), $t("redeem-preview.planet-launch.text_6470d3adae")].join('\n') : entry.code)),
      ...(available.some(entry => entry.expiresAt === undefined) ? [$t('redeem-preview.planet-launch.unknownExpiry')] : []),
      $t("redeem-preview.planet-launch.text_49bbfc5d10"),
      $t('redeem-preview.planet-launch.sources'),
      ...new Set(available.map(entry => entry.source)),
    ],
  };
}

export function parsePlanetLaunchCodeCommand(message: string): { readonly international: boolean } | undefined {
  const text = message.trim();
  if (/^(?:[&＆]|#星布谷地|#星布|#杏鲍菇|p|pp|planet)(?:公测)?(?:兑换码|code)$/iu.test(text))
    return { international: false };
  const match = /^(?:(?:[#*%％，,&＆])?(?:星布谷地|星布|杏鲍菇)|[&＆，,]|p|pp|planet)(国服|国际服)?可用兑换码$/iu.exec(text);
  if (match) return { international: match[1] === "国际服" };
}

export function planetLaunchCodeReply(message: string, now = Date.now(), codes?: Parameters<typeof planetLaunchMessages>[1]) {
  const query = parsePlanetLaunchCodeCommand(message);
  if (!query) return;
  if (query.international) return $t('redeem-preview.planet-launch.internationalUnavailable');
  const { expired, messages } = planetLaunchMessages(now, codes);
  return expired ? messages.join('\n') : { type: 'forward' as const, nodes: messages };
}
