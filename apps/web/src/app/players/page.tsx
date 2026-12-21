import { QuerySeed } from '@/components/QuerySeed';
import type { PlayerCatalogPage } from '@/lib/player-api';
import { queryKeys } from '@/lib/query-keys';
import { listPublicTeams, requestPublic } from '@/lib/server-baseball-api';
import PlayersPageClient, { type PlayersTab } from './PlayersPageClient';

export default async function PlayersPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { tab } = await searchParams;
  const initialTab: PlayersTab = tab === 'collection' ? 'collection' : 'all';
  const [teams, firstPage] = await Promise.all([
    listPublicTeams(),
    requestPublic<PlayerCatalogPage>('/players?page=1&sort=score&position=all', 60),
  ]);

  return (
    <QuerySeed
      entries={[
        { queryKey: queryKeys.teams(), data: teams },
        {
          queryKey: queryKeys.playerCatalog({
            keyword: '',
            teamId: null,
            sort: 'score',
            position: 'all',
          }),
          data: firstPage ? { pages: [firstPage], pageParams: [1] } : null,
        },
      ]}
    >
      <PlayersPageClient initialTab={initialTab} />
    </QuerySeed>
  );
}
