import { selectOwnedPlanetRole } from './role-selection.ts';
import { setTimeout as delay } from 'node:timers/promises';
import type { createProfileStore, ProfileAccountContext } from '@lotus-yunzai/account';
import { createHoyoClient } from '@lotus-yunzai/hoyo-client';
import { isRedeemCode, previewRedeemIdentity } from '@lotus-yunzai/hoyo-client/redeem-submit';
import { createCredentialExchange, type HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { createManualRedeemLedger, redeemResultText } from '../../lib/redeem-code-runner.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import catalog from './i18n/zh-CN.json';
import { createPlanetRedeemSession } from './redeem-session.ts';
import { isRedeemLoginRefusal } from '../../packages/hoyo-client/redeem-renew.ts';
import { createPlanetCodeReader } from './code-sources.ts';

const t = createTranslator('planet', catalog.messages);
type Profiles = Pick<ReturnType<typeof createProfileStore>, 'accountContext' | 'saveRefreshedCredentials' | 'saveRoles' | 'planetRedeemSettings' | 'listPlanetRedeemProfiles' | 'planetRoleCatalog'>;
type Profile = { readonly qq: string; readonly profileId: number };
type Code = { readonly code: string; readonly expiresAt?: number; readonly source: string; readonly status?: string };

export function createPlanetAutoRedeemRunner(profiles: Profiles, transport: HoyoTransport, options: {
  readonly journal: string;
  readonly signal: AbortSignal;
  readonly codes?: () => readonly Code[];
  readonly now?: () => number;
  readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly notify: (profile: Profile, reply: string, signal: AbortSignal, verify: () => Promise<void>) => Promise<unknown>;
}) {
  const ledger = createManualRedeemLedger(options.journal), client = createHoyoClient(transport, { profiles, exchange: createCredentialExchange(transport), syncRoles: false });
  const blocked = new Map<string, { revision: string; until: number }>(), now = options.now ?? Date.now;
  const wait = options.wait ?? ((milliseconds: number, signal: AbortSignal) => delay(milliseconds, undefined, { signal }));
  let running: Promise<void> | undefined;
  const readCodes = createPlanetCodeReader(transport, now);
  function available(entry: Code) {
    return entry.status !== 'expired' && entry.status !== 'pending' && isRedeemCode(entry.code) && Boolean(entry.source) &&
      (entry.expiresAt === undefined || Number.isFinite(entry.expiresAt) && now() < entry.expiresAt);
  }
  async function scan() {
    const codes = [...new Map((options.codes?.() ?? await readCodes(options.signal)).filter(available)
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
        let account = await profiles.accountContext(qq, profileId);
        const identity = previewRedeemIdentity(account);
        if (!identity || account.revision !== settings.revision) continue;
        const verifyProfile = async (expected: ProfileAccountContext) => {
          signal.throwIfAborted();
          const current = await profiles.planetRedeemSettings(qq, profileId);
          const binding = await profiles.accountContext(qq, profileId);
          if (!current.enabled || !current.loggedIn || current.revision !== expected.revision ||
              binding.revision !== expected.revision || previewRedeemIdentity(binding) !== identity) throw Error('planet-auto-redeem-profile-changed');
          signal.throwIfAborted();
        };
        await verifyProfile(account);
        const roleResult = await client.fetchBoundCheckinRoles(account, 'hyg', signal);
        account = roleResult.context;
        if (previewRedeemIdentity(account) !== identity) continue;
        const roles = roleResult.roles;
        const bound = roles.filter(role => role.gameBiz === 'hyg_cn' && role.region === 'prod_gf_cn' && /^[1-9]\d{0,19}$/u.test(role.uid));
        const role = await selectOwnedPlanetRole(profiles, account, bound);
        if (!role) continue;
        const lines: string[] = [];
        let confirmed = false, possiblySent = false;
        let lastSubmissionAt: number | undefined;
        const session = createPlanetRedeemSession(profiles, account, transport, {
          verify: verifyProfile,
          pacing: false,
          async onSubmit() {
            if (lastSubmissionAt !== undefined) {
              const pause = Math.max(0, 6_000 - (now() - lastSubmissionAt));
              if (pause) await wait(pause, signal);
            }
            await verifyProfile(session.current);
            possiblySent = true;
            lastSubmissionAt = now();
          },
          onDiagnostic(diagnostic) {
            if (isRedeemLoginRefusal(diagnostic)) possiblySent = false;
            console.warn({ event: 'planet-redeem-diagnostic', diagnostic });
          },
        });
        const verify = () => verifyProfile(session.current);
        await verify();
        for (const entry of codes) {
          if (!available(entry)) continue;
          await verify();
          const claim = await ledger.claim(identity, 'planet', role, entry.code);
          if (!claim) continue;
          possiblySent = false;
          try {
            let result: Awaited<ReturnType<typeof session.submit>> | undefined;
            for (let attempt = 0; attempt < 3; attempt++) {
              if (lastSubmissionAt !== undefined) {
                const remaining = Math.max(0, 6_000 - (now() - lastSubmissionAt));
                if (remaining) await wait(remaining, signal);
              }
              await verify();
              if (!available(entry)) break;
              result = await session.submit(entry.code, role, signal);
              if (result.status !== 'rate-limited') break;
              // The server explicitly rejected this attempt before consuming the code.
              // Retain the claim while retrying, but do not strand it on cancellation.
              possiblySent = false;
            }
            if (!result) { await claim.release(); continue; }
            if (result.retryAfterLogin || result.status === 'rate-limited') await claim.release();
            else await claim.finish(result.status);
            confirmed ||= result.status === 'succeeded' || result.status === 'already-used';
            if (result.status !== 'unknown') lines.push(t('redeem.result', { id: profileId, code: entry.code, status: redeemResultText[result.status] }));
            if (result.status === 'unknown' || result.status === 'blocked' || result.status === 'rate-limited') {
              const revision = result.retryAfterLogin
                ? (await profiles.planetRedeemSettings(qq, profileId)).revision : session.current.revision;
              blocked.set(key, { revision, until: now() + 30 * 60_000 });
              break;
            }
          } catch {
            if (!possiblySent) await claim.release();
            else blocked.set(key, { revision: session.current.revision, until: now() + 30 * 60_000 });
            break;
          }
        }
        if (confirmed && lines.length) { await verify(); await options.notify(profile, lines.join('\n'), signal, verify); }
      } catch { if (options.signal.aborted) return; }
    }
  }
  return { run() {
    if (options.signal.aborted) return Promise.resolve();
    return running ??= scan().finally(() => { running = undefined; });
  } };
}
