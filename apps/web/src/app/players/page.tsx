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
    // 초기 워밍 중 pending 응답이 60초 동안 고정되지 않도록 매 요청 최신 DB 캐시를 읽는다.
    requestPublic<PlayerCatalogPage>('/players?page=1&sort=score&position=all', 0),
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
