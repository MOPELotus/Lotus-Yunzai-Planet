import { createPlanetBusinessAccess } from './business-scope.ts';
import type { GameCommandIdentity } from '../../lib/scoped-business-identity.ts';
import { createPlanetGachaCommands } from './gacha-commands.ts';
import { createPlanetRedeemCommand } from './redeem-command.ts';
import { isSystemHelpAlias, systemHelpReply } from '../system/help-command.ts';
import { planetCommands } from './record-commands.ts';
import { createCatalogCommands, normalizePlanetCatalogMessage } from './catalog.ts';
import { createCommunityCommands } from './community.ts';
import { createOfficialMarketCommands } from './official-market.ts';
import { parsePlanetLaunchCodeCommand, planetLaunchCodeReply } from './launch-code.ts';
import { createPlanetCodeReader } from './code-sources.ts';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import type { CommandModule } from '../../lib/commands.ts';
import type { GroupTransport } from '../../lib/adapters/onebot-groups.ts';

export function createModule({ signal, hoyoTransport = fetch, groups, profileScope }: {
  readonly signal: AbortSignal;
  readonly hoyoTransport?: HoyoTransport;
  readonly groups?: GroupTransport;
  readonly profileScope?: GameCommandIdentity;
}): CommandModule & { dispose(): void } {
  if(profileScope) signal=AbortSignal.any([signal,profileScope.signal]);
  const readCodes = createPlanetCodeReader(hoyoTransport);
  const records = planetCommands(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport, {profileScope});
  const redeem = createPlanetRedeemCommand(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport, {profileScope});
  const catalog = createCatalogCommands(signal);
  const gacha = createPlanetGachaCommands(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport, {profileScope});
  const community = createCommunityCommands({ signal, profileDirectory: Bun.env.LOTUS_PROFILE_DIR || undefined, hoyoTransport, groups: profileScope?.kind==='qqbot'?undefined:groups, profileScope });
  const market = createOfficialMarketCommands({ signal, profileDirectory: Bun.env.LOTUS_PROFILE_DIR || undefined, hoyoTransport, profileScope });
  const module: CommandModule & { dispose(): void } = {
    name: '@lotus-yunzai/planet', commands: {}, protocolTasks: community.protocolTasks, dispose() { gacha.dispose(); community.dispose(); market.dispose(); },
    async fallback(message, context) {
      const command = normalizePlanetCatalogMessage(message);
      if (isSystemHelpAlias(message)) return systemHelpReply();
      const launchMessage = context.normalizedMessage || message;
      const launchQuery = parsePlanetLaunchCodeCommand(launchMessage);
      if (launchQuery) {
        const active = context.privateCredentialSignal ? AbortSignal.any([signal, context.privateCredentialSignal]) : signal;
        if (active.aborted) return;
        const launch = planetLaunchCodeReply(launchMessage, Date.now(), launchQuery.international ? undefined : await readCodes(active));
        if (!active.aborted) return launch;
        return;
      }
      const query = command === undefined ? message : /^名片(?:\s|$)/u.test(command)
        ? '#星布谷地资料' + command.slice(2) : '#星布谷地' + command;
      const redemption = await redeem(query, context);
      if (redemption !== undefined) return redemption;
      const record = await records.fallback?.(query, context);
      if (record !== undefined) return record;
      const history = await gacha.fallback?.(query, context);
      if (history !== undefined) return history;
      const official = await market.fallback?.(message, context);
      if (official !== undefined) return official;
      const info = await catalog.fallback?.(message, context);
      if (info !== undefined) return info;
      return community.fallback?.(message, context);
    },
  };
  if (!profileScope) return module;
  const access = createPlanetBusinessAccess(undefined, signal, profileScope);
  return { ...module, async fallback(message, context) {
    const actor = access.identity(context, message);
    await actor!.verify();
    const reply = await module.fallback!(message, context);
    await actor!.verify();
    return reply;
  } };
}
