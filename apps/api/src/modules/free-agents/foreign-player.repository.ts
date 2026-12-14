import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { db } from '../../config/database.js';
import type { FreeAgentTeam } from './free-agent.repository.js';
import {
  isForeignSchool,
  pickFreeAgentPlayer,
  toPositionLabel,
} from './parse-free-agent.js';

/**
 * pending: 아직 소식 없음 / re_signed: 재계약 / released: 결별 / new: 새로 데려온 외국인.
 * 결별 뒤 어디로 갔는지는 다루지 않는다(해외로 가는 경우가 많다).
 */
export const FOREIGN_PLAYER_STATUSES = [
  'pending',
  're_signed',
  'released',
  'new',
] as const;

export type ForeignPlayerStatus = (typeof FOREIGN_PLAYER_STATUSES)[number];

export type ForeignPlayer = {
  id: number;
  seasonYear: number;
  playerName: string;
  position: string;
  profileImageUrl: string | null;
  team: FreeAgentTeam;
  status: ForeignPlayerStatus;
  /** 재계약·결별·영입 발표일 */
  statusOn: string | null;
  /** 새 외국인의 직전 소속 (예: "피츠버그 파이리츠") */
  fromClub: string | null;
  /** 계약 금액(달러). 총액이 비면 화면에서 나머지 합계를 쓴다 */
  totalAmount: number | null;
  signingBonus: number | null;
  salaryAmount: number | null;
  incentiveAmount: number | null;
  /** 계약 조건 메모 (예: "보장 80만") */
  note: string | null;
};

export type ForeignPlayerDetails = {
  statusOn: string | null;
  fromClub: string | null;
  totalAmount: number | null;
  signingBonus: number | null;
  salaryAmount: number | null;
  incentiveAmount: number | null;
  note: string | null;
};

export type ForeignPlayerInput = ForeignPlayerDetails & {
  status: ForeignPlayerStatus;
};

type ForeignPlayerRow = RowDataPacket & {
  id: number;
  season_year: number;
  player_name: string;
  position: string;
  profile_image_url: string | null;
  team_id: number;
  team_name: string;
  team_short_name: string;
  status: ForeignPlayerStatus;
  status_on: string | null;
  from_club: string | null;
  total_amount: number | null;
  signing_bonus: number | null;
  salary_amount: number | null;
  incentive_amount: number | null;
  note: string | null;
};

const toAmount = (value: number | null) => (value == null ? null : Number(value));

function toForeignPlayer(row: ForeignPlayerRow): ForeignPlayer {
  return {
    id: Number(row.id),
    seasonYear: Number(row.season_year),
    playerName: row.player_name,
    position: row.position,
    profileImageUrl: row.profile_image_url,
    team: {
      id: Number(row.team_id),
      name: row.team_name,
      shortName: row.team_short_name,
    },
    status: row.status,
    statusOn: row.status_on,
    fromClub: row.from_club,
    totalAmount: toAmount(row.total_amount),
    signingBonus: toAmount(row.signing_bonus),
    salaryAmount: toAmount(row.salary_amount),
    incentiveAmount: toAmount(row.incentive_amount),
    note: row.note,
  };
}

const selectForeignPlayer = `
  SELECT fp.id,
         fp.season_year,
         fp.player_name,
         fp.position,
         p.profile_image_url,
         fp.team_id,
         t.name AS team_name,
         t.short_name AS team_short_name,
         fp.status,
         DATE_FORMAT(fp.status_on, '%Y-%m-%d') AS status_on,
         fp.from_club,
         fp.total_amount,
         fp.signing_bonus,
         fp.salary_amount,
         fp.incentive_amount,
         fp.note
  FROM foreign_players fp
  JOIN teams t ON t.id = fp.team_id
  LEFT JOIN players p ON p.id = fp.player_id`;

export async function listForeignPlayers(seasonYear: number) {
  const [rows] = await db.query<ForeignPlayerRow[]>(
    `${selectForeignPlayer}
     WHERE fp.season_year = ?
     ORDER BY fp.team_id ASC, fp.status = 'new' ASC, fp.player_name ASC`,
    [seasonYear],
  );

  return rows.map(toForeignPlayer);
}

export async function findForeignPlayerById(id: number) {
  const [rows] = await db.query<ForeignPlayerRow[]>(
    `${selectForeignPlayer}
     WHERE fp.id = ?
     LIMIT 1`,
    [id],
  );

  return rows[0] ? toForeignPlayer(rows[0]) : null;
}

/** 지난 시즌 외국인을 이미 채웠는지. 한 번 채운 뒤에는 관리자가 지운 선수를 다시 넣지 않는다. */
async function hasSeededForeignPlayers(seasonYear: number) {
  const [rows] = await db.query<(RowDataPacket & { count: number })[]>(
    `SELECT COUNT(*) AS count
     FROM foreign_players
     WHERE season_year = ? AND status <> 'new'`,
    [seasonYear],
  );

  return Number(rows[0]?.count ?? 0) > 0;
}

type SeasonForeignCandidateRow = RowDataPacket & {
  player_id: number;
  name: string;
  position: string | null;
  school: string | null;
  team_id: number;
  team_short_name: string;
};

/**
 * seasonYear 정규·포스트시즌에 선발 라인업이나 선발 투수로 나온 외국인을 채운다.
 * 시즌 중에 방출된 선수(releasedInSeason 의 "팀:이름")는 넣지 않는다.
 * 시즌 중 이적한 선수는 마지막으로 뛴 팀으로 넣는다.
 */
export async function seedForeignPlayers(
  seasonYear: number,
  releasedInSeason: Set<string>,
) {
  if (await hasSeededForeignPlayers(seasonYear)) {
    return 0;
  }

  const [rows] = await db.query<SeasonForeignCandidateRow[]>(
    `SELECT p.id AS player_id, p.name, p.position, p.school,
            appearance.team_id, t.short_name AS team_short_name
     FROM (
       SELECT x.player_id, x.team_id,
              ROW_NUMBER() OVER (PARTITION BY x.player_id ORDER BY g.game_date DESC) AS latest
       FROM (
         SELECT game_id, team_id, player_id FROM game_lineups
         UNION ALL
         SELECT game_id, team_id, player_id FROM game_starting_pitchers
       ) x
       JOIN games g ON g.id = x.game_id
       WHERE g.game_date >= ? AND g.game_date < ?
     ) appearance
     JOIN players p ON p.id = appearance.player_id
     JOIN teams t ON t.id = appearance.team_id
     WHERE appearance.latest = 1`,
    [`${seasonYear}-01-01`, `${seasonYear + 1}-01-01`],
  );
  let inserted = 0;

  for (const row of rows) {
    if (
      !isForeignSchool(row.school) ||
      releasedInSeason.has(`${row.team_short_name}:${row.name}`)
    ) {
      continue;
    }

    const [result] = await db.execute<ResultSetHeader>(
      `INSERT IGNORE INTO foreign_players
         (season_year, team_id, player_id, player_name, position)
       VALUES (?, ?, ?, ?, ?)`,
      [
        seasonYear,
        row.team_id,
        row.player_id,
        row.name,
        toPositionLabel(row.position),
      ],
    );
    inserted += result.affectedRows;
  }

  return inserted;
}

/**
 * seasonYear 정규시즌 마지막 경기 날짜(YYYY-MM-DD). 이 날까지 방출된 외국인은 시즌 중 교체로 본다.
 * 경기 기록이 없으면 null.
 */
export async function getRegularSeasonEndDate(seasonYear: number) {
  const [rows] = await db.query<(RowDataPacket & { last_date: string | null })[]>(
    `SELECT DATE_FORMAT(MAX(game_date), '%Y-%m-%d') AS last_date
     FROM games
     WHERE kbo_series_id = '0'
       AND status = 'finished'
       AND game_date >= ? AND game_date < ?`,
    [`${seasonYear}-01-01`, `${seasonYear + 1}-01-01`],
  );

  return rows[0]?.last_date ?? null;
}

/**
 * 시즌 중에 방출된 외국인을 명단에서 뺀다. 예전 기준으로 이미 들어간 선수를 정리하려는 것이라,
 * 관리자가 재계약·새 외국인으로 정한 선수는 남긴다.
 */
export async function removeInSeasonReleasedForeignPlayer(input: {
  seasonYear: number;
  teamId: number;
  playerName: string;
}) {
  const [result] = await db.execute<ResultSetHeader>(
    `DELETE FROM foreign_players
     WHERE season_year = ?
       AND team_id = ?
       AND player_name = ?
       AND status IN ('pending', 'released')`,
    [input.seasonYear, input.teamId, input.playerName],
  );

  return result.affectedRows;
}

/** KBO 자유계약선수 공시 = 결별. 관리자가 이미 정한 상태는 건드리지 않는다. */
export async function markForeignPlayerReleased(input: {
  seasonYear: number;
  teamId: number;
  playerName: string;
  releasedOn: string;
}) {
  const [result] = await db.execute<ResultSetHeader>(
    `UPDATE foreign_players
     SET status = 'released', status_on = ?
     WHERE season_year = ?
       AND team_id = ?
       AND player_name = ?
       AND status = 'pending'`,
    [input.releasedOn, input.seasonYear, input.teamId, input.playerName],
  );

  return result.affectedRows;
}

type UnlinkedForeignPlayerRow = RowDataPacket & {
  id: number;
  player_name: string;
  position: string;
  team_id: number;
};

type PlayerCandidateRow = RowDataPacket & {
  id: number;
  name: string;
  position: string | null;
  team_id: number;
  is_active: number;
};

/** 새 외국인은 KBO 에 등록된 뒤에야 선수 명단에 생긴다. 동기화 때마다 사진을 다시 찾는다. */
export async function linkForeignPlayers(seasonYear: number) {
  const [foreignPlayers] = await db.query<UnlinkedForeignPlayerRow[]>(
    `SELECT id, player_name, position, team_id
     FROM foreign_players
     WHERE season_year = ? AND player_id IS NULL`,
    [seasonYear],
  );

  if (!foreignPlayers.length) {
    return 0;
  }

  const [players] = await db.query<PlayerCandidateRow[]>(
    `SELECT id, name, position, team_id, is_active
     FROM players
     WHERE name IN (?)`,
    [[...new Set(foreignPlayers.map((row) => row.player_name))]],
  );
  let linked = 0;

  for (const foreignPlayer of foreignPlayers) {
    // 같은 팀 선수만 잇는다. 다른 팀 동명이인 외국인을 잘못 잇지 않도록.
    const playerId = pickFreeAgentPlayer(
      { position: foreignPlayer.position, teamIds: [foreignPlayer.team_id] },
      players
        .filter(
          (player) =>
            player.name === foreignPlayer.player_name &&
            Number(player.team_id) === Number(foreignPlayer.team_id),
        )
        .map((player) => ({
          id: Number(player.id),
          position: player.position,
          teamId: Number(player.team_id),
          isActive: Boolean(player.is_active),
        })),
    );

    if (playerId) {
      await db.execute('UPDATE foreign_players SET player_id = ? WHERE id = ?', [
        playerId,
        foreignPlayer.id,
      ]);
      linked += 1;
    }
  }

  return linked;
}

export async function createForeignPlayer(
  input: ForeignPlayerDetails & {
    seasonYear: number;
    teamId: number;
    playerName: string;
    position: string;
  },
) {
  const [result] = await db.execute<ResultSetHeader>(
    `INSERT INTO foreign_players
       (season_year, team_id, player_name, position, status, status_on, from_club,
        total_amount, signing_bonus, salary_amount, incentive_amount, note)
     VALUES (?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.seasonYear,
      input.teamId,
      input.playerName,
      input.position,
      input.statusOn,
      input.fromClub,
      input.totalAmount,
      input.signingBonus,
      input.salaryAmount,
      input.incentiveAmount,
      input.note,
    ],
  );

  return result.insertId;
}

export async function updateForeignPlayer(id: number, input: ForeignPlayerInput) {
  await db.execute(
    `UPDATE foreign_players
     SET status = ?, status_on = ?, from_club = ?,
         total_amount = ?, signing_bonus = ?, salary_amount = ?, incentive_amount = ?,
         note = ?
     WHERE id = ?`,
    [
      input.status,
      input.statusOn,
      input.fromClub,
      input.totalAmount,
      input.signingBonus,
      input.salaryAmount,
      input.incentiveAmount,
      input.note,
      id,
    ],
  );
}

export async function deleteForeignPlayer(id: number) {
  await db.execute('DELETE FROM foreign_players WHERE id = ?', [id]);
}
