import type { createProfileStore, ProfileAccountContext } from '@lotus-yunzai/account';
import { createHoyoClient, HoyoRequestError } from '@lotus-yunzai/hoyo-client';
import { createCredentialExchange, type HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import { createCnRedeemSession } from '../../packages/hoyo-client/redeem-renew.ts';
import type { RedeemDiagnosticHandler } from '../../packages/hoyo-client/redeem-submit.ts';

type Profiles = Pick<ReturnType<typeof createProfileStore>, 'saveRefreshedCredentials'>;
export function createPlanetRedeemSession(profiles: Profiles, account: ProfileAccountContext, transport: HoyoTransport, options: {
  readonly verify: (account: ProfileAccountContext) => Promise<void>;
  readonly pacing?: boolean;
  readonly onSubmit?: () => Promise<void> | void;
  readonly onDiagnostic?: RedeemDiagnosticHandler;
}) {
  const exchange = createCredentialExchange(transport), client = createHoyoClient(transport);
  return createCnRedeemSession(account, 'planet', async (url, init) => {
    const headers = new Headers(init.headers);
    headers.set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
    await options.onSubmit?.();
    return transport(url, { ...init, headers });
  }, {
    verify: options.verify,
    pacing: options.pacing,
    onDiagnostic: options.onDiagnostic,
    async renew(source, role, signal) {
      const credentials = await exchange(source, { signal, verifyProfile: () => options.verify(source) });
      await options.verify(source);
      signal?.throwIfAborted();
      const refreshed = await profiles.saveRefreshedCredentials(source.qq, source.profileId, source.revision, credentials);
      await options.verify(refreshed);
      const roles = await client.fetchCheckinRoles(refreshed, 'hyg', signal);
      if (roles.filter(candidate => candidate.gameBiz === 'hyg_cn' && candidate.uid === role.uid && candidate.region === role.region).length !== 1) {
        throw new HoyoRequestError('profile-changed', 'planet-redeem-renew-role-changed');
      }
      await options.verify(refreshed);
      return refreshed;
    },
  });
}
