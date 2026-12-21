import { request } from './api';
import type { PlayerRecord, RecordTable } from './baseball-api';

/** 프로필에 보이는 대표 카드 수 */
export const FEATURED_CARD_LIMIT = 3;

/** KBO 선수 한 명. 은퇴·이적 선수는 마지막 소속 팀(teamLabel)으로 보인다. */
export type PlayerSummary = {
  kboPlayerId: string;
  name: string;
  teamId: number | null;
  teamLabel: string | null;
  teamPrimaryColor: string | null;
  position: string | null;
  backNumber: string | null;
  birthYear: number | null;
  profileImageUrl: string | null;
  isRetired: boolean;
};

export type PlayerCardStats = {
  role: 'hitter' | 'pitcher';
  /** KBO 정규시즌 통산 경기 수 */
  games: number;
  /** 40~99. 통산 기록으로 매긴 종합 점수 */
  overall: number | null;
  items: { key: string; label: string; value: string }[];
};

export type PlayerCard = PlayerSummary & {
  /** "2017" 같은 시즌 연도, 또는 통산 카드 "career" */
  variant: string;
  season: number | null;
  stats: PlayerCardStats | null;
  /** 대표 카드 순서(1~3). 대표가 아니면 null */
  featuredOrder: number | null;
  acquiredAt: string | null;
  /** 올해(한국 시간) 이 카드 주인이 직관한 경기 중 이 선수가 뛴 경기 수. 컬렉션 카드에만 있다 */
  attendedGames?: number | null;
  attendedYear?: number | null;
};

export function searchPlayers(keyword: string) {
  return request<{ items: PlayerSummary[] }>(
    `/players/search?q=${encodeURIComponent(keyword)}`,
  );
}

export type PlayerCardsResponse = {
  player: PlayerSummary;
  cards: PlayerCard[];
  /** KBO 선수 기록(프로필·최근 10경기·연도별 통산 표). KBO가 응답하지 않으면 null */
  record: PlayerRecord | null;
  recordSyncedAt: string | null;
};

/** 선수 한 명의 시즌 카드(최근 시즌부터)와 맨 뒤 통산 카드, KBO 기록 전부 */
export function fetchPlayerCards(
  player: Pick<PlayerSummary, 'kboPlayerId' | 'name'>,
) {
  return request<PlayerCardsResponse>(
    `/players/${encodeURIComponent(player.kboPlayerId)}/cards?name=${encodeURIComponent(player.name)}`,
  );
}

export function fetchMyPlayerCards(token: string) {
  return request<{ items: PlayerCard[] }>('/users/me/player-cards', { token });
}

export function addMyPlayerCard(card: PlayerCard, token: string) {
  return request<{ items: PlayerCard[] }>('/users/me/player-cards', {
    method: 'POST',
    body: {
      kboPlayerId: card.kboPlayerId,
      name: card.name,
      variant: card.variant,
    },
    token,
  });
}

export function removeMyPlayerCard(card: PlayerCard, token: string) {
  return request<{ items: PlayerCard[] }>(
    `/users/me/player-cards/${encodeURIComponent(card.kboPlayerId)}?variant=${encodeURIComponent(card.variant)}`,
    { method: 'DELETE', token },
  );
}

export function cardKey(card: Pick<PlayerCard, 'kboPlayerId' | 'variant'>) {
  return `${card.kboPlayerId}-${card.variant}`;
}

/** "17" 처럼 두 자리 시즌, 통산 카드는 "통산" */
export function seasonLabel(card: Pick<PlayerCard, 'season'>) {
  return card.season === null
    ? '통산'
    : String(card.season % 100).padStart(2, '0');
}

/** 목록에 쓰는 카드 이름: "17 이승엽", "통산 이승엽" */
export function cardTitle(card: Pick<PlayerCard, 'season' | 'name'>) {
  return `${seasonLabel(card)} ${card.name}`;
}

export function saveFeaturedCards(cards: PlayerCard[], token: string) {
  return request<{ items: PlayerCard[] }>('/users/me/player-cards/featured', {
    method: 'PUT',
    body: {
      cards: cards.map(({ kboPlayerId, variant }) => ({
        kboPlayerId,
        variant,
      })),
    },
    token,
  });
}

export function fetchFanPlayerCards(userId: number) {
  return request<{
    fan: { id: number; nickname: string };
    items: PlayerCard[];
  }>(`/users/${userId}/player-cards`);
}

export function describePlayer(player: PlayerSummary) {
  return [player.teamLabel, player.position, player.isRetired ? '은퇴' : null]
    .filter(Boolean)
    .join(' · ');
}

export type CardTier =
  | 'legend'
  | 'diamond'
  | 'platinum'
  | 'gold'
  | 'silver'
  | 'bronze'
  | 'plain';

/** 대표 카드 직관 승급 기준 */
export const PLATINUM_GAMES = 5;
export const DIAMOND_GAMES = 10;
export const LEGEND_GAMES = 20;

type TierInput = Pick<PlayerCard, 'stats'> &
  Partial<Pick<PlayerCard, 'featuredOrder' | 'attendedGames'>>;

export type PromotionTier = 'legend' | 'diamond' | 'platinum';

/** 대표 카드는 올해 직관 5회 플래티넘, 10회 다이아, 20회 레전드. 대표에서 내리면 원래 등급 */
export function promotionTierOf(card: TierInput): PromotionTier | null {
  if (card.featuredOrder === null || card.featuredOrder === undefined)
    return null;
  const games = card.attendedGames ?? 0;
  if (games >= LEGEND_GAMES) return 'legend';
  if (games >= DIAMOND_GAMES) return 'diamond';
  if (games >= PLATINUM_GAMES) return 'platinum';
  return null;
}

/** 직관 승급 진행 상황 한 줄과 진행률(0~1, 레전드 기준) */
export function attendanceProgressOf(
  card: TierInput & Partial<Pick<PlayerCard, 'attendedYear'>>,
) {
  const isFeatured =
    card.featuredOrder !== null && card.featuredOrder !== undefined;
  if (!isFeatured) {
    return {
      featured: false,
      ratio: 0,
      text: `대표 카드 설정 시 직관 ${PLATINUM_GAMES}회 플래티넘 · ${DIAMOND_GAMES}회 다이아 · ${LEGEND_GAMES}회 레전드 (매년 초기화)`,
    };
  }
  const games = card.attendedGames ?? 0;
  const year = card.attendedYear ?? new Date().getFullYear();
  const ratio = Math.min(games / LEGEND_GAMES, 1);
  if (games >= LEGEND_GAMES) {
    return { featured: true, ratio, text: `레전드 · ${year} 직관 ${games}회` };
  }
  if (games >= DIAMOND_GAMES) {
    return {
      featured: true,
      ratio,
      text: `다이아 · ${year} 직관 ${games}/${LEGEND_GAMES}회 (레전드까지 ${LEGEND_GAMES - games}회)`,
    };
  }
  if (games >= PLATINUM_GAMES) {
    return {
      featured: true,
      ratio,
      text: `플래티넘 · ${year} 직관 ${games}/${DIAMOND_GAMES}회 (다이아까지 ${DIAMOND_GAMES - games}회)`,
    };
  }
  return {
    featured: true,
    ratio,
    text: `${year} 직관 ${games}/${PLATINUM_GAMES}회 (플래티넘까지 ${PLATINUM_GAMES - games}회)`,
  };
}

/** 카드 등급. 직관 승급이 먼저, 아니면 종합 점수로 80점 이상 금, 70점대 은, 그 아래 동 */
export function cardTierOf(card: TierInput): CardTier {
  const promoted = promotionTierOf(card);
  if (promoted) return promoted;
  const overall = card.stats?.overall ?? null;
  if (overall === null) return 'plain';
  if (overall >= 80) return 'gold';
  if (overall >= 70) return 'silver';
  return 'bronze';
}

/** 카드 왼쪽 위에 들어가는 짧은 포지션. "외야수(우투우타)" → "외야수" */
export function shortPosition(position: string | null) {
  if (!position) return '';
  return position
    .replace(/\(.*\)/, '')
    .trim()
    .slice(0, 3);
}

export function sortByFeatured(cards: PlayerCard[]) {
  return cards
    .filter((card) => card.featuredOrder !== null)
    .sort((a, b) => (a.featuredOrder ?? 0) - (b.featuredOrder ?? 0));
}

/* ───────── /players 그리드 ───────── */

/** ready: 기록 있음 · empty: 1군 기록 없음 · pending: 아직 기록을 받지 않음 */
export type PlayerCatalogStatus = 'ready' | 'empty' | 'pending';

export type PlayerCatalogItem = {
  player: PlayerSummary;
  status: PlayerCatalogStatus;
  card: PlayerCard | null;
};

export type PlayerCatalogPage = {
  items: PlayerCatalogItem[];
  page: number;
  total: number;
  hasMore: boolean;
};

export type CatalogSort = 'score' | 'number' | 'name';
export type CatalogPosition = 'all' | 'pitcher' | 'hitter';

export function fetchPlayerCatalog(input: {
  keyword: string;
  teamId: number | null;
  page: number;
  sort: CatalogSort;
  position: CatalogPosition;
}) {
  const params = new URLSearchParams({
    page: String(input.page),
    sort: input.sort,
    position: input.position,
  });
  if (input.keyword) params.set('q', input.keyword);
  if (input.teamId) params.set('teamId', String(input.teamId));
  return request<PlayerCatalogPage>(`/players?${params.toString()}`);
}

/** 기록을 아직 받지 않은 선수도 카드 틀로 보여 주기 위한 빈 카드 */
export function frameCardOf(player: PlayerSummary): PlayerCard {
  return {
    ...player,
    variant: 'frame',
    season: null,
    stats: null,
    featuredOrder: null,
    acquiredAt: null,
  };
}

/* ───────── 상세 기록 ───────── */

export type DetailStat = { key: string; label: string; value: string };
export type DetailStatGroup = { teamLabel: string | null; items: DetailStat[] };

const DETAIL_KEYS: Record<PlayerRecord['role'], [string, string][]> = {
  hitter: [
    ['AVG', '타율'],
    ['OBP', '출루율'],
    ['SLG', '장타율'],
    ['OPS', 'OPS'],
    ['G', '경기'],
    ['PA', '타석'],
    ['AB', '타수'],
    ['H', '안타'],
    ['2B', '2루타'],
    ['3B', '3루타'],
    ['HR', '홈런'],
    ['RBI', '타점'],
    ['R', '득점'],
    ['SB', '도루'],
    ['BB', '볼넷'],
    ['SO', '삼진'],
  ],
  pitcher: [
    ['ERA', '평균자책'],
    ['WHIP', 'WHIP'],
    ['G', '경기'],
    ['IP', '이닝'],
    ['W', '승'],
    ['L', '패'],
    ['SV', '세이브'],
    ['HLD', '홀드'],
    ['WPCT', '승률'],
    ['SO', '탈삼진'],
    ['BB', '볼넷'],
    ['H', '피안타'],
    ['HR', '피홈런'],
    ['ER', '자책점'],
    ['CG', '완투'],
    ['SHO', '완봉'],
  ],
};

/** 0.302 → .302 처럼 앞의 0을 뺀다 */
const RATE_KEYS = new Set(['AVG', 'OBP', 'SLG', 'OPS', 'WPCT']);

function formatRate(value: string) {
  return /^0\.\d+$/.test(value) ? value.slice(1) : value;
}

/** "699 2/3" → 699.667 */
function inningsOf(value: string | undefined) {
  if (!value) return null;
  const match = value.trim().match(/^(\d+)?\s*(?:(\d)\/3)?$/);
  if (!match || (!match[1] && !match[2])) return null;
  return Number(match[1] ?? 0) + Number(match[2] ?? 0) / 3;
}

function numberOf(value: string | undefined) {
  const parsed = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(parsed)
    ? parsed
    : null;
}

function detailItems(role: PlayerRecord['role'], cells: Map<string, string>) {
  const values = new Map(cells);
  if (!values.has('OPS')) {
    const obp = numberOf(values.get('OBP'));
    const slg = numberOf(values.get('SLG'));
    if (obp !== null && slg !== null) values.set('OPS', (obp + slg).toFixed(3));
  }
  if (!values.has('WHIP')) {
    const innings = inningsOf(values.get('IP'));
    const hits = numberOf(values.get('H'));
    const walks = numberOf(values.get('BB'));
    if (innings && hits !== null && walks !== null) {
      values.set('WHIP', ((hits + walks) / innings).toFixed(2));
    }
  }
  return DETAIL_KEYS[role]
    .filter(([key]) => values.get(key) !== undefined && values.get(key) !== '')
    .map(([key, label]) => {
      const value = values.get(key) ?? '';
      return {
        key,
        label,
        value: RATE_KEYS.has(key) ? formatRate(value) : value,
      };
    });
}

function cellsOf(table: RecordTable, row: string[], offset = 0) {
  const cells = new Map<string, string>();
  table.columns.forEach((column, index) => {
    const value = row[index - offset];
    if (index - offset >= 1 && value !== undefined)
      cells.set(column.key, value);
  });
  return cells;
}

/**
 * 고른 카드(시즌 또는 통산)의 세부 기록. 한 시즌에 두 팀에서 뛰었으면 팀마다 따로 준다.
 */
export function detailStatsOf(
  record: PlayerRecord | null,
  season: number | null,
): DetailStatGroup[] {
  const table = record?.career;
  if (!record || !table) return [];
  const teamIndex = table.columns.findIndex((column) => column.key === '팀명');

  if (season === null) {
    if (!table.total) return [];
    // 통산 줄은 첫 칸이 연도·팀명을 함께 차지해 한 칸 짧다
    const offset = table.columns.length - table.total.length;
    return [
      {
        teamLabel: null,
        items: detailItems(record.role, cellsOf(table, table.total, offset)),
      },
    ];
  }

  return table.rows
    .filter((row) => row[0] === String(season))
    .map((row) => ({
      teamLabel: teamIndex >= 0 ? (row[teamIndex] ?? null) : null,
      items: detailItems(record.role, cellsOf(table, row)),
    }));
}

/** 프로필에서 보여 줄 항목. 은퇴 선수의 등번호·연봉은 지금 것이 아니라 뺀다. */
export function profileItemsOf(
  record: PlayerRecord | null,
  isRetired: boolean,
) {
  const labels = isRetired
    ? ['생년월일', '신장/체중', '입단 계약금', '경력', '지명순위', '입단년도']
    : [
        '생년월일',
        '신장/체중',
        '연봉',
        '입단 계약금',
        '경력',
        '지명순위',
        '입단년도',
      ];
  return (record?.profile ?? []).filter(
    (item) => labels.includes(item.label) && item.value.trim(),
  );
}
