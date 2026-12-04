import { setTimeout as delay } from 'node:timers/promises';
import type { createProfileStore } from '@lotus-yunzai/account';
import { createHoyoClient } from '@lotus-yunzai/hoyo-client';
import { isRedeemCode, previewRedeemIdentity, submitPreviewCode } from '@lotus-yunzai/hoyo-client/redeem-submit';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { createManualRedeemLedger, redeemResultText } from '../../lib/redeem-code-runner.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import catalog from './i18n/zh-CN.json';
import { planetLaunchCodes } from './launch-code.ts';

const t = createTranslator('planet', catalog.messages);
type Profiles = Pick<ReturnType<typeof createProfileStore>, 'accountContext' | 'planetRedeemSettings' | 'listPlanetRedeemProfiles'>;
type Profile = { readonly qq: string; readonly profileId: number };
type Code = { readonly code: string; readonly expiresAt?: number; readonly source: string };

export function createPlanetAutoRedeemRunner(profiles: Profiles, transport: HoyoTransport, options: {
  readonly journal: string;
  readonly signal: AbortSignal;
  readonly codes?: () => readonly Code[];
  readonly now?: () => number;
  readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly notify: (profile: Profile, reply: string, signal: AbortSignal, verify: () => Promise<void>) => Promise<unknown>;
}) {
  const ledger = createManualRedeemLedger(options.journal), client = createHoyoClient(transport);
  const blocked = new Map<string, { revision: string; until: number }>(), now = options.now ?? Date.now;
  const wait = options.wait ?? ((milliseconds: number, signal: AbortSignal) => delay(milliseconds, undefined, { signal }));
  let running: Promise<void> | undefined;
  function available(entry: Code) {
    return isRedeemCode(entry.code) && Boolean(entry.source) &&
      (entry.expiresAt === undefined || Number.isFinite(entry.expiresAt) && now() < entry.expiresAt);
  }
  async function scan() {
    const codes = [...new Map((options.codes?.() ?? planetLaunchCodes).filter(available)
      .map(entry => [entry.code.toLowerCase(), entry] as const)).values()];
    if (!codes.length) return;
    const subscribers = await profiles.listPlanetRedeemProfiles(options.signal);
    for (const profile of subscribers) {
      if (options.signal.aborted) return;
      const { qq, profileId } = profile, key = `${qq}:${profileId}`;
      const signal = AbortSignal.any([options.signal, AbortSignal.timeout(180_000)]);
      try {
        const settings = await profiles.planetRedeemSettings(qq, profileId);
        const backoff = blocked.get(key);
        if (!settings.enabled || !settings.loggedIn || backoff?.revision === settings.revision && now() < backoff.until) continue;
        const account = await profiles.accountContext(qq, profileId), identity = previewRedeemIdentity(account);
        if (!identity || account.revision !== settings.revision) continue;
        const verify = async () => {
          signal.throwIfAborted();
          const current = await profiles.planetRedeemSettings(qq, profileId);
          const binding = await profiles.accountContext(qq, profileId);
          if (!current.enabled || !current.loggedIn || current.revision !== account.revision ||
              binding.revision !== account.revision || previewRedeemIdentity(binding) !== identity) throw Error('planet-auto-redeem-profile-changed');
          signal.throwIfAborted();
        };
        await verify();
        const roles = await client.fetchCheckinRoles(account, 'hyg', signal);
        const bound = roles.filter(role => role.gameBiz === 'hyg_cn' && role.region === 'prod_gf_cn' && /^[1-9]\d{0,19}$/u.test(role.uid));
        const chosen = bound.filter(role => role.chosen), choices = chosen.length ? chosen : bound;
        if (choices.length !== 1) continue;
        const role = choices[0]!, lines: string[] = [];
        let lastSubmissionAt: number | undefined;
        await verify();
        for (const entry of codes) {
          if (!available(entry)) continue;
          await verify();
          const claim = await ledger.claim(identity, 'planet', role, entry.code);
          if (!claim) continue;
          let possiblySent = false;
          try {
            let result: Awaited<ReturnType<typeof submitPreviewCode>> | undefined;
            for (let attempt = 0; attempt < 3; attempt++) {
              if (lastSubmissionAt !== undefined) {
                const remaining = Math.max(0, 6_000 - (now() - lastSubmissionAt));
                if (remaining) await wait(remaining, signal);
              }
              await verify();
              if (!available(entry)) break;
              result = await submitPreviewCode(account, 'planet', role, entry.code, (url, init) => {
                const headers = new Headers(init.headers);
                headers.set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
                possiblySent = true;
                lastSubmissionAt = now();
                return transport(url, { ...init, headers });
              }, signal, verify, diagnostic => console.warn({ event: 'planet-redeem-diagnostic', diagnostic }));
              if (result.status !== 'rate-limited') break;
              // The server explicitly rejected this attempt before consuming the code.
              // Retain the claim while retrying, but do not strand it on cancellation.
              possiblySent = false;
            }
            if (!result) { await claim.release(); continue; }
            if (result.status === 'rate-limited') await claim.release();
            else await claim.finish(result.status);
            if (result.status !== 'unknown') lines.push(t('redeem.result', { id: profileId, code: entry.code, status: redeemResultText[result.status] }));
            if (result.status === 'unknown' || result.status === 'blocked' || result.status === 'rate-limited') {
              blocked.set(key, { revision: account.revision, until: now() + 30 * 60_000 });
              break;
            }
          } catch {
            if (!possiblySent) await claim.release();
            else blocked.set(key, { revision: account.revision, until: now() + 30 * 60_000 });
            break;
          }
        }
        if (lines.length) { await verify(); await options.notify(profile, lines.join('\n'), signal, verify); }
      } catch { if (options.signal.aborted) return; }
    }
  }
  return { run() {
    if (options.signal.aborted) return Promise.resolve();
    return running ??= scan().finally(() => { running = undefined; });
  } };
}
