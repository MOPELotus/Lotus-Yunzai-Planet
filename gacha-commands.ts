import { selectOwnedPlanetRole } from './role-selection.ts';
import { matchesQqBotDelegatedExecution } from '../../lib/adapters/qqbot-execute.ts';
import { createPlanetBusinessAccess, type PlanetBusinessOptions } from './business-scope.ts';
import { withGachaDiagnostics, diagnoseGachaFailure, gachaDiagnosticStage, observeGachaTransport } from '../../packages/hoyo-client/gacha-diagnostics.ts';
import { MAX_PROFILE_ID, ProfileError, profileCookieAccountId, type ProfileAccountContext, type GameRole } from '@lotus-yunzai/account';
import { createHoyoClient } from '@lotus-yunzai/hoyo-client';
import { createTranslator } from '../../packages/i18n/index.ts';
import copy from './i18n/zh-CN.json';
import type { HoyoTransport } from '../../packages/hoyo-client/credentials.ts';
import type { CommandModule } from '../../lib/commands.ts';
import { segment } from '../../lib/messages.ts';
import { readPlanetGachaCatalog, type PlanetGachaPool } from './gacha-catalog.ts';
import { buildPlanetGachaCards, planetGachaPages, type PlanetGachaCardModel, type PlanetGachaPoolHistory } from './gacha-history.ts';
import { createPlanetGachaStore, type PlanetGachaArchive } from './gacha-store.ts';
import type { PngRender } from '@lotus-yunzai/skia';

const t = createTranslator('planet', copy.messages);
const pattern = /^#星布谷地(抽卡记录|抽取记录|更新抽卡记录|确认更新抽卡记录)(?:\s+档案\s*([1-9]\d{0,2}))?$/u;
type ReadHistory = (context: ProfileAccountContext, role: GameRole, poolIds: number[], options: {
  readonly transport: HoyoTransport; readonly signal: AbortSignal; readonly verify: () => Promise<void>;
}) => Promise<readonly PlanetGachaPoolHistory[]>;
type RenderMaterials = (models: readonly PlanetGachaCardModel[], profileId: number) => Promise<PngRender>;
type Render = (model: PlanetGachaCardModel, profileId: number) => Promise<PngRender>;
interface Confirmation {
  readonly until: number;
  readonly revision: string;
  readonly accountId: string;
  readonly uid: string;
  readonly region: string;
}
class GachaCommandError extends Error {
  constructor(readonly code: 'missing' | 'changed' | 'unsupported' | 'busy' | 'confirmExpired' | 'unknownPool' | 'failed') { super(code); }
}
export function createPlanetGachaCommands(directory: string | undefined, lifecycle: AbortSignal, transport: HoyoTransport, options: {
  readonly render?: Render;
  readonly renderMaterials?: RenderMaterials;
  readonly readHistory?: ReadHistory;
  readonly readCatalog?: (transport: HoyoTransport, signal: AbortSignal) => Promise<PlanetGachaPool[]>;
  readonly now?: () => number;
} & PlanetBusinessOptions = {}): CommandModule & { dispose(): void } {
  transport = observeGachaTransport(transport);
  const access = createPlanetBusinessAccess(directory, lifecycle, options.profileScope), profiles = access.profiles, client = createHoyoClient(transport);
  lifecycle = access.signal;
  const dataDirectory = access.dataDirectory;
  const confirmations = new Map<string, Confirmation>(), updating = new Set<string>();
  const now = options.now ?? Date.now;
  const render: Render = options.render ?? (async (...args) => (await import('./gacha-card.ts')).renderPlanetGachaCard(...args));
  const renderMaterials: RenderMaterials = options.renderMaterials ?? (async (...args) => (await import('./gacha-card.ts')).renderPlanetGachaMaterials(...args));
  const readHistory: ReadHistory = options.readHistory ?? (async (...args) => (await import('./gacha-session.ts')).readPlanetSessionHistory(...args));
  let store: ReturnType<typeof createPlanetGachaStore> | undefined, disposed = false;
  const archiveStore = () => store ??= createPlanetGachaStore(dataDirectory, { ownerKey: options.profileScope?.owner, current: access.current });
  function dispose() { if (disposed) return; disposed = true; lifecycle.removeEventListener('abort',dispose); confirmations.clear(); store?.close(); store = undefined; }
  lifecycle.addEventListener('abort', dispose, {once:true});
  async function chooseRole(account: ProfileAccountContext, signal: AbortSignal): Promise<GameRole> {
    const roles = await client.fetchCheckinRoles(account, 'hyg', signal);
    const cn = roles.filter(role => role.gameBiz === 'hyg_cn' && role.region === 'prod_gf_cn');
    const role = await selectOwnedPlanetRole(profiles, account, cn);
    if (!role) throw new GachaCommandError(roles.length && !cn.length ? 'unsupported' : 'missing');
    return role;
  }
  async function cards(archive: PlanetGachaArchive, id: number, signal: AbortSignal, verify: () => Promise<void>) {
    gachaDiagnosticStage('render');
    const nodes = [];
    for (const page of planetGachaPages(buildPlanetGachaCards(archive.catalog, archive.history))) {
      signal.throwIfAborted();
      const result = page.kind === 'pool' ? await render(page.model, id) : await renderMaterials(page.models, id);
      await verify();
      nodes.push(segment.image(result.png));
    }
    if (!nodes.length) throw new GachaCommandError('missing');
    return {type:'forward' as const,nodes};
  }
  return { name:'@lotus-yunzai/planet-gacha',commands:{},dispose, async fallback(message, context) {
    const match = pattern.exec(message);
    if (!match || context.message_type === 'terminal') return;
    if (context.isDelegated && (!matchesQqBotDelegatedExecution(context) || !['抽卡记录','抽取记录'].includes(match[1]!))) return;
    const id = Number(match[2] ?? 1), actor = access.identity(context, message), qq = actor?.owner, action = match[1];
    if (!actor || !qq || id > MAX_PROFILE_ID) return t('gacha.missing',{id});
    if (disposed || lifecycle.aborted) return;
    const signal = AbortSignal.any([lifecycle,context.privateCredentialSignal ?? lifecycle,AbortSignal.timeout(180_000)]);
    const key = `${access.conversationKey ?? context.self_id ?? ''}:${qq}:${id}`;
    let updatingAccount: string | undefined;
    return withGachaDiagnostics({ game:'planet', qq, profileId:id, signal:lifecycle }, async()=>{
    try {
      await actor.verify();
      const account = await profiles.accountContext(qq,id), accountId = profileCookieAccountId(account.account);
      if (!accountId) throw new GachaCommandError('missing');
      const verify = async () => {
        signal.throwIfAborted(); await actor.verify();
        const current = await profiles.accountContext(qq,id);
        if (current.revision !== account.revision || profileCookieAccountId(current.account) !== accountId) throw new GachaCommandError('changed');
        if (disposed) throw new GachaCommandError('changed');
      };
      await verify();
      if (action === '抽卡记录' || action === '抽取记录') {
        gachaDiagnosticStage('archive-read');
        const archive = archiveStore().read(qq,id,accountId);
        if (!archive) return t('gacha.noArchive');
        const selection = await profiles.planetRoleCatalog(qq,id);
        if (selection.revision !== account.revision) throw new GachaCommandError('changed');
        if (selection.selected && selection.selected !== archive.identity.uid) return t('gacha.noArchive');
        if(context.isDelegated){
          const approved=await profiles.planetRoleCatalog(qq,id,{ownedOnly:true});
          if(!approved.roles.some(role=>role.uid===archive.identity.uid&&role.region===archive.identity.region&&role.gameBiz==='hyg_cn'))throw new GachaCommandError('missing');
          await verify();
        }
        return await cards(archive,id,signal,verify);
      }
      const confirmation = confirmations.get(key);
      if (action === '确认更新抽卡记录') {
        confirmations.delete(key);
        if (!confirmation || confirmation.until <= now()) throw new GachaCommandError('confirmExpired');
        if (confirmation.revision !== account.revision || confirmation.accountId !== accountId) throw new GachaCommandError('changed');
      }
      if (updating.has(accountId)) throw new GachaCommandError('busy');
      const role = await chooseRole(account,signal);
      await verify();
      if (action === '更新抽卡记录') {
        for (const [k, pending] of confirmations) if (pending.until <= now()) confirmations.delete(k);
        if (confirmations.size >= 1000) throw new GachaCommandError('busy');
        confirmations.set(key,{until:now()+60_000,revision:account.revision,accountId,uid:role.uid,region:role.region});
        return t('gacha.confirm',{id});
      }
      if (confirmation!.uid !== role.uid || confirmation!.region !== role.region) throw new GachaCommandError('changed');
      if (updating.has(accountId)) throw new GachaCommandError('busy');
      updating.add(accountId); updatingAccount = accountId;
      gachaDiagnosticStage('catalog');
      const catalog = await (options.readCatalog ?? readPlanetGachaCatalog)(transport,signal);
      await verify();
      const poolIds = catalog.flatMap(pool => pool.poolId === undefined ? [] : [pool.poolId]);
      if (poolIds.length !== catalog.length) throw new GachaCommandError('unknownPool');
      gachaDiagnosticStage('history-read');
      const history = await readHistory(account,role,poolIds,{transport,signal,verify});
      if (history.length !== poolIds.length || new Set(history.map(pool => pool.poolId)).size !== poolIds.length || history.some(pool => !poolIds.includes(pool.poolId))) throw new GachaCommandError('failed');
      await verify();
      const identity = {qq,profileId:id,accountId,uid:role.uid,region:'prod_gf_cn' as const};
      // No asynchronous work between the final profile guard and the atomic local write.
      gachaDiagnosticStage('archive-write');
      const archive = archiveStore().save(identity,catalog,history,now());
      return await cards(archive,id,signal,verify);
    } catch (error) {
      if (disposed || lifecycle.aborted || context.privateCredentialSignal?.aborted) return;
      const failure = diagnoseGachaFailure(signal.aborted ? signal.reason : error);
      if (error instanceof GachaCommandError) return t(`gacha.${error.code}`,{id});
      if (error instanceof ProfileError) return t(error.code === 'changed' ? 'gacha.changed' : 'gacha.missing',{id});
      if (error && typeof error === 'object' && 'code' in error) {
        if (error.code === 'busy') return t('gacha.busy');
        if (error.code === 'proxy') return t('gacha.proxy');
      }
      return t(`gacha.error.${failure}`,{profileId:id});
    } finally { if (updatingAccount) updating.delete(updatingAccount); }
    });
  } };
}
