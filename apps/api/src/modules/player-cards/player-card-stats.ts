import type { RecordTable } from '../free-agents/parse-player-record.js';

export type PlayerCardRole = 'hitter' | 'pitcher';

export type PlayerCardStat = { key: string; label: string; value: string };

export const CAREER_VARIANT = 'career';

/** 카드 한 장의 기록. 시즌 카드(variant = "2017")와 통산 카드(variant = "career")가 있다. */
export type SeasonCardStats = {
  variant: string;
  /** 시즌 카드의 연도. 통산 카드는 null */
  season: number | null;
  /** 그 시즌 소속 팀 약칭. 통산 카드는 null */
  teamLabel: string | null;
  role: PlayerCardRole;
  games: number;
  /** 40~99 */
  overall: number | null;
  items: PlayerCardStat[];
};

const MIN_OVERALL = 40;
const MAX_OVERALL = 99;
/**
 * 기록이 적을수록 종합 점수를 이 값(1군 백업 선수쯤) 쪽으로 당긴다.
 * 리그 평균 쪽으로 당기면 몇 경기 부진한 선수도 평균 점수를 받아 버린다.
 */
const REPLACEMENT_OPS = 0.6;
const REPLACEMENT_ERA = 5.5;
const WEIGHT = {
  season: { plateAppearances: 150, innings: 50 },
  career: { plateAppearances: 400, innings: 150 },
} as const;

type Scope = keyof typeof WEIGHT;

export function roleFromPosition(
  position: string | null | undefined,
): PlayerCardRole {
  return position?.includes('투수') ? 'pitcher' : 'hitter';
}

function clampOverall(value: number) {
  return Math.round(Math.min(MAX_OVERALL, Math.max(MIN_OVERALL, value)));
}

/** "159 2/3" 같은 이닝 표기를 소수로 */
export function parseInnings(value: string | undefined) {
  if (!value) return 0;
  const match = value.trim().match(/^(\d+)?(?:\s*(\d)\/3)?$/);
  if (!match) return 0;
  return Number(match[1] ?? 0) + Number(match[2] ?? 0) / 3;
}

function numberOf(value: string | undefined) {
  const parsed = Number(value?.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 타자: OPS 0.600이면 60점, 0.800이면 80점, 1.000이면 95점. 타석이 적으면 0.600 쪽으로 당긴다. */
export function hitterOverall(
  ops: number,
  plateAppearances: number,
  scope: Scope = 'career',
) {
  if (plateAppearances <= 0) return null;
  const k = WEIGHT[scope].plateAppearances;
  const weight = plateAppearances / (plateAppearances + k);
  const adjusted = weight * ops + (1 - weight) * REPLACEMENT_OPS;
  const score =
    adjusted <= 0.8
      ? 80 + (adjusted - 0.8) * 100
      : 80 + (adjusted - 0.8) * 75;
  return clampOverall(score);
}

/** 투수: 평균자책점 4.50이면 70점, 3.50이면 80점, 2.50이면 90점. 이닝이 적으면 5.50 쪽으로 당긴다. */
export function pitcherOverall(
  era: number,
  innings: number,
  scope: Scope = 'career',
) {
  if (innings <= 0) return null;
  const k = WEIGHT[scope].innings;
  const weight = innings / (innings + k);
  const adjusted = weight * era + (1 - weight) * REPLACEMENT_ERA;
  return clampOverall(70 + (4.5 - adjusted) * 10);
}

/** 통산 줄은 "통산" 한 칸이 연도·팀명 두 열을 차지해 칸 수가 모자라다. 오른쪽 끝을 맞춰 읽는다. */
function columnReader(table: RecordTable, row: string[]) {
  const offset = Math.max(0, table.columns.length - row.length);
  const index = new Map(table.columns.map((column, i) => [column.key, i]));
  return (key: string) => {
    const i = index.get(key);
    return i === undefined || i - offset < 0 || (offset && i - offset < 1)
      ? undefined
      : row[i - offset];
  };
}

function formatRate(value: number) {
  return value.toFixed(3).replace(/^0(?=\.)/, '');
}

function statsOf(
  role: PlayerCardRole,
  read: (key: string) => string | undefined,
  scope: Scope,
) {
  const games = numberOf(read('G'));
  if (games <= 0) return null;

  if (role === 'pitcher') {
    const era = numberOf(read('ERA'));
    const innings = parseInnings(read('IP'));
    const walksAndHits = numberOf(read('H')) + numberOf(read('BB'));
    const whip = innings > 0 ? walksAndHits / innings : null;
    return {
      role,
      games,
      overall: pitcherOverall(era, innings, scope),
      items: [
        { key: 'ERA', label: '평균자책', value: era.toFixed(2) },
        { key: 'W', label: '승리', value: String(numberOf(read('W'))) },
        { key: 'SO', label: '탈삼진', value: String(numberOf(read('SO'))) },
        {
          key: 'WHIP',
          label: 'WHIP',
          value: whip === null ? '-' : whip.toFixed(2),
        },
      ],
    };
  }

  const ops = numberOf(read('OBP')) + numberOf(read('SLG'));
  return {
    role,
    games,
    overall: hitterOverall(ops, numberOf(read('PA')), scope),
    items: [
      { key: 'AVG', label: '타율', value: formatRate(numberOf(read('AVG'))) },
      { key: 'HR', label: '홈런', value: String(numberOf(read('HR'))) },
      { key: 'RBI', label: '타점', value: String(numberOf(read('RBI'))) },
      { key: 'OPS', label: 'OPS', value: formatRate(ops) },
    ],
  };
}

/**
 * KBO 통산 기록 표(연도별 줄 + 통산 합계)로 카드 목록을 만든다.
 * 최근 시즌부터, 맨 뒤에 통산 카드. 기록이 없으면 빈 목록.
 */
export function buildSeasonCards(
  role: PlayerCardRole,
  career: RecordTable | null,
): SeasonCardStats[] {
  if (!career) return [];
  const cards: SeasonCardStats[] = [];

  for (const row of career.rows) {
    const read = columnReader(career, row);
    const season = Number(read('연도'));
    if (!Number.isInteger(season) || season < 1982) continue;
    const stats = statsOf(role, read, 'season');
    if (!stats) continue;
    cards.push({
      variant: String(season),
      season,
      teamLabel: read('팀명') || null,
      ...stats,
    });
  }
  cards.sort((a, b) => (b.season ?? 0) - (a.season ?? 0));

  if (career.total) {
    const stats = statsOf(role, columnReader(career, career.total), 'career');
    if (stats) {
      cards.push({ variant: CAREER_VARIANT, season: null, teamLabel: null, ...stats });
    }
  }
  return cards;
}
