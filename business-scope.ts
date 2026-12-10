import { matchesQqBotDelegatedExecution } from '../../lib/adapters/qqbot-execute.ts';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProfileStore } from '@lotus-yunzai/account';
import { resolveGameCommandIdentity, isScopedBusinessIdentity, matchesScopedBusinessIdentity, type GameCommandIdentity } from '../../lib/scoped-business-identity.ts';
import type { CommandContext } from '../../lib/commands.ts';

export interface PlanetBusinessOptions { readonly profileScope?: GameCommandIdentity }

/** A scoped module never falls back to a numeric account or a different principal's store. */
export function createPlanetBusinessAccess(directory: string | undefined, lifecycle: AbortSignal, scope?: GameCommandIdentity) {
  if (scope?.kind === 'qqbot' && !isScopedBusinessIdentity(scope)) throw new DOMException('planet-business-scope-invalid', 'AbortError');
  const profiles = scope?.store ?? createProfileStore(directory);
  const signal = scope ? AbortSignal.any([lifecycle, scope.signal]) : lifecycle;
  const dataDirectory = scope?.dataRoot ? join(scope.dataRoot, 'planet')
    : join(dirname(resolve(directory ?? fileURLToPath(new URL('../../data/users', import.meta.url)))), 'planet');
  function identity(context: Pick<CommandContext, 'user_id'> & Partial<Pick<CommandContext, 'profileOwner' | 'protocolMessage' | 'protocolDelegation' | 'isDelegated'>> & { readonly msg?: string; readonly normalizedMessage?: string }, command?: string) {
    if(context.protocolMessage && !context.profileOwner)throw new DOMException('planet-business-scope-required','AbortError');
    if (context.isDelegated && context.profileOwner?.kind==='qqbot' && (!matchesQqBotDelegatedExecution(context) || (command !== undefined && context.protocolDelegation?.command !== command))) throw new DOMException('planet-business-delegation-invalid', 'AbortError');
    if (context.profileOwner && context.protocolMessage && !matchesScopedBusinessIdentity(context.profileOwner, context.protocolMessage)) throw new DOMException('planet-business-message-scope-changed', 'AbortError');
    const actor = resolveGameCommandIdentity(context, profiles, { signal });
    if (scope && (!actor || actor.store !== scope.store || actor.owner !== scope.owner || actor.realmKey !== scope.realmKey || !scope.current())) {
      throw new DOMException('planet-business-scope-changed', 'AbortError');
    }
    if (!scope && actor?.kind === 'qqbot') throw new DOMException('planet-business-scope-required', 'AbortError');
    return actor;
  }
  const current = () => !signal.aborted && (!scope || scope.current());
  function verifyCurrent() { if (!current()) throw new DOMException('planet-business-scope-changed', 'AbortError'); }
  return { profiles, signal, dataDirectory, identity, current, verifyCurrent, scope,
    conversationKey: scope && isScopedBusinessIdentity(scope) ? scope.conversationKey : undefined };
}
