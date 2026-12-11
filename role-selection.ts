import { ProfileError, type createProfileStore, type ProfileAccountContext, type GameRole } from '@lotus-yunzai/account';

type Profiles = Pick<ReturnType<typeof createProfileStore>, 'planetRoleCatalog'>;

export async function selectOwnedPlanetRole(profiles: Profiles, account: ProfileAccountContext,
  owned: readonly GameRole[], fallback: 'first' | 'unique' = 'unique'): Promise<GameRole | undefined> {
  const catalog = await profiles.planetRoleCatalog(account.qq, account.profileId);
  if (catalog.revision !== account.revision) throw new ProfileError('changed', 'planet-profile');
  if (catalog.selected) return owned.find(role => role.uid === catalog.selected);
  const chosen = owned.filter(role => role.chosen), candidates = chosen.length ? chosen : owned;
  return fallback === 'first' || candidates.length === 1 ? candidates[0] : undefined;
}
