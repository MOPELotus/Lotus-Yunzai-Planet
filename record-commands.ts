import { selectOwnedPlanetRole } from './role-selection.ts';
import { createPlanetBusinessAccess, type PlanetBusinessOptions } from './business-scope.ts';
import { createTranslator } from '../../packages/i18n/index.ts';
import catalog from './i18n/zh-CN.json';
import { MAX_PROFILE_ID, ProfileError } from '@lotus-yunzai/account';
import { createProfileHoyoClient, HoyoRequestError } from '@lotus-yunzai/hoyo-client';
import { readPlanetRecord, type PlanetRecord } from './record-api.ts';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
type PlanetRenderer = typeof import('./record-card.ts').renderPlanetCard;
import type { CommandModule } from '../../lib/commands.ts';
import { segment } from '../../lib/messages.ts';
const $t = createTranslator('planet', catalog.messages);
const pattern = /^#(?:星布谷地(战绩|资料|图鉴|居民)|星球名片)(?:\s*档案\s*([1-9]\d{0,2}))?$/u;

export function planetCommands(directory: string | undefined, lifecycle: AbortSignal, transport: HoyoTransport,
  { render = async (...args) => (await import('./record-card.ts')).renderPlanetCard(...args), profileScope }: { readonly render?: PlanetRenderer } & PlanetBusinessOptions = {}): CommandModule {
  const access = createPlanetBusinessAccess(directory, lifecycle, profileScope), profiles = access.profiles, client = createProfileHoyoClient(profiles, transport);
  lifecycle = access.signal;
  return { name: '@lotus-yunzai/planet', commands: {}, async fallback(message, context) {
    const match = pattern.exec(message); if (!match) return;
    const id = Number(match[2] ?? 1), actor = access.identity(context, message), qq = actor?.owner;
    if (!qq || id > MAX_PROFILE_ID) return $t('lib.planet.missing', { id });
    const signal = AbortSignal.any([lifecycle, context.privateCredentialSignal ?? lifecycle, AbortSignal.timeout(180_000)]);
    try {
      await actor!.verify();
      let account = await profiles.accountContext(qq, id);
      let roles;
      try { roles = await client.fetchCheckinRoles(account, 'hyg', signal); }
      catch (error) {
        if (!(error instanceof HoyoRequestError) || ![-100,10001,10101,10102,10103].includes(error.retcode ?? 0)) throw error;
        account = await client.refreshCredentials(account);
        roles = await client.fetchCheckinRoles(account, 'hyg', signal);
      }
      if(context.isDelegated&&actor!.kind==='qqbot'){
        const approved=await profiles.planetRoleCatalog(qq,id,{ownedOnly:true});
        roles=roles.filter(role=>approved.roles.some(owned=>owned.uid===role.uid&&owned.region===role.region&&owned.gameBiz===role.gameBiz));
      }
      let role = await selectOwnedPlanetRole(profiles, account, roles, 'first');
      if (!role) return $t('lib.planet.missing', { id });
      const synced = await profiles.syncPlanetCheckinDefaults(qq, id, account.revision, roles, signal);
      account = { ...account, revision: synced.revision };
      const verify = async () => {
        signal.throwIfAborted(); await actor!.verify();
        if ((await profiles.accountContext(qq, id)).revision !== account.revision) throw new ProfileError('changed', $t('lib.planet.changed'));
      };
      await verify();
      let record: PlanetRecord;
      try { record = await readPlanetRecord({ ...account, role }, transport, { signal, verify }); }
      catch (error) {
        if (!(error instanceof HoyoRequestError) || ![-100,10001,10101,10102,10103].includes(error.retcode ?? 0)) throw error;
        await verify();
        account = await client.refreshCredentials(account);
        const refreshedRoles = await client.fetchCheckinRoles(account, 'hyg', signal);
        role = refreshedRoles.find(candidate => candidate.uid === role!.uid && candidate.region === role!.region && candidate.gameBiz === role!.gameBiz);
        if (!role) return $t('lib.planet.missing', { id });
        record = await readPlanetRecord({ ...account, role }, transport, { signal, verify });
      }
      const replies = [];
      const pages = match[1] === '居民' ? Math.max(1, Math.ceil(record.residents.length / 8)) : 1;
      for (let page = 0; page < pages; page++) {
        const view = pages > 1 ? { ...record, residents: record.residents.slice(page * 8, page * 8 + 8) } : record;
        const { png } = await render(view, match[1], id);
        await verify(); replies.push(segment.image(png));
      }
      return replies.length === 1 ? replies[0] : { type: 'forward', nodes: replies };
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProfileError) return $t(error.code === 'changed' ? 'lib.planet.changed' : 'lib.planet.missing', { id });
      if (error instanceof HoyoRequestError) return error.message;
      return $t('lib.planet.failed');
    }
  } };
}
