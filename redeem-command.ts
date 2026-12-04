import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTranslator } from '../../packages/i18n/index.ts';
import catalog from './i18n/zh-CN.json';
import { createProfileStore, MAX_PROFILE_ID, ProfileError } from '@lotus-yunzai/account';
import { createProfileHoyoClient, HoyoRequestError } from '@lotus-yunzai/hoyo-client';
import { isRedeemCode, previewRedeemIdentity, submitPreviewCode } from '@lotus-yunzai/hoyo-client/redeem-submit';
import { createManualRedeemLedger, redeemResultText } from '../../lib/redeem-code-runner.ts';
import type { MessageFallbackContext } from '../../lib/commands.ts';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
const t = createTranslator('planet', catalog.messages);
const command = /^#星布谷地(?:兑换码使用|cdk-u|兑换)(?:\s+(.*))?$/iu;

export function createPlanetRedeemCommand(directory: string | undefined, lifecycle: AbortSignal, transport: HoyoTransport) {
  const profiles = createProfileStore(directory), client = createProfileHoyoClient(profiles, transport);
  const data = dirname(resolve(directory ?? fileURLToPath(new URL('../../data/users', import.meta.url))));
  const ledger = createManualRedeemLedger(join(data, 'planet/redeem-ledger.json'));
  return async (message: string, context: MessageFallbackContext) => {
    const match = command.exec(message);
    if (!match || context.isDelegated || context.message_type === 'terminal') return;
    const input = /^(\S+)(?:\s+档案\s*([1-9]\d{0,2}))?$/u.exec(match[1]?.trim() ?? '');
    const code = input?.[1], id = Number(input?.[2] ?? 1);
    if (!code || !isRedeemCode(code) || id > MAX_PROFILE_ID || !context.user_id || !Number.isSafeInteger(context.user_id) || context.user_id < 1) return t('redeem.usage');
    const signal = AbortSignal.any([lifecycle, context.privateCredentialSignal ?? lifecycle, AbortSignal.timeout(40_000)]);
    let claim: Awaited<ReturnType<typeof ledger.claim>>;
    let possiblySent = false;
    try {
      const account = await profiles.accountContext(String(context.user_id), id);
      const identity = previewRedeemIdentity(account);
      if (!identity) return t('redeem.login', {id});
      const verify = async () => {
        signal.throwIfAborted();
        if ((await profiles.accountContext(String(context.user_id), id)).revision !== account.revision) throw new ProfileError('changed', t('redeem.changed'));
        signal.throwIfAborted();
      };
      const roles = await client.fetchCheckinRoles(account, 'hyg', signal);
      const bound = roles.filter(role => role.gameBiz === 'hyg_cn' && role.region === 'prod_gf_cn');
      const chosen = bound.filter(role => role.chosen), choices = chosen.length ? chosen : bound;
      if (choices.length !== 1) return t('redeem.missing', {id});
      const role = choices[0]!;
      await verify();
      claim = await ledger.claim(identity, 'planet', role, code);
      if (!claim) return t('redeem.duplicate');
      const result = await submitPreviewCode(account, 'planet', role, code, (url, init) => {
        const headers = new Headers(init.headers);
        headers.set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
        return transport(url, { ...init, headers });
      }, signal, async () => { await verify(); possiblySent = true; });
      if (['blocked', 'rate-limited', 'invalid', 'expired'].includes(result.status)) await claim.release();
      else await claim.finish(result.status);
      await verify();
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
