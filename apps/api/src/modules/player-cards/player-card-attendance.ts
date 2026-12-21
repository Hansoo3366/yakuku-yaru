import type { RowDataPacket } from 'mysql2';
import { db } from '../../config/database.js';

/** 대표 카드 직관 승급 기준(올해 그 선수가 뛴 직관 경기 수) */
export const PLATINUM_GAMES = 5;
export const DIAMOND_GAMES = 10;
export const LEGEND_GAMES = 20;

export type PromotionTier = 'platinum' | 'diamond' | 'legend';

/** 한국 시간 기준 연도. 승급 횟수는 해마다 새로 센다. */
export function kstYear(now: Date = new Date()) {
  return Number(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
    }).format(now),
  );
}

/** 그 해 경기만 고르는 game_date 범위 [시작, 끝) */
export function yearRange(year: number): [string, string] {
  return [`${year}-01-01 00:00:00`, `${year + 1}-01-01 00:00:00`];
}

/** 대표 카드일 때만 직관 횟수로 승급한다. 대표에서 내리면 원래 등급으로 돌아간다. */
export function promotionTierOf(
  isFeatured: boolean,
  attendedGames: number,
): PromotionTier | null {
  if (!isFeatured) return null;
  if (attendedGames >= LEGEND_GAMES) return 'legend';
  if (attendedGames >= DIAMOND_GAMES) return 'diamond';
  if (attendedGames >= PLATINUM_GAMES) return 'platinum';
  return null;
}

export type AttendedGame = {
  gameId: number;
  homeTeamId: number;
  awayTeamId: number;
};
export type LineupHit = { gameId: number; kboPlayerId: string };
export type BoxScoreSide = {
  hitters?: { name?: string }[];
  pitchers?: { name?: string }[];
};
export type BoxScorePayload = { away?: BoxScoreSide; home?: BoxScoreSide };
export type CardPlayerKey = {
  kboPlayerId: string;
  name: string;
  /** 그 선수가 뛰었을 수 있는 팀(지금 팀, 카드 팀) */
  teamIds: number[];
};

function sideNames(side: BoxScoreSide | undefined) {
  const names = new Set<string>();
  for (const player of [...(side?.hitters ?? []), ...(side?.pitchers ?? [])]) {
    if (player?.name) names.add(player.name.trim());
  }
  return names;
}

/**
 * 직관 경기마다 선수가 뛰었는지 센다. 선발 라인업(선수 ID)과 박스스코어(팀 + 이름,
 * 교체 타자·불펜 투수 포함)를 함께 보고, 한 경기는 한 번만 센다.
 */
export function countAttendedGames(
  games: AttendedGame[],
  lineups: LineupHit[],
  boxScores: Map<number, BoxScorePayload>,
  players: CardPlayerKey[],
) {
  const seen = new Map<string, Set<number>>(
    players.map((player) => [player.kboPlayerId, new Set<number>()]),
  );
  const gameIds = new Set(games.map((game) => game.gameId));

  for (const hit of lineups) {
    if (gameIds.has(hit.gameId)) seen.get(hit.kboPlayerId)?.add(hit.gameId);
  }

  for (const game of games) {
    const payload = boxScores.get(game.gameId);
    if (!payload) continue;
    const sides: [number, Set<string>][] = [
      [game.awayTeamId, sideNames(payload.away)],
      [game.homeTeamId, sideNames(payload.home)],
    ];
    for (const player of players) {
      const played = sides.some(
        ([teamId, names]) =>
          player.teamIds.includes(teamId) && names.has(player.name.trim()),
      );
      if (played) seen.get(player.kboPlayerId)?.add(game.gameId);
    }
  }

  return new Map([...seen].map(([id, set]) => [id, set.size]));
}

type GameRow = RowDataPacket & {
  id: number;
  home_team_id: number;
  away_team_id: number;
};
type LineupRow = RowDataPacket & { game_id: number; kbo_player_id: string };
type BoxRow = RowDataPacket & { game_id: number; payload: unknown };
type TeamRow = RowDataPacket & { kbo_player_id: string; team_id: number };

/** 올해 사용자가 야구장에서 본 경기(본인 기록 + 수락한 동행 기록, 취소 경기 제외) */
async function listStadiumGames(userId: number, year: number) {
  const [from, to] = yearRange(year);
  const [rows] = await db.query<GameRow[]>(
    `SELECT DISTINCT g.id, g.home_team_id, g.away_team_id
     FROM (
       SELECT ar.game_id, ar.watch_type
       FROM attendance_records ar
       WHERE ar.user_id = ?
       UNION ALL
       SELECT ar.game_id, ar.watch_type
       FROM attendance_companions ac
       JOIN attendance_records ar ON ar.id = ac.attendance_record_id
       WHERE ac.status = 'accepted' AND ac.user_id = ?
     ) participation
     JOIN games g ON g.id = participation.game_id
     WHERE participation.watch_type = 'stadium'
       AND g.status <> 'cancelled'
       AND g.game_date >= ? AND g.game_date < ?`,
    [userId, userId, from, to],
  );
  return rows.map((row) => ({
    gameId: Number(row.id),
    homeTeamId: Number(row.home_team_id),
    awayTeamId: Number(row.away_team_id),
  }));
}

/**
 * 카드 선수마다 올해 직관 경기 출전 수. 사용자 한 명에 쿼리 몇 번으로 끝낸다.
 */
export async function loadAttendedGames(
  userId: number,
  cards: { kboPlayerId: string; name: string; teamId: number | null }[],
  year = kstYear(),
) {
  const counts = new Map<string, number>();
  if (!cards.length) return counts;

  const games = await listStadiumGames(userId, year);
  if (!games.length) return counts;

  const playerIds = [...new Set(cards.map((card) => card.kboPlayerId))];
  const gameIds = games.map((game) => game.gameId);
  const [[lineupRows], [boxRows], [teamRows]] = await Promise.all([
    db.query<LineupRow[]>(
      `SELECT gl.game_id, p.kbo_player_id
       FROM game_lineups gl
       JOIN players p ON p.id = gl.player_id
       WHERE gl.game_id IN (?) AND p.kbo_player_id IN (?)`,
      [gameIds, playerIds],
    ),
    db.query<BoxRow[]>(
      'SELECT game_id, payload FROM game_box_scores WHERE game_id IN (?)',
      [gameIds],
    ),
    db.query<TeamRow[]>(
      'SELECT kbo_player_id, team_id FROM players WHERE kbo_player_id IN (?)',
      [playerIds],
    ),
  ]);

  const teamsByPlayer = new Map<string, Set<number>>();
  for (const row of teamRows) {
    const set = teamsByPlayer.get(row.kbo_player_id) ?? new Set<number>();
    set.add(Number(row.team_id));
    teamsByPlayer.set(row.kbo_player_id, set);
  }
  const players = new Map<string, CardPlayerKey>();
  for (const card of cards) {
    const existing = players.get(card.kboPlayerId);
    const teamIds = new Set([
      ...(existing?.teamIds ?? []),
      ...(teamsByPlayer.get(card.kboPlayerId) ?? []),
      ...(card.teamId ? [card.teamId] : []),
    ]);
    players.set(card.kboPlayerId, {
      kboPlayerId: card.kboPlayerId,
      name: card.name,
      teamIds: [...teamIds],
    });
  }

  const boxScores = new Map<number, BoxScorePayload>();
  for (const row of boxRows) {
    const payload =
      typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    if (payload && typeof payload === 'object') {
      boxScores.set(Number(row.game_id), payload as BoxScorePayload);
    }
  }

  return countAttendedGames(
    games,
    lineupRows.map((row) => ({
      gameId: Number(row.game_id),
      kboPlayerId: row.kbo_player_id,
    })),
    boxScores,
    [...players.values()],
  );
}
