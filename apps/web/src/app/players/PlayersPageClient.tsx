'use client';

/* eslint-disable @next/next/no-img-element */

import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Info, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AttendanceProgress } from '@/components/AttendanceProgress';
import { CardTierGuideDialog } from '@/components/CardTierGuideDialog';
import { PlayerCard } from '@/components/PlayerCard';
import { PlayerDetailDialog } from '@/components/PlayerDetailDialog';
import {
  FEATURED_CARD_LIMIT,
  cardKey,
  cardTitle,
  fetchPlayerCatalog,
  frameCardOf,
  seasonLabel,
  type CatalogPosition,
  type CatalogSort,
  type PlayerCard as PlayerCardData,
  type PlayerCatalogItem,
  type PlayerSummary,
} from '@/lib/player-api';
import { useTeamsQuery } from '@/lib/queries';
import { queryKeys } from '@/lib/query-keys';
import { getTeamLogoSrc } from '@/lib/team-logo';
import { usePlayerCollection } from '@/lib/use-player-collection';
import styles from './players.module.css';

export type PlayersTab = 'all' | 'collection';

type OpenTarget = {
  player: PlayerSummary;
  variant: string | null;
  card: PlayerCardData | null;
};

const SEARCH_DELAY_MS = 300;
const REMOVE_CONFIRM_MS = 3000;
const SKELETON_COUNT = 8;
/** 기록을 받는 중인 카드가 있으면 이 간격으로 목록을 다시 읽는다 */
const POLL_INTERVAL_MS = 2500;
/** 최대 이만큼 다시 읽고 멈춘다(약 1분) */
const POLL_LIMIT = 24;

const SORT_OPTIONS: { value: CatalogSort; label: string }[] = [
  { value: 'score', label: '종합 점수순' },
  { value: 'number', label: '등번호순' },
  { value: 'name', label: '이름순' },
];

const POSITION_OPTIONS: { value: CatalogPosition; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'pitcher', label: '투수' },
  { value: 'hitter', label: '타자' },
];

function useDebounced(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function SkeletonGrid({ count = SKELETON_COUNT }: { count?: number }) {
  return (
    <ul aria-hidden="true" className={styles.grid}>
      {Array.from({ length: count }).map((_, index) => (
        <li key={index}>
          <span className={`skeleton ${styles.cardSkeleton}`} />
        </li>
      ))}
    </ul>
  );
}

function placeholderOf(item: PlayerCatalogItem, polling: boolean) {
  if (item.status === 'ready') return undefined;
  if (item.status === 'empty') return 'empty' as const;
  return polling ? ('loading' as const) : ('pending' as const);
}

function CatalogPanel({
  onOpen,
  ownedCount,
}: {
  onOpen: (target: OpenTarget) => void;
  ownedCount: (kboPlayerId: string) => number;
}) {
  const [keyword, setKeyword] = useState('');
  const [teamId, setTeamId] = useState<number | null>(null);
  const [sort, setSort] = useState<CatalogSort>('score');
  const [position, setPosition] = useState<CatalogPosition>('all');
  const searchWord = useDebounced(keyword.trim(), SEARCH_DELAY_MS);
  const teamsQuery = useTeamsQuery();

  const catalogQuery = useInfiniteQuery({
    queryKey: queryKeys.playerCatalog({ keyword: searchWord, teamId, sort, position }),
    queryFn: ({ pageParam }) =>
      fetchPlayerCatalog({ keyword: searchWord, teamId, sort, position, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    staleTime: 60 * 1000,
  });
  const pages = catalogQuery.data?.pages ?? [];
  const items = pages.flatMap((page) => page.items);
  const total = pages[0]?.total ?? 0;

  // 서버가 뒤에서 기록을 받는 동안 잠깐씩 다시 읽어 카드를 채운다
  const pollKey = JSON.stringify([searchWord, teamId, sort, position, pages.length]);
  const [polls, setPolls] = useState({ key: '', count: 0 });
  const pollCount = polls.key === pollKey ? polls.count : 0;
  const hasPending = items.some((item) => item.status === 'pending');
  const polling = hasPending && pollCount < POLL_LIMIT;
  const { refetch, dataUpdatedAt } = catalogQuery;

  useEffect(() => {
    if (!polling) return;
    const timer = window.setTimeout(() => {
      setPolls({ key: pollKey, count: pollCount + 1 });
      void refetch();
    }, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [polling, pollKey, pollCount, refetch, dataUpdatedAt]);

  return (
    <>
      <div className={styles.toolbar}>
        <label className={styles.searchBox}>
          <Search aria-hidden="true" className={styles.searchIcon} size={18} />
          <span className="sr-only">선수 이름</span>
          <input
            autoComplete="off"
            enterKeyHint="search"
            maxLength={20}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="선수 이름 검색"
            type="search"
            value={keyword}
          />
          {keyword ? (
            <button
              aria-label="검색어 지우기"
              className={styles.clear}
              onClick={() => setKeyword('')}
              type="button"
            >
              <X aria-hidden="true" size={16} />
            </button>
          ) : null}
        </label>

        <div aria-label="포지션" className={styles.segment} role="group">
          {POSITION_OPTIONS.map((option) => (
            <button
              aria-pressed={position === option.value}
              key={option.value}
              onClick={() => setPosition(option.value)}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>

        <label className={styles.sort}>
          <span className="sr-only">정렬</span>
          <select
            onChange={(event) => setSort(event.target.value as CatalogSort)}
            value={sort}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div aria-label="구단" className={styles.teamChips} role="group">
        <button
          aria-pressed={teamId === null}
          className={styles.teamChip}
          onClick={() => setTeamId(null)}
          type="button"
        >
          <span className={styles.allMark} aria-hidden="true">
            KBO
          </span>
          전체
        </button>
        {(teamsQuery.data?.items ?? []).map((team) => {
          const logo = getTeamLogoSrc(team);
          return (
            <button
              aria-pressed={teamId === team.id}
              className={styles.teamChip}
              key={team.id}
              onClick={() => setTeamId(team.id)}
              type="button"
            >
              {logo ? <img alt="" className={styles.teamLogo} src={logo} /> : null}
              {team.shortName}
            </button>
          );
        })}
      </div>

      <p aria-live="polite" className={styles.summary}>
        {catalogQuery.isPending
          ? '선수 목록을 불러오는 중…'
          : searchWord
            ? `검색 결과 ${total.toLocaleString('ko-KR')}명${searchWord.length >= 2 ? ' · 은퇴·이적 선수 포함' : ' · 2글자 이상 입력 시 은퇴 선수 포함'}`
            : `현역 선수 ${total.toLocaleString('ko-KR')}명`}
        {polling ? <span className={styles.syncing}> · 선수 기록 갱신 중</span> : null}
      </p>

      {catalogQuery.isPending ? (
        <SkeletonGrid />
      ) : catalogQuery.isError ? (
        <div className={styles.empty}>
          <strong>선수 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</strong>
          <button
            className="btn btn-ghost"
            onClick={() => void catalogQuery.refetch()}
            type="button"
          >
            다시 시도
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className={styles.empty}>
          <strong>
            {searchWord
              ? `'${searchWord}' 선수를 찾을 수 없습니다. 이름을 다시 확인해 주세요.`
              : '조건에 맞는 선수가 없습니다.'}
          </strong>
        </div>
      ) : (
        <>
          <ul className={styles.grid}>
            {items.map((item) => {
              const owned = ownedCount(item.player.kboPlayerId);
              return (
                <li key={item.player.kboPlayerId}>
                  <PlayerCard
                    badge={owned ? `보유 ${owned}` : undefined}
                    card={item.card ?? frameCardOf(item.player)}
                    onOpen={() =>
                      onOpen({
                        player: item.player,
                        variant: item.card?.variant ?? null,
                        card: item.card,
                      })
                    }
                    placeholder={placeholderOf(item, polling)}
                    size="fluid"
                  />
                </li>
              );
            })}
          </ul>
          {catalogQuery.hasNextPage ? (
            <button
              className={`btn btn-ghost ${styles.more}`}
              disabled={catalogQuery.isFetchingNextPage}
              onClick={() => void catalogQuery.fetchNextPage()}
              type="button"
            >
              {catalogQuery.isFetchingNextPage
                ? '불러오는 중…'
                : `더 보기 (${items.length.toLocaleString('ko-KR')}/${total.toLocaleString('ko-KR')})`}
            </button>
          ) : null}
        </>
      )}
    </>
  );
}

function CollectionPanel({
  onOpen,
  onBrowse,
  onOpenGuide,
}: {
  onOpen: (target: OpenTarget) => void;
  onBrowse: () => void;
  onOpenGuide: () => void;
}) {
  const collection = usePlayerCollection();
  const [keyword, setKeyword] = useState('');
  // 삭제는 한 번 더 눌러야 실행된다(실수로 누르는 것 방지)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmRemoveId) return;
    const timer = window.setTimeout(() => setConfirmRemoveId(null), REMOVE_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [confirmRemoveId]);

  if (!collection.token) {
    return (
      <div className={styles.empty}>
        <strong>로그인 후 컬렉션을 관리할 수 있습니다.</strong>
        <Link className="btn btn-primary" href="/login">
          로그인
        </Link>
      </div>
    );
  }

  if (collection.isLoading) return <SkeletonGrid count={4} />;

  const { cards, featured } = collection;
  const open = (card: PlayerCardData) =>
    onOpen({ player: card, variant: card.variant, card });
  const trimmedKeyword = keyword.trim().toLowerCase();
  const filteredCards = trimmedKeyword
    ? cards.filter((card) => {
        const haystack = [
          card.name,
          card.teamLabel ?? '',
          card.position ?? '',
          card.backNumber ?? '',
          card.season ? String(card.season) : '통산',
          seasonLabel(card),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(trimmedKeyword);
      })
    : cards;

  function remove(card: PlayerCardData) {
    if (confirmRemoveId === cardKey(card)) {
      setConfirmRemoveId(null);
      collection.remove(card);
    } else {
      setConfirmRemoveId(cardKey(card));
    }
  }

  if (cards.length === 0) {
    return (
      <div className={styles.empty}>
        <strong>보유 중인 카드가 없습니다.</strong>
        <span>전체 선수에서 카드를 눌러 컬렉션에 추가해 주세요.</span>
        <button className="btn btn-primary" onClick={onBrowse} type="button">
          전체 선수 보기
        </button>
      </div>
    );
  }

  return (
    <>
      <section aria-labelledby="featured-title" className={styles.featured}>
        <div className={styles.sectionHead}>
          <h2 id="featured-title">
            대표 카드 <span>{featured.length}/{FEATURED_CARD_LIMIT}</span>
          </h2>
          <p>공개 프로필에 표시됩니다. 올해 직관 5회 플래티넘 · 10회 다이아 · 20회 레전드로 승급합니다.</p>
          <button
            className={styles.inlineGuideBtn}
            onClick={onOpenGuide}
            type="button"
          >
            <Info aria-hidden="true" size={14} />
            등급 기준
          </button>
        </div>
        <ol className={styles.slots}>
          {Array.from({ length: FEATURED_CARD_LIMIT }).map((_, index) => {
            const card = featured[index];
            return (
              <li key={card ? cardKey(card) : `empty-${index}`}>
                {card ? (
                  <>
                    <PlayerCard card={card} onOpen={() => open(card)} size="fluid">
                      <AttendanceProgress card={card} compact />
                    </PlayerCard>
                    <button
                      aria-label={`대표 ${index + 1} ${cardTitle(card)} 해제`}
                      className={styles.slotRemove}
                      disabled={collection.isBusy}
                      onClick={() => collection.toggleFeatured(card)}
                      type="button"
                    >
                      <X aria-hidden="true" size={16} />
                    </button>
                  </>
                ) : (
                  <div className={styles.slotEmpty}>
                    <strong>대표 {index + 1}</strong>
                    <span>아래 카드에서 대표 설정을 눌러 주세요.</span>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="owned-title" className={styles.owned}>
        <div className={styles.ownedHead}>
          <h2 id="owned-title">
            보유 카드{' '}
            <span>
              {trimmedKeyword
                ? `${filteredCards.length}/${cards.length}장`
                : `${cards.length}장`}
            </span>
          </h2>
          <label className={`${styles.searchBox} ${styles.collectionSearch}`}>
            <Search aria-hidden="true" className={styles.searchIcon} size={16} />
            <span className="sr-only">보유 선수 검색</span>
            <input
              autoComplete="off"
              enterKeyHint="search"
              maxLength={20}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="보유 선수·구단·시즌 검색"
              type="search"
              value={keyword}
            />
            {keyword ? (
              <button
                aria-label="검색어 지우기"
                className={styles.clear}
                onClick={() => setKeyword('')}
                type="button"
              >
                <X aria-hidden="true" size={15} />
              </button>
            ) : null}
          </label>
        </div>
        {filteredCards.length === 0 ? (
          <div className={styles.empty}>
            <strong>&lsquo;{keyword.trim()}&rsquo;에 맞는 보유 카드가 없습니다.</strong>
            <button
              className="btn btn-ghost"
              onClick={() => setKeyword('')}
              type="button"
            >
              검색어 지우기
            </button>
          </div>
        ) : (
          <ul className={styles.grid}>
            {filteredCards.map((card) => {
              const isFeatured = card.featuredOrder !== null;
              const confirming = confirmRemoveId === cardKey(card);
              return (
                <li key={cardKey(card)}>
                  <PlayerCard card={card} onOpen={() => open(card)} size="fluid">
                    <div className={styles.cardActions}>
                      <button
                        aria-pressed={isFeatured}
                        className={`btn btn-sm ${isFeatured ? 'btn-primary' : 'btn-ghost'}`}
                        disabled={collection.isBusy}
                        onClick={() => collection.toggleFeatured(card)}
                        type="button"
                      >
                        {isFeatured ? `대표 ${card.featuredOrder} 해제` : '대표 설정'}
                      </button>
                      <button
                        className={`btn btn-sm ${confirming ? styles.danger : 'btn-ghost'}`}
                        disabled={collection.isBusy}
                        onClick={() => remove(card)}
                        type="button"
                      >
                        {confirming ? '삭제 확인' : '삭제'}
                      </button>
                    </div>
                  </PlayerCard>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

export default function PlayersPageClient({ initialTab }: { initialTab: PlayersTab }) {
  const [tab, setTab] = useState<PlayersTab>(initialTab);
  const [openTarget, setOpenTarget] = useState<OpenTarget | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const collection = usePlayerCollection();

  const ownedByPlayer = new Map<string, number>();
  for (const card of collection.cards) {
    ownedByPlayer.set(card.kboPlayerId, (ownedByPlayer.get(card.kboPlayerId) ?? 0) + 1);
  }

  function selectTab(next: PlayersTab) {
    setTab(next);
    // 새로 고침·공유해도 같은 탭이 열리게 주소만 바꾼다
    window.history.replaceState(
      null,
      '',
      next === 'collection' ? '/players?tab=collection' : '/players',
    );
  }

  return (
    <main className={`app-shell with-bottom-nav ${styles.page}`}>
      <header className={styles.head}>
        <div>
          <span className={styles.eyebrow}>KBO</span>
          <h1>선수 카드</h1>
        </div>
        <button
          className={styles.guideBtn}
          onClick={() => setGuideOpen(true)}
          type="button"
        >
          <Info aria-hidden="true" size={16} />
          등급 기준
        </button>
      </header>

      <div aria-label="선수 카드 보기" className={styles.tabs} role="tablist">
        <button
          aria-controls="players-panel"
          aria-selected={tab === 'all'}
          id="players-tab-all"
          onClick={() => selectTab('all')}
          role="tab"
          type="button"
        >
          전체 선수
        </button>
        <button
          aria-controls="players-panel"
          aria-selected={tab === 'collection'}
          id="players-tab-collection"
          onClick={() => selectTab('collection')}
          role="tab"
          type="button"
        >
          내 컬렉션
          {collection.token ? <strong>{collection.cards.length}</strong> : null}
        </button>
      </div>

      <section
        aria-labelledby={tab === 'all' ? 'players-tab-all' : 'players-tab-collection'}
        className={styles.panel}
        id="players-panel"
        role="tabpanel"
      >
        {tab === 'all' ? (
          <CatalogPanel
            onOpen={setOpenTarget}
            ownedCount={(kboPlayerId) => ownedByPlayer.get(kboPlayerId) ?? 0}
          />
        ) : (
          <CollectionPanel
            onBrowse={() => selectTab('all')}
            onOpen={setOpenTarget}
            onOpenGuide={() => setGuideOpen(true)}
          />
        )}
      </section>

      {guideOpen ? (
        <CardTierGuideDialog onClose={() => setGuideOpen(false)} />
      ) : null}

      {openTarget ? (
        <PlayerDetailDialog
          initialCard={openTarget.card}
          initialVariant={openTarget.variant}
          key={openTarget.player.kboPlayerId}
          onClose={() => setOpenTarget(null)}
          player={openTarget.player}
        />
      ) : null}
    </main>
  );
}
