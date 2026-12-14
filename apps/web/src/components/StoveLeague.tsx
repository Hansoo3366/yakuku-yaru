'use client';

/* eslint-disable @next/next/no-img-element */

import './stove-league.css';

import { ChevronRight, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type CSSProperties } from 'react';
import type {
  FaCompensation,
  ForeignPlayer,
  ForeignPlayerStatus,
  FreeAgent,
  FreeAgentTeam,
  PostseasonBracket,
  Team,
  TeamStandingsResponse,
} from '@/lib/baseball-api';
import { formatKoreanMonthDay } from '@/lib/date-format';
import { formatFreeAgentBreakdown, formatFreeAgentDeal } from '@/lib/fa-amount';
import { formatKboChampionshipLabel } from '@/lib/kbo-championship-history';
import { getPlayerProfileImageSrc } from '@/lib/player-image';
import { getTeamLogoSrc } from '@/lib/team-logo';
import { FreeAgentRecordDialog } from './FreeAgentRecordDialog';
import { isIntegratedChampion } from './PostseasonBracket';

/* ---------- 우승 배너 ---------- */

/**
 * 시즌별 우승 KV 배경. 글자는 이미지에 넣지 않고 빈 자리(PC 왼쪽, 모바일 아래)에 얹는다.
 * PC 3:1, 모바일 1:1 WebP 를 public/kv/ 에 두고, base 는 이미지 빈 자리의 평균 색이다.
 */
const CHAMPION_KV: Record<
  number,
  { desktop: string; mobile: string; base: string } | undefined
> = {
  2026: {
    desktop: '/kv/champion-2026-pc.webp',
    mobile: '/kv/champion-2026-mo.webp',
    base: '#001141',
  },
};

/** 한국시리즈 우승팀을 크게 보여 준다. KV 가 없으면 우승팀 컬러 면에 로고를 둔다. */
export function ChampionBanner({
  bracket,
  teams,
  titleAs: Title = 'h2',
}: {
  bracket: PostseasonBracket;
  teams: Team[];
  /** 페이지에 다른 h1 이 없으면 h1 으로 쓴다 */
  titleAs?: 'h1' | 'h2';
}) {
  const champion = bracket.champion;

  if (!champion) {
    return null;
  }

  const team = teams.find((item) => item.id === champion.teamId);
  const finals = bracket.rounds.find((round) => round.seriesId === '7');
  const championIsHigher = finals?.higher?.teamId === champion.teamId;
  const opponent = championIsHigher ? finals?.lower : finals?.higher;
  const championWins = championIsHigher
    ? finals?.higherWins
    : finals?.lowerWins;
  const opponentWins = championIsHigher
    ? finals?.lowerWins
    : finals?.higherWins;
  const kv = CHAMPION_KV[bracket.seasonYear];
  // 우승 기록이 이번 시즌까지 반영됐을 때만 '통산 N번째'를 붙인다.
  const titles =
    team?.championshipHistory?.lastTitleYear === bracket.seasonYear
      ? team.championshipHistory.currentTitles
      : null;
  const colorStyle = kv
    ? ({ '--champion-color': kv.base } as CSSProperties)
    : team?.primaryColor
      ? ({ '--champion-color': team.primaryColor } as CSSProperties)
      : undefined;

  return (
    <section
      aria-labelledby="champion-banner-title"
      className={kv ? 'champion-banner champion-banner--kv' : 'champion-banner'}
      style={colorStyle}
    >
      {kv ? (
        <picture className="champion-banner__kv">
          <source media="(max-width: 720px)" srcSet={kv.mobile} />
          <img alt="" fetchPriority="high" src={kv.desktop} />
        </picture>
      ) : null}
      <div className="champion-banner__copy">
        <p className="champion-banner__eyebrow">
          {bracket.seasonYear} KBO 한국시리즈 우승
        </p>
        <Title id="champion-banner-title">
          {champion.name} <span>우승을 축하합니다</span>
        </Title>
        <dl className="champion-banner__facts">
          {titles ? (
            <div>
              <dt>통산</dt>
              <dd>{titles}번째 우승</dd>
            </div>
          ) : null}
          {finals && opponent ? (
            <div>
              <dt>한국시리즈</dt>
              <dd>
                {championWins}승 {opponentWins}패{' '}
                <small>vs {opponent.shortName}</small>
              </dd>
            </div>
          ) : null}
          {champion.seed ? (
            <div>
              <dt>정규시즌</dt>
              <dd>
                {champion.seed}위
                {isIntegratedChampion(bracket) ? ' · 통합우승' : ''}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
      {kv ? null : (
        <div aria-hidden="true" className="champion-banner__mark">
          {titles ? (
            <span className="champion-banner__titles">V{titles}</span>
          ) : null}
          <img alt="" src={getTeamLogoSrc(champion)} />
        </div>
      )}
    </section>
  );
}

/* ---------- FA ---------- */

function PlayerPhoto({
  profileImageUrl,
  team,
}: {
  profileImageUrl: string | null;
  team: FreeAgentTeam;
}) {
  const [failed, setFailed] = useState(false);

  if (!profileImageUrl || failed) {
    return (
      <span aria-hidden="true" className="fa-photo fa-photo--logo">
        <img alt="" src={getTeamLogoSrc(team)} />
      </span>
    );
  }

  return (
    <img
      alt=""
      className="fa-photo"
      loading="lazy"
      onError={() => setFailed(true)}
      src={getPlayerProfileImageSrc(profileImageUrl)}
    />
  );
}

function formatShortDate(dateKey: string) {
  return formatKoreanMonthDay(`${dateKey}T12:00:00+09:00`)
    .replace('월 ', '.')
    .replace('일', '');
}

/** 비어 있지 않은 것만 " · " 로 잇는다. 모두 비면 null */
function joinMeta(...parts: (string | null | undefined)[]) {
  const text = parts.filter(Boolean).join(' · ');
  return text || null;
}

/** 미계약 / 잔류 / 이적 → 팀. 글자 배지 대신 점으로 상태를 보인다. */
function FreeAgentStatus({ freeAgent }: { freeAgent: FreeAgent }) {
  const deal = formatFreeAgentDeal(freeAgent);

  if (!freeAgent.newTeam) {
    return (
      <span className="fa-status" data-state="open">
        <i aria-hidden="true" />
        미계약
      </span>
    );
  }

  const stayed = freeAgent.newTeam.id === freeAgent.previousTeam.id;

  return (
    <span className="fa-status" data-state={stayed ? 'stayed' : 'moved'}>
      <i aria-hidden="true" />
      {stayed ? '잔류' : `${freeAgent.newTeam.shortName} 이적`}
      {deal ? <b>{deal}</b> : null}
    </span>
  );
}

/**
 * 팀 카드의 FA 한 줄. 원소속 팀 카드에서는 잔류·이적 결과를, 계약 팀 카드에서는 영입으로 보인다.
 * 이적했다면 그 대가로 받은 보상선수를 아래에 붙인다.
 */
function FreeAgentRow({
  compensation,
  freeAgent,
  incoming = false,
  onOpen,
}: {
  compensation?: FaCompensation;
  freeAgent: FreeAgent;
  incoming?: boolean;
  onOpen: (freeAgent: FreeAgent) => void;
}) {
  const deal = formatFreeAgentDeal(freeAgent);
  const meta = joinMeta(
    formatFreeAgentBreakdown(freeAgent),
    freeAgent.signedOn ? formatShortDate(freeAgent.signedOn) : null,
  );

  return (
    <li>
      <button
        aria-label={`${freeAgent.playerName} 기록 보기`}
        className="fa-player"
        onClick={() => onOpen(freeAgent)}
        type="button"
      >
        <PlayerPhoto
          profileImageUrl={freeAgent.profileImageUrl}
          team={freeAgent.previousTeam}
        />
        <span className="fa-player__who">
          <strong>{freeAgent.playerName}</strong>
          <small>{freeAgent.position}</small>
        </span>
        {incoming ? (
          <span className="fa-status" data-state="incoming">
            <i aria-hidden="true" />
            {freeAgent.previousTeam.shortName}에서 영입
            {deal ? <b>{deal}</b> : null}
          </span>
        ) : (
          <FreeAgentStatus freeAgent={freeAgent} />
        )}
        {meta ? <small className="fa-player__meta">{meta}</small> : null}
      </button>
      {compensation ? (
        <p className="fa-player__compensation">
          <span>보상선수</span>
          <strong>{compensation.playerName}</strong>
          <small>
            {compensation.position} · {compensation.fromTeam.shortName}에서
          </small>
        </p>
      ) : null}
    </li>
  );
}

/** 짝이 되는 FA 를 못 찾은 보상선수. 받은 팀 카드에 따로 보인다. */
function CompensationRow({ compensation }: { compensation: FaCompensation }) {
  return (
    <li>
      <div className="fa-player">
        <PlayerPhoto
          profileImageUrl={compensation.profileImageUrl}
          team={compensation.fromTeam}
        />
        <span className="fa-player__who">
          <strong>{compensation.playerName}</strong>
          <small>{compensation.position}</small>
        </span>
        <span className="fa-status" data-state="incoming">
          <i aria-hidden="true" />
          {compensation.fromTeam.shortName}에서 보상선수
        </span>
        <small className="fa-player__meta">
          {formatShortDate(compensation.movedOn)}
        </small>
      </div>
    </li>
  );
}

const FOREIGN_STATUS_LABEL: Record<ForeignPlayerStatus, string> = {
  re_signed: '재계약',
  pending: '미정',
  released: '결별',
  new: '새 외국인',
};

const FOREIGN_STATUS_ORDER: ForeignPlayerStatus[] = [
  're_signed',
  'pending',
  'released',
  'new',
];

function ForeignPlayerRow({ player }: { player: ForeignPlayer }) {
  const meta = joinMeta(
    player.note,
    player.statusOn ? formatShortDate(player.statusOn) : null,
  );

  return (
    <li>
      <div className="fa-player">
        <PlayerPhoto
          profileImageUrl={player.profileImageUrl}
          team={player.team}
        />
        <span className="fa-player__who">
          <strong>{player.playerName}</strong>
          <small>
            {joinMeta(
              player.position,
              player.fromClub ? `前 ${player.fromClub}` : null,
            )}
          </small>
        </span>
        <span className="fa-status" data-state={`foreign-${player.status}`}>
          <i aria-hidden="true" />
          {FOREIGN_STATUS_LABEL[player.status]}
        </span>
        {meta ? <small className="fa-player__meta">{meta}</small> : null}
      </div>
    </li>
  );
}

/** 고른 값이면 빼고, 아니면 더한다 */
function toggle<T>(values: T[], value: T) {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

/** 포지션 필터 순서. KBO 이동현황의 포지션 표기를 그대로 쓴다. */
const POSITION_ORDER = ['투수', '포수', '내야수', '외야수'];

/** 계약한 선수를 최근 계약 순으로 먼저, 미계약 선수는 이름 순으로 뒤에 */
function compareFreeAgents(a: FreeAgent, b: FreeAgent) {
  return (
    Number(Boolean(b.newTeam)) - Number(Boolean(a.newTeam)) ||
    (b.signedOn ?? '').localeCompare(a.signedOn ?? '') ||
    a.playerName.localeCompare(b.playerName, 'ko')
  );
}

/** 이적한 FA 의 대가로 원소속 팀이 받은 보상선수 */
function findCompensation(
  freeAgent: FreeAgent,
  compensations: FaCompensation[],
) {
  const newTeam = freeAgent.newTeam;

  if (!newTeam || newTeam.id === freeAgent.previousTeam.id) {
    return undefined;
  }

  return compensations.find(
    (compensation) =>
      compensation.toTeam.id === freeAgent.previousTeam.id &&
      compensation.fromTeam.id === newTeam.id,
  );
}

type BoardTab = 'fa' | 'foreign';

/**
 * 스토브리그 FA·외국인 현황. 팀 카드 하나에 그 팀의 FA 결과·영입·보상선수를 모은다.
 * 팀 순서는 정규시즌 최종 순위를 따른다.
 */
export function FreeAgentBoard({
  faYear,
  items,
  compensations = [],
  foreignPlayers = [],
  standings,
  hideTitle = false,
  moreHref,
}: {
  faYear: number;
  items: FreeAgent[];
  compensations?: FaCompensation[];
  foreignPlayers?: ForeignPlayer[];
  standings: TeamStandingsResponse | null;
  /** 페이지 h1 이 이미 같은 제목이면 숨긴다 */
  hideTitle?: boolean;
  /** 홈에서 FA 전용 페이지로 잇는 링크 */
  moreHref?: string;
}) {
  const [tab, setTab] = useState<BoardTab>('fa');
  // 여러 개를 고를 수 있고, 아무것도 안 고르면 전체다
  const [teamFilter, setTeamFilter] = useState<number[]>([]);
  const [positionFilter, setPositionFilter] = useState<string[]>([]);
  // 선수를 누르면 KBO 기록 팝업을 연다
  const [opened, setOpened] = useState<FreeAgent | null>(null);
  const showsTabs = foreignPlayers.length > 0;
  const activeTab: BoardTab = showsTabs ? tab : 'fa';
  // 팀 순서는 정규시즌 순위
  const compareTeams = useMemo(() => {
    const rankByTeam = new Map(
      (standings?.items ?? []).map((item) => [item.teamId, item.rank]),
    );

    return (a: FreeAgentTeam, b: FreeAgentTeam) =>
      (rankByTeam.get(a.id) ?? 99) - (rankByTeam.get(b.id) ?? 99) ||
      a.id - b.id;
  }, [standings]);
  const positions = useMemo(
    () =>
      POSITION_ORDER.filter((position) =>
        items.some((item) => item.position === position),
      ),
    [items],
  );

  // 팀 카드: 원소속 FA(+보상선수), 다른 팀에서 영입한 FA, 짝을 못 찾은 보상선수
  const faCards = useMemo(() => {
    const matchesPosition = (position: string) =>
      !positionFilter.length || positionFilter.includes(position);
    const matched = new Set(
      items.map((item) => findCompensation(item, compensations)),
    );
    const teams = new Map<number, FreeAgentTeam>();

    for (const item of items) {
      teams.set(item.previousTeam.id, item.previousTeam);
      if (item.newTeam) teams.set(item.newTeam.id, item.newTeam);
    }

    for (const compensation of compensations) {
      teams.set(compensation.toTeam.id, compensation.toTeam);
    }

    return [...teams.values()]
      .filter((team) => !teamFilter.length || teamFilter.includes(team.id))
      .sort(compareTeams)
      .map((team) => ({
        team,
        own: items
          .filter(
            (item) =>
              item.previousTeam.id === team.id &&
              matchesPosition(item.position),
          )
          .sort(compareFreeAgents),
        incoming: items
          .filter(
            (item) =>
              item.newTeam?.id === team.id &&
              item.previousTeam.id !== team.id &&
              matchesPosition(item.position),
          )
          .sort(compareFreeAgents),
        extraCompensations: compensations.filter(
          (compensation) =>
            compensation.toTeam.id === team.id &&
            !matched.has(compensation) &&
            matchesPosition(compensation.position),
        ),
      }))
      .filter(
        (card) =>
          card.own.length ||
          card.incoming.length ||
          card.extraCompensations.length,
      );
  }, [items, compensations, teamFilter, positionFilter, compareTeams]);

  const foreignCards = useMemo(() => {
    const groups = new Map<number, ForeignPlayer[]>();

    for (const player of foreignPlayers) {
      groups.set(player.team.id, [
        ...(groups.get(player.team.id) ?? []),
        player,
      ]);
    }

    return [...groups.values()]
      .filter(
        (players) =>
          !teamFilter.length || teamFilter.includes(players[0].team.id),
      )
      .map((players) =>
        players.sort(
          (a, b) =>
            FOREIGN_STATUS_ORDER.indexOf(a.status) -
              FOREIGN_STATUS_ORDER.indexOf(b.status) ||
            a.playerName.localeCompare(b.playerName, 'ko'),
        ),
      )
      .sort((a, b) => compareTeams(a[0].team, b[0].team));
  }, [foreignPlayers, teamFilter, compareTeams]);

  // 필터 칩: 보고 있는 탭에 나오는 팀만, 정규시즌 순위대로
  const teamChips = useMemo(() => {
    const teams = new Map<number, FreeAgentTeam>();

    if (activeTab === 'fa') {
      for (const item of items) {
        teams.set(item.previousTeam.id, item.previousTeam);
        if (item.newTeam) teams.set(item.newTeam.id, item.newTeam);
      }
    } else {
      for (const player of foreignPlayers) {
        teams.set(player.team.id, player.team);
      }
    }

    return [...teams.values()].sort(compareTeams);
  }, [activeTab, items, foreignPlayers, compareTeams]);

  const allSigned = items.filter((item) => item.newTeam);
  const movedCount = allSigned.filter(
    (item) => item.newTeam?.id !== item.previousTeam.id,
  ).length;
  const foreignCount = (status: ForeignPlayerStatus) =>
    foreignPlayers.filter((player) => player.status === status).length;
  const counts: [string, number][] =
    activeTab === 'fa'
      ? [
          ['FA 자격', items.length],
          ['계약', allSigned.length],
          ['이적', movedCount],
          ['미계약', items.length - allSigned.length],
        ]
      : [
          ['재계약', foreignCount('re_signed')],
          ['미정', foreignCount('pending')],
          ['결별', foreignCount('released')],
          ['새 외국인', foreignCount('new')],
        ];
  const isEmpty = activeTab === 'fa' ? !faCards.length : !foreignCards.length;

  return (
    <section
      aria-label={hideTitle ? `${faYear} 스토브리그 FA` : undefined}
      aria-labelledby={hideTitle ? undefined : 'fa-board-title'}
      className="fa-board"
    >
      <header className="fa-board__head">
        <div>
          {hideTitle ? null : (
            <h2 id="fa-board-title">
              {moreHref ? (
                <Link href={moreHref}>
                  {faYear} 스토브리그
                  <ChevronRight aria-hidden="true" size={20} />
                </Link>
              ) : (
                `${faYear} 스토브리그`
              )}
            </h2>
          )}
          <p>
            {activeTab === 'fa'
              ? 'KBO 선수 이동현황 기준 · 계약 조건은 구단 발표 기준'
              : '지난 시즌 뛴 외국인 선수(아시아쿼터 포함) · 구단 발표 기준'}
          </p>
        </div>
        <dl className="fa-board__counts">
          {counts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}명</dd>
            </div>
          ))}
        </dl>
      </header>

      {showsTabs ? (
        <div aria-label="FA·외국인 보기" className="fa-tabs" role="tablist">
          {(
            [
              ['fa', 'FA', items.length],
              ['foreign', '외국인', foreignPlayers.length],
            ] as const
          ).map(([value, label, count]) => (
            <button
              aria-selected={activeTab === value}
              key={value}
              onClick={() => setTab(value)}
              role="tab"
              type="button"
            >
              {label}
              <small>{count}</small>
            </button>
          ))}
        </div>
      ) : null}

      <div className="fa-filters">
        <div aria-label="팀 필터" className="fa-filters__teams" role="group">
          <button
            aria-pressed={!teamFilter.length}
            onClick={() => setTeamFilter([])}
            type="button"
          >
            전체 팀
          </button>
          {teamChips.map((team) => (
            <button
              aria-pressed={teamFilter.includes(team.id)}
              key={team.id}
              onClick={() => setTeamFilter(toggle(teamFilter, team.id))}
              type="button"
            >
              <img alt="" src={getTeamLogoSrc(team)} />
              {team.shortName}
            </button>
          ))}
        </div>
        {activeTab === 'fa' ? (
          <div
            aria-label="포지션 필터"
            className="fa-filters__positions"
            role="group"
          >
            <button
              aria-pressed={!positionFilter.length}
              onClick={() => setPositionFilter([])}
              type="button"
            >
              전체 포지션
            </button>
            {positions.map((position) => (
              <button
                aria-pressed={positionFilter.includes(position)}
                key={position}
                onClick={() =>
                  setPositionFilter(toggle(positionFilter, position))
                }
                type="button"
              >
                {position}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isEmpty ? (
        <p className="fa-board__empty">
          {activeTab === 'fa'
            ? '조건에 맞는 FA 선수가 없어요.'
            : '조건에 맞는 외국인 선수가 없어요.'}
        </p>
      ) : null}

      {activeTab === 'fa' && faCards.length ? (
        <div className="fa-teams">
          {faCards.map(({ team, own, incoming, extraCompensations }) => {
            const signedCount = own.filter((item) => item.newTeam).length;
            const summary = joinMeta(
              own.length ? `FA ${own.length}명` : null,
              signedCount ? `계약 ${signedCount}` : null,
              incoming.length ? `영입 ${incoming.length}` : null,
            );

            return (
              <section className="fa-team" key={team.id}>
                <header className="fa-team__head">
                  <img alt="" src={getTeamLogoSrc(team)} />
                  <h4>{team.name}</h4>
                  {summary ? <span>{summary}</span> : null}
                </header>
                <ul className="fa-team__list">
                  {own.map((freeAgent) => (
                    <FreeAgentRow
                      compensation={findCompensation(freeAgent, compensations)}
                      freeAgent={freeAgent}
                      key={freeAgent.id}
                      onOpen={setOpened}
                    />
                  ))}
                  {incoming.map((freeAgent) => (
                    <FreeAgentRow
                      freeAgent={freeAgent}
                      incoming
                      key={`in-${freeAgent.id}`}
                      onOpen={setOpened}
                    />
                  ))}
                  {extraCompensations.map((compensation) => (
                    <CompensationRow
                      compensation={compensation}
                      key={`comp-${compensation.id}`}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : null}

      {activeTab === 'foreign' && foreignCards.length ? (
        <div className="fa-teams">
          {foreignCards.map((players) => {
            const team = players[0].team;
            const summary = joinMeta(
              ...FOREIGN_STATUS_ORDER.map((status) => {
                const count = players.filter(
                  (player) => player.status === status,
                ).length;

                return count
                  ? `${status === 'new' ? '새' : FOREIGN_STATUS_LABEL[status]} ${count}`
                  : null;
              }),
            );

            return (
              <section className="fa-team" key={team.id}>
                <header className="fa-team__head">
                  <img alt="" src={getTeamLogoSrc(team)} />
                  <h4>{team.name}</h4>
                  {summary ? <span>{summary}</span> : null}
                </header>
                <ul className="fa-team__list">
                  {players.map((player) => (
                    <ForeignPlayerRow key={player.id} player={player} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : null}

      {opened ? (
        <FreeAgentRecordDialog
          freeAgent={opened}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </section>
  );
}

/* ---------- 시즌 결과 ---------- */

/** "V10 · 최근 2026 우승". 좁은 화면에서는 뒤쪽을 숨기고 "V10" 만 남긴다. */
function ChampionshipLabel({
  history,
}: {
  history: TeamStandingsResponse['items'][number]['championshipHistory'];
}) {
  const [title, ...rest] = formatKboChampionshipLabel(history).split(' · ');

  return (
    <small>
      {title}
      {rest.length ? (
        <span className="season-recap__since"> · {rest.join(' · ')}</span>
      ) : null}
    </small>
  );
}

/** 포스트시즌 시리즈 결과와 정규시즌 최종 순위. 우승팀과 가을야구 진출선을 표시한다. */
export function SeasonRecap({
  bracket,
  standings,
}: {
  bracket: PostseasonBracket;
  standings: TeamStandingsResponse | null;
}) {
  const championId = bracket.champion?.teamId;
  const rounds = [...bracket.rounds]
    .filter((round) => round.higher && round.lower && round.winnerTeamId)
    .reverse();

  return (
    <section aria-labelledby="season-recap-title" className="season-recap">
      <header className="season-recap__head">
        <h2 id="season-recap-title">{bracket.seasonYear} 시즌 결과</h2>
        <Link href="/standings">
          순위 페이지
          <ChevronRight aria-hidden="true" size={16} />
        </Link>
      </header>
      <div className="season-recap__grid">
        <section className="season-recap__card">
          <h3>포스트시즌</h3>
          <ol className="season-recap__series">
            {rounds.map((round) => {
              const higherWon = round.winnerTeamId === round.higher?.teamId;
              const winner = higherWon ? round.higher : round.lower;
              const loser = higherWon ? round.lower : round.higher;
              const winnerWins = higherWon ? round.higherWins : round.lowerWins;
              const loserWins = higherWon ? round.lowerWins : round.higherWins;
              const isFinal = round.seriesId === '7';

              return (
                <li data-final={isFinal || undefined} key={round.seriesId}>
                  <span className="season-recap__round">
                    {isFinal ? (
                      <Trophy aria-hidden="true" size={14} strokeWidth={2.4} />
                    ) : null}
                    {round.name}
                  </span>
                  <span className="season-recap__matchup">
                    <span className="season-recap__team is-winner">
                      <img alt="" src={getTeamLogoSrc(winner)} />
                      {winner?.shortName}
                    </span>
                    <span className="season-recap__score">
                      <b>{winnerWins}</b>
                      <i aria-hidden="true">:</i>
                      {loserWins}
                      {round.draws ? <small> ({round.draws}무)</small> : null}
                    </span>
                    <span className="season-recap__team is-loser">
                      <img alt="" src={getTeamLogoSrc(loser)} />
                      {loser?.shortName}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
        {standings?.items.length ? (
          <section className="season-recap__card">
            <h3>정규시즌 최종 순위</h3>
            <table className="season-recap__table">
              <thead>
                <tr>
                  <th scope="col">순위</th>
                  <th scope="col">팀</th>
                  <th scope="col">승</th>
                  <th scope="col">패</th>
                  <th scope="col">무</th>
                  <th scope="col">승률</th>
                  <th scope="col">게임차</th>
                </tr>
              </thead>
              <tbody>
                {standings.items.map((item) => (
                  <tr
                    data-champion={item.teamId === championId || undefined}
                    data-cutline={item.rank === 5 || undefined}
                    key={item.teamId}
                  >
                    <td className="season-recap__rank">{item.rank}</td>
                    <th scope="row">
                      <span className="season-recap__team">
                        <img
                          alt=""
                          src={getTeamLogoSrc({
                            shortName: item.teamShortName,
                          })}
                        />
                        <span className="season-recap__name">
                          <span>
                            {item.teamShortName}
                            {item.teamId === championId ? (
                              <Trophy
                                aria-label="한국시리즈 우승"
                                className="season-recap__trophy"
                                size={14}
                                strokeWidth={2.4}
                              />
                            ) : null}
                          </span>
                          <ChampionshipLabel
                            history={item.championshipHistory}
                          />
                        </span>
                      </span>
                    </th>
                    <td>{item.wins}</td>
                    <td>{item.losses}</td>
                    <td>{item.draws}</td>
                    <td>{item.winRate.toFixed(3).replace(/^0/, '')}</td>
                    <td>{item.gamesBehind || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="season-recap__note">5위까지 가을야구 진출</p>
          </section>
        ) : null}
      </div>
    </section>
  );
}
