import { createPlanetGachaCommands } from './gacha-commands.ts';
import { createPlanetRedeemCommand } from './redeem-command.ts';
import { isSystemHelpAlias, systemHelpReply } from '../system/help-command.ts';
import { planetCommands } from './record-commands.ts';
import { createCatalogCommands, normalizePlanetCatalogMessage } from './catalog.ts';
import { createCommunityCommands } from './community.ts';
import { planetLaunchCodeReply } from './launch-code.ts';
import { createPlanetCodeReader } from './code-sources.ts';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import type { CommandModule } from '../../lib/commands.ts';
import type { GroupTransport } from '../../lib/adapters/onebot-groups.ts';

export function createModule({ signal, hoyoTransport = fetch, groups }: {
  readonly signal: AbortSignal;
  readonly hoyoTransport?: HoyoTransport;
  readonly groups?: GroupTransport;
}): CommandModule & { dispose(): void } {
  const readCodes = createPlanetCodeReader(hoyoTransport);
  const records = planetCommands(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport);
  const redeem = createPlanetRedeemCommand(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport);
  const catalog = createCatalogCommands(signal);
  const gacha = createPlanetGachaCommands(Bun.env.LOTUS_PROFILE_DIR || undefined, signal, hoyoTransport);
  const community = createCommunityCommands({ signal, profileDirectory: Bun.env.LOTUS_PROFILE_DIR || undefined, hoyoTransport, groups });
  return {
    name: '@lotus-yunzai/planet', commands: {}, dispose() { gacha.dispose(); community.dispose(); },
    async fallback(message, context) {
      const command = normalizePlanetCatalogMessage(message);
      if (isSystemHelpAlias(message)) return systemHelpReply();
      const launch = /^(?:公测)?(?:兑换码|code)$/iu.test(command ?? '')
        ? planetLaunchCodeReply(message, Date.now(), await readCodes(signal)) : undefined;
      if (launch !== undefined) return launch;
      const query = command === undefined ? message : /^名片(?:\s|$)/u.test(command)
        ? '#星布谷地资料' + command.slice(2) : '#星布谷地' + command;
      const redemption = await redeem(query, context);
      if (redemption !== undefined) return redemption;
      const record = await records.fallback?.(query, context);
      if (record !== undefined) return record;
      const history = await gacha.fallback?.(query, context);
      if (history !== undefined) return history;
      const info = await catalog.fallback?.(message, context);
      if (info !== undefined) return info;
      return community.fallback?.(message, context);
    },
  };
}
