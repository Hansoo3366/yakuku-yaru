'use client';

/* eslint-disable @next/next/no-img-element */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AttendanceProgress } from '@/components/AttendanceProgress';
import { PlayerCard } from '@/components/PlayerCard';
import { PlayerPhoto } from '@/components/PlayerPhoto';
import { RecordTableView } from '@/components/RecordTableView';
import { StatTerm } from '@/components/StatGlossary';
import { ApiError } from '@/lib/api';
import type { FreeAgent, PlayerRecord } from '@/lib/baseball-api';
import { getKoreaDateString } from '@/lib/date-format';
import {
  formatFreeAgentBreakdown,
  formatFreeAgentDeal,
  formatManwon,
} from '@/lib/fa-amount';
import {
  cardKey,
  cardTierOf,
  describePlayer,
  type CardTier,
  detailStatsOf,
  fetchPlayerCards,
  frameCardOf,
  profileItemsOf,
  type PlayerCard as PlayerCardData,
  type PlayerSummary,
} from '@/lib/player-api';
import { useFreeAgentRecordQuery } from '@/lib/queries';
import { queryKeys } from '@/lib/query-keys';
import { getTeamLogoSrc } from '@/lib/team-logo';
import { usePlayerCollection } from '@/lib/use-player-collection';
import styles from './player-detail-dialog.module.css';

const REMOVE_CONFIRM_MS = 3000;

type RecordTab = 'career' | 'recent';

/** "20000만원" → "2억 원", "1100000달러" → "110만 달러" / "150000달러" → "15만 달러" */
function formatProfileValue(value: string) {
  const manwon = value.match(/^([\d,]+)만원$/)?.[1];
  if (manwon) {
    return `${formatManwon(Number(manwon.replace(/,/g, '')))} 원`;
  }
  const dollars = value.match(/^([\d,]+)달러$/)?.[1];
  if (dollars) {
    const amount = Number(dollars.replace(/,/g, ''));
    if (Number.isFinite(amount) && amount > 0) {
      if (amount >= 10_000 && amount % 10_000 === 0) {
        return `${(amount / 10_000).toLocaleString('ko-KR')}만 달러`;
      }
      return `$${amount.toLocaleString('ko-KR')}`;
    }
  }
  return value;
}

/** KBO 경력은 지금 팀 직전까지만 적는다. 끝에 지금 팀을 붙인다. */
function withCurrentTeam(career: string, teamName: string) {
  return career.split('-').at(-1) === teamName
    ? career
    : `${career}-${teamName}`;
}

function describeFreeAgentStatus(freeAgent: FreeAgent) {
  if (!freeAgent.newTeam) return 'FA 미계약';

  const deal = formatFreeAgentDeal(freeAgent);
  const move =
    freeAgent.newTeam.id === freeAgent.previousTeam.id
      ? `${freeAgent.newTeam.shortName} 잔류`
      : `${freeAgent.previousTeam.shortName} → ${freeAgent.newTeam.shortName} 이적`;

  return deal ? `${move} · ${deal}` : move;
}

/** 통산 표에서 존재하는 연도 목록(최신순) */
function careerSeasonsOf(record: PlayerRecord | null): number[] {
  const seen = new Set<number>();
  for (const row of record?.career?.rows ?? []) {
    const year = Number(row[0]);
    if (Number.isInteger(year) && year >= 1982) seen.add(year);
  }
  return [...seen].sort((a, b) => b - a);
}

type SeasonOption = {
  id: string;
  label: string;
  subLabel?: string | null;
  /** 점수 옆 등급 점(골드·실버·브론즈) */
  tier?: CardTier;
  owned?: boolean;
  isCareer?: boolean;
};

/** 모달 상단 전체 너비 시즌 전환 바. 4자리 연도와 통산을 명확히 구분한다. */
function SeasonBar({
  options,
  activeId,
  onSelect,
}: {
  options: SeasonOption[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  if (!options.length) return null;
  const seasonOptions = options.filter((item) => !item.isCareer);
  const careerOption = options.find((item) => item.isCareer) ?? null;

  return (
    <div aria-label="시즌 선택" className={styles.seasonBar} role="group">
      <span className={styles.seasonBarLabel}>시즌</span>
      <div className={styles.seasonRail}>
        {seasonOptions.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              aria-pressed={active}
              className={styles.seasonPill}
              key={item.id}
              onClick={() => onSelect(item.id)}
              type="button"
            >
              <strong>{item.label}</strong>
              {item.subLabel ? (
                <span className={styles.seasonScore}>
                  {item.tier && item.tier !== 'plain' ? (
                    <i aria-hidden="true" className={styles.tierDot} data-tier={item.tier} />
                  ) : null}
                  {item.subLabel}
                </span>
              ) : null}
              {item.owned ? <em aria-label="보유 중" className={styles.seasonDot} /> : null}
            </button>
          );
        })}
        {careerOption ? (
          <>
            {seasonOptions.length > 0 ? (
              <span aria-hidden="true" className={styles.seasonDivider} />
            ) : null}
            <button
              aria-pressed={careerOption.id === activeId}
              className={styles.seasonPill}
              data-career="true"
              key={careerOption.id}
              onClick={() => onSelect(careerOption.id)}
              type="button"
            >
              <strong>{careerOption.label}</strong>
              {careerOption.subLabel ? (
                <span className={styles.seasonScore}>
                  {careerOption.tier && careerOption.tier !== 'plain' ? (
                    <i
                      aria-hidden="true"
                      className={styles.tierDot}
                      data-tier={careerOption.tier}
                    />
                  ) : null}
                  {careerOption.subLabel}
                </span>
              ) : null}
              {careerOption.owned ? (
                <em aria-label="보유 중" className={styles.seasonDot} />
              ) : null}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 공통 다이얼로그 껍데기: 포커스 트랩 · Esc 닫기 · 스크롤 잠금 · 헤더 · 시즌 바 · 스크롤 본문.
 */
function DialogShell({
  titleId,
  layout = 'wide',
  header,
  subHeader,
  onClose,
  children,
}: {
  titleId: string;
  layout?: 'wide' | 'single';
  header: ReactNode;
  subHeader?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  return (
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className={styles.backdrop}
      onClick={() => onCloseRef.current()}
      role="dialog"
    >
      <section
        className={styles.dialog}
        data-layout={layout}
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
      >
        <header className={styles.head}>
          {header}
          <button
            aria-label="선수 상세 닫기"
            className={styles.close}
            onClick={() => onCloseRef.current()}
            ref={closeButtonRef}
            type="button"
          >
            <X aria-hidden="true" size={20} />
          </button>
        </header>

        {subHeader}

        <div className={styles.scroll}>{children}</div>
      </section>
    </div>
  );
}

/**
 * 공통 선수 상세 기록 본문:
 * 선택 시즌(또는 통산) 세부 스탯 타일 · 주요 기록 순위 · 선수 기본 정보 · 연도별/최근 10경기 표 · 출처.
 */
function PlayerRecordDetails({
  titleId,
  record,
  season,
  fallbackCard,
  isRetired,
  currentTeamShortName,
  syncedAt,
  showCardScoreNote,
  onSelectSeasonRow,
}: {
  titleId: string;
  record: PlayerRecord | null;
  /** null 이면 통산 기록 */
  season: number | null;
  fallbackCard?: PlayerCardData | null;
  isRetired: boolean;
  currentTeamShortName?: string | null;
  syncedAt?: string | null;
  showCardScoreNote?: boolean;
  onSelectSeasonRow?: (rowKey: string) => void;
}) {
  const [tab, setTab] = useState<RecordTab>('career');
  const groups = detailStatsOf(record, season);
  const profile = profileItemsOf(record, isRetired);
  const latestYear = careerSeasonsOf(record)[0] ?? null;
  const hasRecent = Boolean(record?.recent?.rows.length) && !isRetired;
  const activeTab: RecordTab = tab === 'recent' && hasRecent ? 'recent' : 'career';

  return (
    <div className={styles.detail}>
      <section aria-labelledby={`${titleId}-stats`}>
        <h3 className={styles.sectionTitle} id={`${titleId}-stats`}>
          {season === null ? '통산 기록' : `${season} 정규시즌 기록`}
        </h3>
        {groups.length ? (
          groups.map((group, index) => (
            <div className={styles.statGroup} key={`${group.teamLabel}-${index}`}>
              {groups.length > 1 && group.teamLabel ? (
                <p className={styles.statTeam}>{group.teamLabel}</p>
              ) : null}
              <dl className={styles.stats}>
                {group.items.map((item) => (
                  <div key={item.key}>
                    <dt>
                      <StatTerm abbr={item.key} label={item.label} />
                    </dt>
                    <dd>{item.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))
        ) : fallbackCard?.stats ? (
          <dl className={styles.stats}>
            {fallbackCard.stats.items.map((item) => (
              <div key={item.key}>
                <dt>
                  <StatTerm abbr={item.key} label={item.label} />
                </dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={styles.notice}>세부 기록이 없습니다.</p>
        )}
      </section>

      {record?.rankings?.rows.length ? (
        <section aria-label="주요 기록 순위" className={styles.rankings}>
          <h3 className={styles.sectionTitle}>주요 기록 순위</h3>
          <ul>
            {record.rankings.rows.slice(0, 8).map((row, index) => (
              <li key={index}>
                <span>{row[0]}</span>
                <strong>
                  {row[1]} {row[2]}
                </strong>
                <b>{row[3]}위</b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {profile.length ? (
        <section aria-label="선수 정보">
          <dl className={styles.profile}>
            {profile.map((item) => (
              <div key={item.label}>
                <dt>
                  {item.label === '연봉' && latestYear
                    ? `${latestYear} 연봉`
                    : item.label}
                </dt>
                <dd>
                  {item.label === '경력' && currentTeamShortName
                    ? withCurrentTeam(item.value, currentTeamShortName)
                    : formatProfileValue(item.value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {record?.career || hasRecent ? (
        <section aria-label="경기 기록표" className={styles.tables}>
          <div aria-label="기록표 종류" className={styles.tabs} role="tablist">
            <button
              aria-selected={activeTab === 'career'}
              onClick={() => setTab('career')}
              role="tab"
              type="button"
            >
              연도별 기록
            </button>
            {hasRecent ? (
              <button
                aria-selected={activeTab === 'recent'}
                onClick={() => setTab('recent')}
                role="tab"
                type="button"
              >
                최근 10경기
              </button>
            ) : null}
          </div>
          <div role="tabpanel">
            {activeTab === 'career' && record?.career ? (
              <RecordTableView
                activeRowKey={season === null ? 'total' : String(season)}
                caption="연도별 정규시즌 기록과 통산"
                onSelectRow={onSelectSeasonRow}
                table={record.career}
              />
            ) : null}
            {activeTab === 'recent' && record?.recent ? (
              <RecordTableView caption="최근 10경기 기록" table={record.recent} />
            ) : null}
          </div>
        </section>
      ) : null}

      <p className={styles.source}>
        KBO 정규시즌 기록 기준
        {syncedAt ? ` · ${getKoreaDateString(syncedAt)} 갱신` : ''}
        {showCardScoreNote
          ? ' · 종합 점수(타자 OPS · 투수 평균자책): 80+ 골드, 70+ 실버'
          : ''}
      </p>
    </div>
  );
}

/** 카드 + 상세 기록 모드 (/players, 팬 프로필, 팬 컬렉션) */
function CardPlayerDetailDialog({
  player,
  initialVariant,
  initialCard,
  onClose,
}: {
  player: PlayerSummary;
  initialVariant?: string | null;
  /** 목록에서 이미 보고 있던 카드. 기록을 받는 동안 왼쪽에 먼저 보여 준다 */
  initialCard?: PlayerCardData | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const collection = usePlayerCollection();
  const [variant, setVariant] = useState<string | null>(initialVariant ?? null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const cardsQuery = useQuery({
    queryKey: queryKeys.playerCards(player.kboPlayerId),
    queryFn: () => fetchPlayerCards(player),
    staleTime: 10 * 60 * 1000,
  });

  // 기록을 처음 받은 선수는 그리드에서도 카드로 바뀌게 목록을 다시 읽는다
  const loadedAt = cardsQuery.dataUpdatedAt;
  useEffect(() => {
    if (!loadedAt) return;
    void queryClient.invalidateQueries({ queryKey: ['player-catalog'] });
  }, [loadedAt, queryClient]);

  useEffect(() => {
    if (!confirmRemove) return;
    const timer = window.setTimeout(() => setConfirmRemove(false), REMOVE_CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [confirmRemove]);

  const data = cardsQuery.data;
  const summary = data?.player ?? player;
  const options = data?.cards ?? [];
  const card = options.find((item) => item.variant === variant) ?? options[0] ?? null;
  const record = data?.record ?? null;
  const owned = card ? collection.ownedCardOf(card) : null;
  // 보유 카드면 대표 순서·직관 승급까지 반영한 모습으로 보여 준다
  const shownCard =
    card && owned
      ? {
          ...card,
          featuredOrder: owned.featuredOrder,
          attendedGames: owned.attendedGames,
          attendedYear: owned.attendedYear,
        }
      : card;
  const titleId = `player-detail-${player.kboPlayerId}`;

  function chooseVariant(next: string) {
    setVariant(next);
    setConfirmRemove(false);
  }

  const seasonOptions: SeasonOption[] = options.map((option) => ({
    id: option.variant,
    label: option.season === null ? '통산' : String(option.season),
    subLabel: option.stats?.overall ? String(option.stats.overall) : null,
    tier: cardTierOf(option),
    owned: collection.ownedKeys.has(cardKey(option)),
    isCareer: option.season === null,
  }));

  function selectSeasonRow(rowKey: string) {
    const targetVariant = rowKey === 'total' ? 'career' : rowKey;
    if (options.some((option) => option.variant === targetVariant)) {
      chooseVariant(targetVariant);
    }
  }

  return (
    <DialogShell
      header={
        <div>
          <h2 id={titleId}>
            {summary.name}
            {summary.backNumber && !summary.isRetired ? (
              <span> #{summary.backNumber}</span>
            ) : null}
          </h2>
          <p>{describePlayer(summary)}</p>
        </div>
      }
      layout="wide"
      onClose={onClose}
      subHeader={
        card ? (
          <SeasonBar
            activeId={card.variant}
            onSelect={chooseVariant}
            options={seasonOptions}
          />
        ) : null
      }
      titleId={titleId}
    >
      {cardsQuery.isPending ? (
        <div aria-busy="true" className={styles.body}>
          <aside className={styles.cardColumn}>
            <PlayerCard
              card={initialCard ?? frameCardOf(player)}
              placeholder={initialCard?.stats ? undefined : 'loading'}
              size="lg"
            />
            <span className={`skeleton ${styles.actionSkeleton}`} />
          </aside>
          <div className={styles.detail}>
            <span className="sr-only">KBO 기록을 불러오는 중…</span>
            <span className={`skeleton ${styles.lineSkeleton}`} />
            <div className={styles.stats}>
              {Array.from({ length: 12 }).map((_, index) => (
                <span className={`skeleton ${styles.tileSkeleton}`} key={index} />
              ))}
            </div>
            <span className={`skeleton ${styles.tableSkeleton}`} />
          </div>
        </div>
      ) : cardsQuery.isError ? (
        <p className={styles.notice}>
          {cardsQuery.error instanceof ApiError
            ? cardsQuery.error.message
            : '기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}
        </p>
      ) : !card ? (
        <p className={styles.notice}>
          {summary.name} 선수는 1군 기록이 없어 카드를 표시할 수 없습니다.
        </p>
      ) : (
        <div className={styles.body}>
          <aside className={styles.cardColumn}>
            <PlayerCard card={shownCard ?? card} size="lg" />

            {owned && shownCard ? <AttendanceProgress card={shownCard} /> : null}

            <div className={styles.actions}>
              {!collection.token ? (
                <Link className="btn btn-primary" href="/login">
                  로그인 후 추가
                </Link>
              ) : !owned ? (
                <button
                  className="btn btn-primary"
                  disabled={collection.isBusy}
                  onClick={() => collection.add(card)}
                  type="button"
                >
                  {collection.isAdding ? '추가 중…' : '컬렉션에 추가'}
                </button>
              ) : (
                <>
                  <button
                    aria-pressed={owned.featuredOrder !== null}
                    className={`btn ${owned.featuredOrder !== null ? 'btn-primary' : 'btn-ghost'}`}
                    disabled={collection.isBusy}
                    onClick={() => collection.toggleFeatured(card)}
                    type="button"
                  >
                    {owned.featuredOrder !== null
                      ? `대표 ${owned.featuredOrder} 해제`
                      : '대표 설정'}
                  </button>
                  <button
                    className={`btn ${confirmRemove ? styles.danger : 'btn-ghost'}`}
                    disabled={collection.isBusy}
                    onClick={() => {
                      if (confirmRemove) {
                        setConfirmRemove(false);
                        collection.remove(card);
                      } else {
                        setConfirmRemove(true);
                      }
                    }}
                    type="button"
                  >
                    {confirmRemove ? '삭제 확인' : '컬렉션에서 삭제'}
                  </button>
                </>
              )}
            </div>
          </aside>

          <PlayerRecordDetails
            currentTeamShortName={summary.isRetired ? null : summary.teamLabel}
            fallbackCard={card}
            isRetired={summary.isRetired}
            onSelectSeasonRow={selectSeasonRow}
            record={record}
            season={card.season}
            showCardScoreNote
            syncedAt={data?.recordSyncedAt}
            titleId={titleId}
          />
        </div>
      )}
    </DialogShell>
  );
}

/** FA 계약 + 상세 기록 모드 (/fa, 홈 스토브리그) */
function FreeAgentDetailDialog({
  freeAgent,
  onClose,
}: {
  freeAgent: FreeAgent;
  onClose: () => void;
}) {
  const recordQuery = useFreeAgentRecordQuery(freeAgent.id);
  const record = recordQuery.data?.record ?? null;
  const seasons = careerSeasonsOf(record);
  const [selectedSeason, setSelectedSeason] = useState<number | 'career' | null>(null);
  const activeSeason: number | null =
    selectedSeason === 'career'
      ? null
      : selectedSeason ?? seasons[0] ?? null;

  const team = freeAgent.newTeam ?? freeAgent.previousTeam;
  const breakdown = formatFreeAgentBreakdown(freeAgent);
  const backNumber = record?.profile.find((item) => item.label === '등번호')?.value;
  const handedness = record?.profile
    .find((item) => item.label === '포지션')
    ?.value.match(/\(([^)]+)\)/)?.[1];
  const titleId = `fa-player-detail-${freeAgent.id}`;

  const seasonOptions: SeasonOption[] = [
    ...seasons.map((year) => ({
      id: String(year),
      label: String(year),
    })),
    ...(record?.career?.total
      ? [{ id: 'career', label: '통산', isCareer: true }]
      : []),
  ];
  const activeSeasonId = activeSeason === null ? 'career' : String(activeSeason);

  function selectSeasonId(id: string) {
    if (id === 'career' || id === 'total') {
      setSelectedSeason('career');
      return;
    }
    const year = Number(id);
    if (seasons.includes(year)) setSelectedSeason(year);
  }

  return (
    <DialogShell
      header={
        <div className={styles.faHead}>
          <PlayerPhoto
            className={styles.faPhoto}
            height={68}
            profileImageUrl={freeAgent.profileImageUrl}
            width={68}
          />
          <div className={styles.faIdentity}>
            <span className={styles.faTeam}>
              <img alt="" src={getTeamLogoSrc(team)} />
              {team.name}
            </span>
            <h2 id={titleId}>
              {freeAgent.playerName}
              {backNumber ? <span> #{backNumber}</span> : null}
            </h2>
            <p>
              {freeAgent.position}
              {handedness ? ` · ${handedness}` : ''}
            </p>
          </div>
        </div>
      }
      layout="single"
      onClose={onClose}
      subHeader={
        record && seasonOptions.length > 0 ? (
          <SeasonBar
            activeId={activeSeasonId}
            onSelect={selectSeasonId}
            options={seasonOptions}
          />
        ) : null
      }
      titleId={titleId}
    >
      <div className={styles.singleBody}>
        <div
          className={styles.faBanner}
          data-signed={Boolean(freeAgent.newTeam) || undefined}
        >
          <strong>{describeFreeAgentStatus(freeAgent)}</strong>
          {breakdown ? <span>{breakdown}</span> : null}
        </div>

        {recordQuery.isPending ? (
          <p className={styles.notice}>KBO 기록을 불러오는 중…</p>
        ) : !record ? (
          <p className={styles.notice}>
            KBO 선수 기록과 연결되지 않았습니다.
          </p>
        ) : (
          <PlayerRecordDetails
            currentTeamShortName={team.shortName}
            isRetired={false}
            onSelectSeasonRow={selectSeasonId}
            record={record}
            season={activeSeason}
            syncedAt={recordQuery.data?.syncedAt}
            titleId={titleId}
          />
        )}
      </div>
    </DialogShell>
  );
}

export type PlayerDetailDialogProps =
  | {
      player: PlayerSummary;
      initialVariant?: string | null;
      initialCard?: PlayerCardData | null;
      onClose: () => void;
    }
  | {
      freeAgent: FreeAgent;
      onClose: () => void;
    };

/**
 * 통합 선수 상세 모달.
 * - player 전달 시: 시즌 카드 · 컬렉션 관리 + 상세 기록 (/players, 팬 프로필/컬렉션)
 * - freeAgent 전달 시: FA 계약 현황 + 상세 기록 (/fa, 홈 스토브리그)
 */
export function PlayerDetailDialog(props: PlayerDetailDialogProps) {
  if ('freeAgent' in props) {
    return (
      <FreeAgentDetailDialog
        freeAgent={props.freeAgent}
        onClose={props.onClose}
      />
    );
  }
  return (
    <CardPlayerDetailDialog
      initialCard={props.initialCard}
      initialVariant={props.initialVariant}
      onClose={props.onClose}
      player={props.player}
    />
  );
}
