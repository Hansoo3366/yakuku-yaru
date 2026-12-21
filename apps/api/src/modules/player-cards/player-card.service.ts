import type { RowDataPacket } from 'mysql2';
import { db, withTransaction } from '../../config/database.js';
import { fetchKboText } from '../../lib/kbo-http.js';
import { HttpError } from '../../utils/http-error.js';
import { fetchKboPlayersBySearchWord } from '../kbo-players/kbo-player.client.js';
import type { ParsedKboPlayer } from '../kbo-players/parse-player-search.js';
import { parseRetireProfileHtml } from '../kbo-players/parse-retire-profile.js';
import {
  fetchCareerTable,
  fetchKboPlayerRecord,
  type PlayerRecord,
} from '../free-agents/kbo-player-record.client.js';
import {
  findPlayerRecord,
  savePlayerRecord,
} from '../free-agents/player-record.repository.js';
import {
  buildSeasonCards,
  CAREER_VARIANT,
  roleFromPosition,
  type PlayerCardRole,
  type SeasonCardStats,
} from './player-card-stats.js';
import { kstYear, loadAttendedGames } from './player-card-attendance.js';

/** 대표 카드(프로필에 보이는 카드) 수 */
export const FEATURED_CARD_LIMIT = 3;
/** 한 사람이 모을 수 있는 카드 수. 너무 큰 목록을 막는 안전장치다. */
export const CARD_COLLECTION_LIMIT = 300;
/** 현역 선수 스탯은 하루, 은퇴 선수는 30일마다 KBO에서 다시 받는다 */
const ACTIVE_STATS_TTL_MS = 24 * 60 * 60 * 1000;
const RETIRED_STATS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const KBO_ORIGIN = 'https://www.koreabaseball.com';
const KBO_IMAGE_ORIGIN = 'https://6ptotvmi5753.edge.naverncp.com/KBO_IMAGE';
const KBO_CURRENT_IMAGE_BASE = `${KBO_IMAGE_ORIGIN}/person/kbo`;
/** KBO 사진 서버에는 2016년쯤부터 연도별 선수 사진이 남아 있다 */
const SEASON_PHOTO_FIRST_YEAR = 2010;
const PHOTO_PROBE_TIMEOUT_MS = 4000;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX = 300;
const LOCAL_SEARCH_LIMIT = 10;
const RESULT_LIMIT = 20;

export type PlayerSearchItem = {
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
  role: PlayerCardRole;
  games: number;
  overall: number | null;
  items: SeasonCardStats['items'];
};

/** 카드 한 장. 시즌 카드는 그 시즌의 팀·사진·기록을 싣는다. */
export type PlayerCard = PlayerSearchItem & {
  /** "2017" 같은 시즌 연도, 또는 통산 카드 "career" */
  variant: string;
  season: number | null;
  stats: PlayerCardStats | null;
  /** 대표 카드 순서(1~3). 대표가 아니면 null */
  featuredOrder: number | null;
  acquiredAt: string | null;
  /** 올해(한국 시간) 이 사용자가 직관한 경기 중 이 선수가 뛴 경기 수. 컬렉션 카드에만 있다 */
  attendedGames: number | null;
  attendedYear: number | null;
};

/** 선수 한 명의 카드 목록 캐시(시즌별 기록 + 사진) */
type CachedSeasonCard = SeasonCardStats & { photoUrl: string | null };

type TeamInfo = { id: number; primaryColor: string | null };

type TeamRow = RowDataPacket & {
  id: number;
  short_name: string;
  primary_color: string | null;
};

type LocalPlayerRow = RowDataPacket & {
  kbo_player_id: string;
  name: string;
  team_id: number;
  team_short_name: string;
  team_primary_color: string | null;
  position: string | null;
  back_number: string | null;
  birth_date: Date | string | null;
  profile_image_url: string | null;
  is_active: number;
};

type CardRow = RowDataPacket & {
  kbo_player_id: string;
  variant: string;
  season: number | null;
  player_name: string;
  team_id: number | null;
  team_label: string | null;
  team_primary_color: string | null;
  position: string | null;
  back_number: string | null;
  birth_date: Date | string | null;
  profile_image_url: string | null;
  is_retired: number;
  overall: number | null;
  games: number | null;
  stats_json: unknown;
  featured_order: number | null;
  created_at: Date | string;
};

type CollectionCountRow = RowDataPacket & {
  total: number;
  featured: number;
  has_card: number | null;
};

type SeasonCacheRow = RowDataPacket & {
  kbo_player_id: string;
  role: string;
  cards_json: unknown;
  fetched_at: Date | string;
};

const searchCache = new Map<
  string,
  { at: number; players: ParsedKboPlayer[] }
>();

function birthYearOf(value: Date | string | null) {
  if (!value) return null;
  const year =
    value instanceof Date
      ? value.getFullYear()
      : Number(String(value).slice(0, 4));
  return Number.isFinite(year) && year > 1900 ? year : null;
}

function birthDateOf(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function currentImageUrl(kboPlayerId: string) {
  return `${KBO_CURRENT_IMAGE_BASE}/${new Date().getFullYear()}/${kboPlayerId}.png`;
}

async function loadTeams() {
  const [rows] = await db.query<TeamRow[]>(
    'SELECT id, short_name, primary_color FROM teams',
  );
  return new Map<string, TeamInfo>(
    rows.map((row) => [
      row.short_name,
      { id: Number(row.id), primaryColor: row.primary_color },
    ]),
  );
}

function fromLocalRow(row: LocalPlayerRow): PlayerSearchItem {
  return {
    kboPlayerId: row.kbo_player_id,
    name: row.name,
    teamId: Number(row.team_id),
    teamLabel: row.team_short_name,
    teamPrimaryColor: row.team_primary_color,
    position: row.position,
    backNumber: row.back_number,
    birthYear: birthYearOf(row.birth_date),
    profileImageUrl:
      row.profile_image_url ?? currentImageUrl(row.kbo_player_id),
    isRetired: !row.is_active,
  };
}

function fromKboPlayer(
  player: ParsedKboPlayer,
  teams: Map<string, TeamInfo>,
): PlayerSearchItem {
  const team = teams.get(player.teamShortName) ?? null;
  return {
    kboPlayerId: player.kboPlayerId,
    name: player.name,
    teamId: team?.id ?? null,
    teamLabel: player.teamShortName || null,
    teamPrimaryColor: team?.primaryColor ?? null,
    position: player.position,
    backNumber: player.backNumber,
    birthYear: birthYearOf(birthDateOf(player.birthDate)),
    // 은퇴 선수 사진은 기록 페이지를 한 번 더 열어야 알 수 있어, 고를 때 가져온다.
    profileImageUrl: player.isRetired
      ? null
      : currentImageUrl(player.kboPlayerId),
    isRetired: player.isRetired,
  };
}

async function searchLocalPlayers(keyword: string, limit = LOCAL_SEARCH_LIMIT) {
  const [rows] = await db.query<LocalPlayerRow[]>(
    `SELECT p.kbo_player_id, p.name, p.team_id, t.short_name AS team_short_name,
            t.primary_color AS team_primary_color, p.position, p.back_number,
            p.birth_date, p.profile_image_url, p.is_active
     FROM players p
     JOIN teams t ON t.id = p.team_id
     WHERE p.kbo_player_id IS NOT NULL AND p.name LIKE ?
     ORDER BY p.is_active DESC, (p.name = ?) DESC, p.name ASC
     LIMIT ?`,
    [`${keyword.replace(/[%_\\]/g, '\\$&')}%`, keyword, limit],
  );
  return rows;
}

/** KBO 선수 검색(현역·은퇴 모두). 같은 검색어는 10분 동안 다시 묻지 않는다. */
async function searchKboPlayers(keyword: string) {
  const cached = searchCache.get(keyword);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
    return cached.players;
  }

  const players = await fetchKboPlayersBySearchWord(keyword);
  if (searchCache.size >= SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest !== undefined) searchCache.delete(oldest);
  }
  searchCache.set(keyword, { at: Date.now(), players });
  return players;
}

export function normalizePlayerKeyword(value: unknown) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 20);
}

/** 우리 DB(현역 명단)를 먼저 보고, KBO 검색으로 은퇴·이적 선수를 더한다. */
export async function searchPlayers(
  keyword: string,
  limits: { local: number; total: number } = {
    local: LOCAL_SEARCH_LIMIT,
    total: RESULT_LIMIT,
  },
) {
  if (keyword.length < 1) return [];

  const [localRows, teams] = await Promise.all([
    searchLocalPlayers(keyword, limits.local),
    loadTeams(),
  ]);
  const items = localRows.map(fromLocalRow);
  const seen = new Set(items.map((item) => item.kboPlayerId));

  if (keyword.length >= 2) {
    try {
      const kboPlayers = await searchKboPlayers(keyword);
      for (const player of kboPlayers) {
        const existing = items.find(
          (item) => item.kboPlayerId === player.kboPlayerId,
        );
        if (existing) {
          existing.isRetired = player.isRetired;
          continue;
        }
        if (!seen.has(player.kboPlayerId)) {
          seen.add(player.kboPlayerId);
          items.push(fromKboPlayer(player, teams));
        }
      }
    } catch (error) {
      // KBO 사이트가 느리거나 막혀도 우리 DB 결과는 보여 준다.
      console.warn('[player-search] KBO 검색 실패', error);
    }
  }

  return items.slice(0, limits.total);
}

async function fetchRetiredProfile(player: ParsedKboPlayer) {
  if (!player.profileUrl || !player.profileUrl.startsWith('/Record/Retire/')) {
    return { profileImageUrl: null, backNumber: null };
  }
  try {
    const response = await fetchKboText(
      `${KBO_ORIGIN}${player.profileUrl}`,
      undefined,
      'KBO 은퇴 선수 기록',
    );
    return parseRetireProfileHtml(response.text);
  } catch (error) {
    console.warn('[player-cards] 은퇴 선수 사진 조회 실패', error);
    return { profileImageUrl: null, backNumber: null };
  }
}

function parseCardInput(value: unknown) {
  const kboPlayerId =
    value && typeof value === 'object'
      ? (value as { kboPlayerId?: unknown }).kboPlayerId
      : null;
  const name =
    value && typeof value === 'object'
      ? (value as { name?: unknown }).name
      : null;
  if (
    typeof kboPlayerId !== 'string' ||
    !/^\d{1,10}$/.test(kboPlayerId) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 50
  ) {
    throw new HttpError(400, 'INVALID_INPUT', '선수 정보가 올바르지 않습니다.');
  }
  return { kboPlayerId, name: name.trim() };
}

export function parseKboPlayerId(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) {
    throw new HttpError(400, 'INVALID_INPUT', '선수 정보가 올바르지 않습니다.');
  }
  return value;
}

type ResolvedPlayer = PlayerSearchItem & { birthDate: string | null };

/** 고른 선수를 KBO·우리 DB에서 다시 확인한다. 보낸 값을 그대로 믿지 않는다. */
async function resolvePlayer(
  input: { kboPlayerId: string; name: string },
  teams: Map<string, TeamInfo>,
): Promise<ResolvedPlayer> {
  const [localRows] = await db.query<LocalPlayerRow[]>(
    `SELECT p.kbo_player_id, p.name, p.team_id, t.short_name AS team_short_name,
            t.primary_color AS team_primary_color, p.position, p.back_number,
            p.birth_date, p.profile_image_url, p.is_active
     FROM players p
     JOIN teams t ON t.id = p.team_id
     WHERE p.kbo_player_id = ?
     LIMIT 1`,
    [input.kboPlayerId],
  );
  const local = localRows[0];

  if (local?.is_active) {
    const birth = local.birth_date;
    return {
      ...fromLocalRow(local),
      birthDate:
        birth instanceof Date
          ? birth.toISOString().slice(0, 10)
          : birthDateOf(birth),
    };
  }

  let kboPlayer: ParsedKboPlayer | undefined;
  try {
    kboPlayer = (await searchKboPlayers(input.name)).find(
      (player) => player.kboPlayerId === input.kboPlayerId,
    );
  } catch (error) {
    console.warn('[player-cards] KBO 확인 실패', error);
  }

  if (kboPlayer) {
    const item = fromKboPlayer(kboPlayer, teams);
    if (kboPlayer.isRetired) {
      const profile = await fetchRetiredProfile(kboPlayer);
      item.profileImageUrl = profile.profileImageUrl;
      // 은퇴 기록 페이지 번호는 코치·감독 때 번호일 수 있어, 선수 검색 번호를 먼저 쓴다
      item.backNumber = item.backNumber ?? profile.backNumber;
    }
    return { ...item, birthDate: birthDateOf(kboPlayer.birthDate) };
  }

  if (local) {
    return { ...fromLocalRow(local), birthDate: null };
  }

  throw new HttpError(
    404,
    'PLAYER_NOT_FOUND',
    `${input.name} 선수를 KBO에서 찾을 수 없습니다. 다시 검색해 주세요.`,
  );
}

function parseJson<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

async function photoExists(url: string) {
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(PHOTO_PROBE_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * 시즌마다 그해 KBO 사진을 붙인다. 그해 사진이 없으면(2015년 이전 등)
 * 가장 가까운 시즌 사진을, 그것도 없으면 지금 사진을 쓴다.
 */
async function attachSeasonPhotos(
  player: PlayerSearchItem,
  cards: SeasonCardStats[],
): Promise<CachedSeasonCard[]> {
  const years = cards
    .map((card) => card.season)
    .filter((year): year is number => year !== null && year >= SEASON_PHOTO_FIRST_YEAR);
  const found = new Map<number, string>();
  await Promise.all(
    years.map(async (year) => {
      const url = `${KBO_IMAGE_ORIGIN}/person/middle/${year}/${encodeURIComponent(player.kboPlayerId)}.jpg`;
      if (await photoExists(url)) found.set(year, url);
    }),
  );
  const available = [...found.keys()].sort((a, b) => b - a);

  function nearest(year: number | null) {
    if (!available.length) return player.profileImageUrl;
    if (year === null) return found.get(available[0]) ?? null;
    if (found.has(year)) return found.get(year) ?? null;
    const closest = available.reduce((best, candidate) =>
      Math.abs(candidate - year) < Math.abs(best - year) ? candidate : best,
    );
    return found.get(closest) ?? null;
  }

  return cards.map((card) => ({ ...card, photoUrl: nearest(card.season) }));
}

type SavedRecord = { record: PlayerRecord; syncedAt: Date };

const recordInFlight = new Map<string, Promise<PlayerRecord>>();

function isFresh(at: Date | string, player: PlayerSearchItem) {
  const ttl = player.isRetired ? RETIRED_STATS_TTL_MS : ACTIVE_STATS_TTL_MS;
  return Date.now() - new Date(at).getTime() < ttl;
}

/**
 * KBO 선수 기록 전부(프로필·올시즌·최근 10경기·연도별 통산).
 * FA 기록과 같은 kbo_player_records 표를 함께 쓴다. 오래됐으면 다시 받고,
 * KBO가 안 되면 예전 값을 쓴다. 같은 선수를 동시에 두 번 받지 않는다.
 */
async function loadPlayerRecord(
  player: PlayerSearchItem,
  force = false,
): Promise<SavedRecord | null> {
  const saved = await findPlayerRecord(player.kboPlayerId);
  if (!force && saved && isFresh(saved.syncedAt, player)) return saved;

  const role = saved?.record.role ?? roleFromPosition(player.position);
  let task = recordInFlight.get(player.kboPlayerId);
  if (!task) {
    task = fetchKboPlayerRecord(player.kboPlayerId, role)
      .then(async (record) => {
        await savePlayerRecord(player.kboPlayerId, record);
        return record;
      })
      .finally(() => recordInFlight.delete(player.kboPlayerId));
    recordInFlight.set(player.kboPlayerId, task);
  }

  try {
    return { record: await task, syncedAt: new Date() };
  } catch (error) {
    console.warn('[player-cards] KBO 선수 기록 조회 실패', error);
    if (saved) return saved;
    // 기본 기록 페이지가 막혀도 통산 표만으로 카드는 만든다
    try {
      const career = await fetchCareerTable(role, player.kboPlayerId);
      return {
        record: { role, profile: [], season: null, recent: null, rankings: null, career },
        syncedAt: new Date(),
      };
    } catch {
      return null;
    }
  }
}

async function readSeasonCache(kboPlayerId: string) {
  const [rows] = await db.query<SeasonCacheRow[]>(
    `SELECT kbo_player_id, role, cards_json, fetched_at
     FROM kbo_player_card_seasons WHERE kbo_player_id = ?`,
    [kboPlayerId],
  );
  const row = rows[0];
  return row
    ? {
        cards: parseJson<CachedSeasonCard[]>(row.cards_json) ?? [],
        fetchedAt: row.fetched_at,
      }
    : null;
}

/**
 * 선수의 시즌·통산 카드 목록과 KBO 기록 전부.
 * 카드는 기록의 연도별 통산 표로 만들고, 시즌 사진을 붙여 따로 캐시한다.
 */
async function loadSeasonCards(
  player: PlayerSearchItem,
  force = false,
): Promise<{
  cards: CachedSeasonCard[];
  record: SavedRecord | null;
}> {
  const cached = await readSeasonCache(player.kboPlayerId);
  const saved = await loadPlayerRecord(player, force);
  const cacheIsCurrent =
    !force &&
    cached &&
    isFresh(cached.fetchedAt, player) &&
    (!saved || new Date(cached.fetchedAt) >= new Date(saved.syncedAt));
  if (cacheIsCurrent || !saved) {
    return { cards: cached?.cards ?? [], record: saved };
  }

  const role = saved.record.role;
  const cards = await attachSeasonPhotos(
    player,
    buildSeasonCards(role, saved.record.career),
  );
  await db.execute(
    `INSERT INTO kbo_player_card_seasons (kbo_player_id, role, cards_json, fetched_at)
     VALUES (?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE role = VALUES(role), cards_json = VALUES(cards_json),
       fetched_at = VALUES(fetched_at)`,
    [player.kboPlayerId, role, JSON.stringify(cards)],
  );
  return { cards, record: saved };
}

function toSummary(player: ResolvedPlayer): PlayerSearchItem {
  return {
    kboPlayerId: player.kboPlayerId,
    name: player.name,
    teamId: player.teamId,
    teamLabel: player.teamLabel,
    teamPrimaryColor: player.teamPrimaryColor,
    position: player.position,
    backNumber: player.backNumber,
    birthYear: player.birthYear,
    profileImageUrl: player.profileImageUrl,
    isRetired: player.isRetired,
  };
}

/** 시즌 카드는 그 시즌 팀(로고·색)으로 보인다. 통산 카드는 마지막 팀 */
function toPlayerCard(
  player: PlayerSearchItem,
  card: CachedSeasonCard,
  teams: Map<string, TeamInfo>,
): PlayerCard {
  const teamLabel = card.teamLabel ?? player.teamLabel;
  const team = teamLabel ? teams.get(teamLabel) : undefined;
  return {
    ...player,
    teamLabel,
    teamId: team?.id ?? (card.teamLabel ? null : player.teamId),
    teamPrimaryColor:
      team?.primaryColor ?? (card.teamLabel ? null : player.teamPrimaryColor),
    profileImageUrl: card.photoUrl ?? player.profileImageUrl,
    variant: card.variant,
    season: card.season,
    stats: {
      role: card.role,
      games: card.games,
      overall: card.overall,
      items: card.items,
    },
    featuredOrder: null,
    acquiredAt: null,
    attendedGames: null,
    attendedYear: null,
  };
}

/** 검색 결과에서 고른 선수의 카드 전부(최근 시즌부터, 맨 뒤 통산) */
export async function getPlayerCardOptions(input: unknown) {
  const parsed = parseCardInput(input);
  const teams = await loadTeams();
  const resolved = await resolvePlayer(parsed, teams);
  const player = toSummary(resolved);
  const { cards, record } = await loadSeasonCards(player);
  return {
    player,
    birthDate: resolved.birthDate,
    cards: cards.map((card) => toPlayerCard(player, card, teams)),
    record: record?.record ?? null,
    recordSyncedAt: record ? toIso(record.syncedAt) : null,
  };
}

function toIso(value: Date | string) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function fromCardRow(row: CardRow): PlayerCard {
  const items = parseJson<PlayerCardStats['items']>(row.stats_json);
  return {
    kboPlayerId: row.kbo_player_id,
    variant: row.variant,
    season: row.season === null ? null : Number(row.season),
    name: row.player_name,
    teamId: row.team_id === null ? null : Number(row.team_id),
    teamLabel: row.team_label,
    teamPrimaryColor: row.team_primary_color,
    position: row.position,
    backNumber: row.back_number,
    birthYear: birthYearOf(row.birth_date),
    profileImageUrl: row.profile_image_url,
    isRetired: Boolean(row.is_retired),
    stats: items
      ? {
          role: roleFromPosition(row.position),
          games: Number(row.games ?? 0),
          overall: row.overall === null ? null : Number(row.overall),
          items,
        }
      : null,
    featuredOrder:
      row.featured_order === null ? null : Number(row.featured_order),
    acquiredAt: toIso(row.created_at),
    attendedGames: null,
    attendedYear: null,
  };
}

const CARD_SELECT = `SELECT c.kbo_player_id, c.variant, c.season, c.player_name,
       c.team_id, c.team_label, t.primary_color AS team_primary_color,
       c.position, c.back_number, c.birth_date, c.profile_image_url,
       c.is_retired, c.overall, c.games, c.stats_json, c.featured_order,
       c.created_at
     FROM user_player_cards c
     LEFT JOIN teams t ON t.id = c.team_id`;

/** 카드마다 올해 직관 출전 수를 붙인다(대표 카드 플래티넘·다이아 승급용) */
async function withAttendance(userId: number, cards: PlayerCard[]) {
  if (!cards.length) return cards;
  const year = kstYear();
  try {
    const counts = await loadAttendedGames(userId, cards, year);
    return cards.map((card) => ({
      ...card,
      attendedGames: counts.get(card.kboPlayerId) ?? 0,
      attendedYear: year,
    }));
  } catch (error) {
    // 집계가 실패해도 카드는 보여 준다(승급 표시만 빠진다)
    console.warn('[player-cards] 직관 집계 실패', error);
    return cards;
  }
}

/** 모은 카드 전부. 대표 카드가 먼저, 그다음 최근에 담은 순서 */
export async function listPlayerCards(userId: number): Promise<PlayerCard[]> {
  const [rows] = await db.query<CardRow[]>(
    `${CARD_SELECT}
     WHERE c.user_id = ?
     ORDER BY c.featured_order IS NULL, c.featured_order, c.created_at DESC,
       c.season DESC`,
    [userId],
  );
  return withAttendance(userId, rows.map(fromCardRow));
}

/** 프로필에 보이는 대표 카드와 전체 장수 */
export async function getPlayerCardSummary(userId: number) {
  const [[featuredRows], [countRows]] = await Promise.all([
    db.query<CardRow[]>(
      `${CARD_SELECT}
       WHERE c.user_id = ? AND c.featured_order IS NOT NULL
       ORDER BY c.featured_order`,
      [userId],
    ),
    db.query<(RowDataPacket & { total: number })[]>(
      'SELECT COUNT(*) AS total FROM user_player_cards WHERE user_id = ?',
      [userId],
    ),
  ]);
  return {
    featuredCards: await withAttendance(userId, featuredRows.map(fromCardRow)),
    cardCount: Number(countRows[0]?.total ?? 0),
  };
}

type UserCardRow = CardRow & { user_id: number };

/** 팬 목록용: 여러 사용자의 대표 카드와 보유 장수를 한 번에 묶어 읽는다 */
export async function getPlayerCardSummariesByUserIds(userIds: number[]) {
  const uniqueIds = [...new Set(userIds.filter((id) => id > 0))];
  const summaries = new Map<
    number,
    { featuredCards: PlayerCard[]; cardCount: number }
  >();
  if (!uniqueIds.length) return summaries;

  const [[featuredRows], [countRows]] = await Promise.all([
    db.query<UserCardRow[]>(
      `SELECT c.user_id, c.kbo_player_id, c.variant, c.season, c.player_name,
              c.team_id, c.team_label, t.primary_color AS team_primary_color,
              c.position, c.back_number, c.birth_date, c.profile_image_url,
              c.is_retired, c.overall, c.games, c.stats_json, c.featured_order,
              c.created_at
       FROM user_player_cards c
       LEFT JOIN teams t ON t.id = c.team_id
       WHERE c.user_id IN (?) AND c.featured_order IS NOT NULL
       ORDER BY c.user_id, c.featured_order`,
      [uniqueIds],
    ),
    db.query<(RowDataPacket & { user_id: number; total: number })[]>(
      `SELECT user_id, COUNT(*) AS total
       FROM user_player_cards
       WHERE user_id IN (?)
       GROUP BY user_id`,
      [uniqueIds],
    ),
  ]);

  const countsByUser = new Map<number, number>();
  for (const row of countRows) {
    countsByUser.set(Number(row.user_id), Number(row.total ?? 0));
  }

  const featuredByUser = new Map<number, PlayerCard[]>();
  for (const row of featuredRows) {
    const uid = Number(row.user_id);
    const list = featuredByUser.get(uid) ?? [];
    list.push(fromCardRow(row));
    featuredByUser.set(uid, list);
  }

  await Promise.all(
    uniqueIds.map(async (uid) => {
      const cards = featuredByUser.get(uid) ?? [];
      const featuredCards = cards.length
        ? await withAttendance(uid, cards)
        : [];
      summaries.set(uid, {
        featuredCards,
        cardCount: countsByUser.get(uid) ?? 0,
      });
    }),
  );

  return summaries;
}

export function parseVariant(value: unknown) {
  if (value === undefined || value === null || value === '') {
    return CAREER_VARIANT;
  }
  if (
    typeof value !== 'string' ||
    !(value === CAREER_VARIANT || /^(19|20)\d{2}$/.test(value))
  ) {
    throw new HttpError(400, 'INVALID_INPUT', '카드 종류가 올바르지 않습니다.');
  }
  return value;
}

/** 검색으로 카드 담기. 이미 있으면 그대로 둔다. 대표 카드는 사용자가 직접 고른다. */
export async function addPlayerCard(userId: number, input: unknown) {
  const variant = parseVariant(
    input && typeof input === 'object'
      ? (input as { variant?: unknown }).variant
      : undefined,
  );
  const { cards, birthDate } = await getPlayerCardOptions(input);
  const card = cards.find((item) => item.variant === variant);
  if (!card) {
    throw new HttpError(
      404,
      'CARD_NOT_FOUND',
      '해당 시즌 카드가 없습니다.',
    );
  }

  await withTransaction(async (connection) => {
    const [countRows] = await connection.query<CollectionCountRow[]>(
      `SELECT COUNT(*) AS total, COUNT(featured_order) AS featured,
              MAX(kbo_player_id = ? AND variant = ?) AS has_card
       FROM user_player_cards WHERE user_id = ? FOR UPDATE`,
      [card.kboPlayerId, card.variant, userId],
    );
    const counts = countRows[0];
    if (counts?.has_card) return;
    if (Number(counts?.total ?? 0) >= CARD_COLLECTION_LIMIT) {
      throw new HttpError(
        400,
        'CARD_LIMIT',
        `카드는 최대 ${CARD_COLLECTION_LIMIT}장까지 보유할 수 있습니다.`,
      );
    }
    await connection.execute(
      `INSERT INTO user_player_cards
         (user_id, kbo_player_id, variant, season, player_name, team_label,
          team_id, position, back_number, birth_date, profile_image_url,
          is_retired, overall, games, stats_json, featured_order, acquired_via)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'search')`,
      [
        userId,
        card.kboPlayerId,
        card.variant,
        card.season,
        card.name,
        card.teamLabel,
        card.teamId,
        card.position,
        card.backNumber,
        birthDate,
        card.profileImageUrl,
        card.isRetired,
        card.stats?.overall ?? null,
        card.stats?.games ?? 0,
        card.stats ? JSON.stringify(card.stats.items) : null,
      ],
    );
  });

  return listPlayerCards(userId);
}

export async function removePlayerCard(
  userId: number,
  kboPlayerId: string,
  variant: string,
) {
  await db.execute(
    'DELETE FROM user_player_cards WHERE user_id = ? AND kbo_player_id = ? AND variant = ?',
    [userId, kboPlayerId, variant],
  );
  return listPlayerCards(userId);
}

/** 대표 카드를 순서대로 다시 정한다(최대 3장). 목록에 없는 카드는 대표에서 내린다. */
export async function setFeaturedCards(userId: number, value: unknown) {
  if (!Array.isArray(value) || value.length > FEATURED_CARD_LIMIT) {
    throw new HttpError(
      400,
      'INVALID_INPUT',
      `대표 카드는 최대 ${FEATURED_CARD_LIMIT}장까지 설정할 수 있습니다.`,
    );
  }
  const keys: { kboPlayerId: string; variant: string }[] = [];
  for (const item of value) {
    const record =
      item && typeof item === 'object'
        ? (item as { kboPlayerId?: unknown; variant?: unknown })
        : {};
    const kboPlayerId = parseKboPlayerId(record.kboPlayerId);
    const variant = parseVariant(record.variant);
    if (
      !keys.some(
        (key) => key.kboPlayerId === kboPlayerId && key.variant === variant,
      )
    ) {
      keys.push({ kboPlayerId, variant });
    }
  }

  await withTransaction(async (connection) => {
    await connection.execute(
      'UPDATE user_player_cards SET featured_order = NULL WHERE user_id = ?',
      [userId],
    );
    for (const [index, key] of keys.entries()) {
      await connection.execute(
        `UPDATE user_player_cards SET featured_order = ?
         WHERE user_id = ? AND kbo_player_id = ? AND variant = ?`,
        [index + 1, userId, key.kboPlayerId, key.variant],
      );
    }
  });

  return listPlayerCards(userId);
}

/* ───────── 선수 카드 목록(/players 그리드) ───────── */

export const CATALOG_PAGE_SIZE = 24;
const CATALOG_SEARCH_LIMIT = 60;

/**
 * ready: 캐시된 기록으로 만든 최근 시즌 카드
 * empty: 기록을 받아 봤지만 1군 기록이 없음
 * pending: 아직 기록을 받지 않음(카드를 열면 받는다)
 */
export type PlayerCatalogStatus = 'ready' | 'empty' | 'pending';

export type PlayerCatalogItem = {
  player: PlayerSearchItem;
  status: PlayerCatalogStatus;
  card: PlayerCard | null;
};

type CatalogCacheRow = RowDataPacket & {
  kbo_player_id: string;
  cards_json: unknown;
};

/** 목록을 그릴 때는 KBO를 부르지 않는다. 이미 받은 카드 캐시만 붙인다. */
async function attachCatalogCards(
  players: PlayerSearchItem[],
  teams: Map<string, TeamInfo>,
): Promise<PlayerCatalogItem[]> {
  if (!players.length) return [];
  const [rows] = await db.query<CatalogCacheRow[]>(
    `SELECT kbo_player_id, cards_json FROM kbo_player_card_seasons
     WHERE kbo_player_id IN (?)`,
    [players.map((player) => player.kboPlayerId)],
  );
  const cache = new Map(
    rows.map((row) => [
      row.kbo_player_id,
      parseJson<CachedSeasonCard[]>(row.cards_json) ?? [],
    ]),
  );
  return players.map((player) => {
    const cards = cache.get(player.kboPlayerId);
    if (!cards) return { player, status: 'pending', card: null };
    // 맨 앞이 가장 최근 시즌. 시즌 카드가 없으면 통산 카드
    const latest = cards[0];
    if (!latest) return { player, status: 'empty', card: null };
    return { player, status: 'ready', card: toPlayerCard(player, latest, teams) };
  });
}

export type CatalogSort = 'score' | 'number' | 'name';
export type CatalogPosition = 'all' | 'pitcher' | 'hitter';

export function parseCatalogQuery(query: Record<string, unknown>) {
  const teamId = Number(query.teamId);
  const page = Number(query.page);
  const sort: CatalogSort =
    query.sort === 'number' || query.sort === 'name' ? query.sort : 'score';
  const position: CatalogPosition =
    query.position === 'pitcher' || query.position === 'hitter'
      ? query.position
      : 'all';
  return {
    keyword: normalizePlayerKeyword(query.q),
    teamId: Number.isInteger(teamId) && teamId > 0 ? teamId : null,
    page: Number.isInteger(page) && page > 0 ? Math.min(page, 200) : 1,
    sort,
    position,
  };
}

function isPitcher(position: string | null) {
  return Boolean(position?.startsWith('투수'));
}

function matchesPosition(position: string | null, filter: CatalogPosition) {
  if (filter === 'all') return true;
  return filter === 'pitcher' ? isPitcher(position) : Boolean(position) && !isPitcher(position);
}

const STATUS_ORDER: Record<PlayerCatalogStatus, number> = {
  ready: 0,
  pending: 1,
  empty: 2,
};

/** 검색 결과 정렬. 점수순은 기록 있는 선수를 점수 높은 순으로 앞에 둔다. */
function sortCatalogItems(items: PlayerCatalogItem[], sort: CatalogSort) {
  const backNumber = (item: PlayerCatalogItem) => {
    const value = Number(item.player.backNumber);
    return Number.isFinite(value) ? value : 999;
  };
  return [...items].sort((a, b) => {
    if (sort === 'name') return a.player.name.localeCompare(b.player.name, 'ko');
    if (sort === 'number') {
      return (
        (a.player.teamId ?? 99) - (b.player.teamId ?? 99) ||
        backNumber(a) - backNumber(b)
      );
    }
    return (
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      (b.card?.stats?.overall ?? 0) - (a.card?.stats?.overall ?? 0) ||
      a.player.name.localeCompare(b.player.name, 'ko')
    );
  });
}

const CATALOG_ORDER: Record<CatalogSort, string> = {
  // 기록 있는 선수(점수 높은 순) → 아직 안 받은 선수 → 1군 기록 없는 선수
  score: `CASE WHEN s.kbo_player_id IS NULL THEN 1
            WHEN JSON_LENGTH(s.cards_json) > 0 THEN 0 ELSE 2 END,
          CAST(JSON_UNQUOTE(JSON_EXTRACT(s.cards_json, '$[0].overall')) AS DECIMAL(5,1)) DESC,
          t.id, p.back_number IS NULL, CAST(p.back_number AS UNSIGNED), p.name`,
  number: 't.id, p.back_number IS NULL, CAST(p.back_number AS UNSIGNED), p.name',
  name: 'p.name, t.id',
};

/**
 * 현역 선수 카드 목록. 검색어가 없으면 팀·등번호 순으로 끊어 보내고,
 * 검색어가 있으면 KBO 검색(은퇴·이적 선수)까지 합쳐 한 번에 보낸다.
 */
export async function listPlayerCatalog(input: {
  keyword: string;
  teamId: number | null;
  page: number;
  sort?: CatalogSort;
  position?: CatalogPosition;
}) {
  const sort = input.sort ?? 'score';
  const position = input.position ?? 'all';
  const teams = await loadTeams();

  if (input.keyword) {
    const found = await searchPlayers(input.keyword, {
      local: CATALOG_SEARCH_LIMIT,
      total: CATALOG_SEARCH_LIMIT,
    });
    const players = found.filter(
      (player) =>
        (!input.teamId || player.teamId === input.teamId) &&
        matchesPosition(player.position, position),
    );
    const items = sortCatalogItems(await attachCatalogCards(players, teams), sort);
    warmPendingCards(items);
    return { items, page: 1, total: items.length, hasMore: false };
  }

  const where = ['p.kbo_player_id IS NOT NULL', 'p.is_active = 1'];
  const params: unknown[] = [];
  if (input.teamId) {
    where.push('p.team_id = ?');
    params.push(input.teamId);
  }
  if (position === 'pitcher') where.push("p.position LIKE '투수%'");
  if (position === 'hitter') {
    where.push("p.position IS NOT NULL AND p.position NOT LIKE '투수%'");
  }
  const offset = (input.page - 1) * CATALOG_PAGE_SIZE;
  const [[rows], [countRows]] = await Promise.all([
    db.query<LocalPlayerRow[]>(
      `SELECT p.kbo_player_id, p.name, p.team_id, t.short_name AS team_short_name,
              t.primary_color AS team_primary_color, p.position, p.back_number,
              p.birth_date, p.profile_image_url, p.is_active
       FROM players p
       JOIN teams t ON t.id = p.team_id
       LEFT JOIN kbo_player_card_seasons s ON s.kbo_player_id = p.kbo_player_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${CATALOG_ORDER[sort]}
       LIMIT ? OFFSET ?`,
      [...params, CATALOG_PAGE_SIZE, offset],
    ),
    db.query<(RowDataPacket & { total: number })[]>(
      `SELECT COUNT(*) AS total FROM players p WHERE ${where.join(' AND ')}`,
      params,
    ),
  ]);
  const total = Number(countRows[0]?.total ?? 0);
  const items = await attachCatalogCards(rows.map(fromLocalRow), teams);
  warmPendingCards(items);
  return {
    items,
    page: input.page,
    total,
    hasMore: offset + rows.length < total,
  };
}

/* ───────── 카드 기록 미리 받기 ───────── */

/** 동시에 KBO에서 받는 선수 수. 한 명에 KBO 요청 3번 + 사진 확인이 붙는다. */
const WARM_CONCURRENCY = 2;
const WARM_QUEUE_MAX = 300;
/** 받지 못한 선수는 이 시간 동안 다시 줄 세우지 않는다 */
const WARM_RETRY_AFTER_MS = 10 * 60 * 1000;

const warmQueue: PlayerSearchItem[] = [];
const warmQueued = new Set<string>();
const warmFailedAt = new Map<string, number>();
let warmRunning = 0;

async function warmOne(player: PlayerSearchItem, force = false) {
  const { record } = await loadSeasonCards(player, force);
  if (!record) throw new Error('KBO 기록을 받지 못했습니다.');
}

function pumpWarmQueue() {
  while (warmRunning < WARM_CONCURRENCY && warmQueue.length) {
    const player = warmQueue.shift();
    if (!player) break;
    warmRunning += 1;
    warmOne(player)
      .then(() => warmFailedAt.delete(player.kboPlayerId))
      .catch((error) => {
        warmFailedAt.set(player.kboPlayerId, Date.now());
        console.warn('[player-cards] 카드 기록 미리 받기 실패', player.kboPlayerId, error);
      })
      .finally(() => {
        warmQueued.delete(player.kboPlayerId);
        warmRunning -= 1;
        pumpWarmQueue();
      });
  }
}

/**
 * 목록에 나온 선수 중 기록을 아직 안 받은 선수를 뒤에서 받아 둔다.
 * 응답은 기다리지 않는다. 화면은 잠시 뒤 다시 읽어 카드로 바꾼다.
 */
export function enqueueCardWarmup(players: PlayerSearchItem[]) {
  const now = Date.now();
  for (const player of players) {
    const failedAt = warmFailedAt.get(player.kboPlayerId);
    if (
      warmQueued.has(player.kboPlayerId) ||
      (failedAt && now - failedAt < WARM_RETRY_AFTER_MS) ||
      warmQueue.length >= WARM_QUEUE_MAX
    ) {
      continue;
    }
    warmQueued.add(player.kboPlayerId);
    warmQueue.push(player);
  }
  pumpWarmQueue();
}

function warmPendingCards(items: PlayerCatalogItem[]) {
  enqueueCardWarmup(
    items.filter((item) => item.status === 'pending').map((item) => item.player),
  );
}

/** 지금 줄 서 있거나 받는 중인 선수가 있는지. 화면이 다시 읽을지 정하는 데 쓴다. */
export function isWarmingUp(kboPlayerId: string) {
  return warmQueued.has(kboPlayerId);
}

type StaleCardRow = LocalPlayerRow;

let activePlayerCardSyncs = 0;

/** 현역 선수 카드 일괄 적재·갱신 작업이 지금 돌고 있는지 */
export function isPlayerCardSyncRunning() {
  return activePlayerCardSyncs > 0;
}

/**
 * 현역 선수 카드 기록을 미리 채운다(동기화 스크립트·관리자 갱신·서버 자동 적재용).
 * - force=true: 현역 선수 전체를 강제 재조회한다.
 * - onlyMissing=true: 아직 한 번도 안 받은 선수만 채운다.
 * - 기본: 미적재이거나 staleHours(기본 24시간) 이상 지난 선수만 갱신한다.
 */
export async function syncActivePlayerCards(options: {
  limit?: number;
  delayMs?: number;
  concurrency?: number;
  onlyMissing?: boolean;
  staleHours?: number;
  force?: boolean;
  onProgress?: (done: number, total: number, name: string, ok: boolean) => void;
} = {}) {
  activePlayerCardSyncs += 1;
  try {
    const staleHours = Math.max(1, Math.floor(options.staleHours ?? 24));
    const whereParts = ['p.kbo_player_id IS NOT NULL', 'p.is_active = 1'];
    const queryParams: unknown[] = [];

    if (options.onlyMissing) {
      whereParts.push('s.kbo_player_id IS NULL');
    } else if (!options.force) {
      whereParts.push(
        '(s.kbo_player_id IS NULL OR s.fetched_at < NOW() - INTERVAL ? HOUR)',
      );
      queryParams.push(staleHours);
    }

    queryParams.push(options.limit ?? 2000);

    const [rows] = await db.query<StaleCardRow[]>(
      `SELECT p.kbo_player_id, p.name, p.team_id, t.short_name AS team_short_name,
              t.primary_color AS team_primary_color, p.position, p.back_number,
              p.birth_date, p.profile_image_url, p.is_active
       FROM players p
       JOIN teams t ON t.id = p.team_id
       LEFT JOIN kbo_player_card_seasons s ON s.kbo_player_id = p.kbo_player_id
       WHERE ${whereParts.join(' AND ')}
       ORDER BY s.fetched_at IS NOT NULL, s.fetched_at, t.id,
         CAST(p.back_number AS UNSIGNED)
       LIMIT ?`,
      queryParams,
    );
    if (!rows.length) return { total: 0, saved: 0, failed: 0 };

    const delayMs = options.delayMs ?? 150;
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 5));
    const forceFetch = !options.onlyMissing;
    let cursor = 0;
    let done = 0;
    let saved = 0;
    let failed = 0;

    const worker = async () => {
      while (cursor < rows.length) {
        const index = cursor;
        cursor += 1;
        if (index > 0 && delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        const player = fromLocalRow(rows[index]);
        let ok = false;
        try {
          await warmOne(player, forceFetch);
          ok = true;
          saved += 1;
        } catch (error) {
          failed += 1;
          console.warn('[player-cards] 동기화 실패', player.kboPlayerId, error);
        }
        done += 1;
        options.onProgress?.(done, rows.length, player.name, ok);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()),
    );

    return { total: rows.length, saved, failed };
  } finally {
    activePlayerCardSyncs = Math.max(0, activePlayerCardSyncs - 1);
  }
}
