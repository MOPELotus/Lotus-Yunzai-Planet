import { createPlanetBusinessAccess, type PlanetBusinessOptions } from './business-scope.ts';
import { join } from 'node:path';
import { createTranslator } from '../../packages/i18n/index.ts';
import catalog from './i18n/zh-CN.json';
import { MAX_PROFILE_ID, ProfileError } from '@lotus-yunzai/account';
import { createHoyoClient, HoyoRequestError } from '@lotus-yunzai/hoyo-client';
import { isRedeemCode, previewRedeemIdentity } from '@lotus-yunzai/hoyo-client/redeem-submit';
import { createPlanetRedeemSession } from './redeem-session.ts';
import { isRedeemLoginRefusal } from '../../packages/hoyo-client/redeem-renew.ts';
import type { ProfileAccountContext } from '@lotus-yunzai/account';
import { createManualRedeemLedger, redeemResultText } from '../../lib/redeem-code-runner.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
import { createCredentialExchange, type HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
const t = createTranslator('planet', catalog.messages);
const command = /^#星布谷地(?:兑换码使用|cdk-u|兑换)(?:\s+(.*))?$/iu;

export function createPlanetRedeemCommand(directory: string | undefined, lifecycle: AbortSignal, transport: HoyoTransport, options: PlanetBusinessOptions = {}) {
  const access = createPlanetBusinessAccess(directory, lifecycle, options.profileScope), profiles = access.profiles;
  lifecycle = access.signal;
  const client = createHoyoClient(transport, { profiles, exchange: createCredentialExchange(transport), scope: profiles.credentialRefreshScope, syncRoles: false });
  const ledger = createManualRedeemLedger(join(access.dataDirectory, 'redeem-ledger.json'), { current: access.current, signal: access.signal });
  return async (message: string, context: MessageFallbackContext) => {
    const match = command.exec(message);
    if (!match || context.isDelegated || context.message_type === 'terminal') return;
    const input = /^(\S+)(?:\s+档案\s*([1-9]\d{0,2}))?$/u.exec(match[1]?.trim() ?? '');
    const code = input?.[1], id = Number(input?.[2] ?? 1), actor = access.identity(context, message);
    if (!code || !isRedeemCode(code) || id > MAX_PROFILE_ID || !actor) return t('redeem.usage');
    const signal = AbortSignal.any([lifecycle, context.privateCredentialSignal ?? lifecycle, AbortSignal.timeout(40_000)]);
    let claim: Awaited<ReturnType<typeof ledger.claim>>;
    let possiblySent = false;
    try {
      await actor.verify();
      let account = await profiles.accountContext(actor.owner, id);
      const identity = previewRedeemIdentity(account);
      if (!identity) return t('redeem.login', {id});
      const verifyProfile = async (expected: ProfileAccountContext) => {
        signal.throwIfAborted(); await actor.verify();
        if ((await profiles.accountContext(actor.owner, id)).revision !== expected.revision) throw new ProfileError('changed', t('redeem.changed'));
        signal.throwIfAborted();
      };
      const roleResult = await client.fetchBoundCheckinRoles(account, 'hyg', signal);
      account = roleResult.context;
      if (previewRedeemIdentity(account) !== identity) return t('redeem.changed');
      const roles = roleResult.roles;
      const bound = roles.filter(role => role.gameBiz === 'hyg_cn' && role.region === 'prod_gf_cn');
      const chosen = bound.filter(role => role.chosen), choices = chosen.length ? chosen : bound;
      if (choices.length !== 1) return t('redeem.missing', {id});
      const role = choices[0]!;
      await verifyProfile(account);
      claim = await ledger.claim(identity, 'planet', role, code);
      if (!claim) return t('redeem.duplicate');
      const session = createPlanetRedeemSession(profiles, account, transport, {
        verify: verifyProfile,
        onSubmit() { possiblySent = true; },
        onDiagnostic(diagnostic) { if (isRedeemLoginRefusal(diagnostic)) possiblySent = false; },
      });
      const result = await session.submit(code, role, signal);
      if (result.retryAfterLogin) { await claim.release(); return t('redeem.login', {id}); }
      if (['rate-limited', 'invalid', 'expired'].includes(result.status)) await claim.release();
      else await claim.finish(result.status);
      await session.verify();
      return t('redeem.result', {id,code,status:redeemResultText[result.status]});
    } catch (error) {
      if (!possiblySent) await claim?.release().catch(() => undefined);
      if (signal.aborted) return;
      if (error instanceof HoyoRequestError && error.code === 'profile-changed') return t('redeem.changed');
      if (error instanceof HoyoRequestError && [-100,10001,10101,10102,10103,-1071].includes(error.retcode ?? 0)) return t('redeem.login', {id});
      if (error instanceof ProfileError) return t(error.code === 'changed' ? 'redeem.changed' : 'redeem.login', {id});
      return t('redeem.failed');
    }
  };
}
