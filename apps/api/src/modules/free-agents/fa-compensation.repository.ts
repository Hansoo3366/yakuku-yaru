import type { RowDataPacket } from 'mysql2';
import { db } from '../../config/database.js';
import type { FreeAgentTeam } from './free-agent.repository.js';
import { pickFreeAgentPlayer } from './parse-free-agent.js';

/** FA 를 내준 팀(toTeam)이 데려간 팀(fromTeam)에서 받아 온 보상선수 */
export type FaCompensation = {
  id: number;
  faYear: number;
  playerName: string;
  position: string;
  profileImageUrl: string | null;
  fromTeam: FreeAgentTeam;
  toTeam: FreeAgentTeam;
  movedOn: string;
};

type FaCompensationRow = RowDataPacket & {
  id: number;
  fa_year: number;
  player_name: string;
  position: string;
  profile_image_url: string | null;
  from_team_id: number;
  from_team_name: string;
  from_team_short_name: string;
  to_team_id: number;
  to_team_name: string;
  to_team_short_name: string;
  moved_on: string;
};

export async function listFaCompensations(faYear: number) {
  const [rows] = await db.query<FaCompensationRow[]>(
    `SELECT c.id, c.fa_year, c.player_name, c.position, p.profile_image_url,
            c.from_team_id, ft.name AS from_team_name, ft.short_name AS from_team_short_name,
            c.to_team_id, tt.name AS to_team_name, tt.short_name AS to_team_short_name,
            DATE_FORMAT(c.moved_on, '%Y-%m-%d') AS moved_on
     FROM fa_compensations c
     JOIN teams ft ON ft.id = c.from_team_id
     JOIN teams tt ON tt.id = c.to_team_id
     LEFT JOIN players p ON p.id = c.player_id
     WHERE c.fa_year = ?
     ORDER BY c.moved_on DESC, c.player_name ASC`,
    [faYear],
  );

  return rows.map(
    (row): FaCompensation => ({
      id: Number(row.id),
      faYear: Number(row.fa_year),
      playerName: row.player_name,
      position: row.position,
      profileImageUrl: row.profile_image_url,
      fromTeam: {
        id: Number(row.from_team_id),
        name: row.from_team_name,
        shortName: row.from_team_short_name,
      },
      toTeam: {
        id: Number(row.to_team_id),
        name: row.to_team_name,
        shortName: row.to_team_short_name,
      },
      movedOn: row.moved_on,
    }),
  );
}

export async function upsertFaCompensation(input: {
  faYear: number;
  playerName: string;
  position: string;
  fromTeamId: number;
  toTeamId: number;
  movedOn: string;
}) {
  await db.execute(
    `INSERT INTO fa_compensations
       (fa_year, player_name, position, from_team_id, to_team_id, moved_on)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE position = VALUES(position), moved_on = VALUES(moved_on)`,
    [
      input.faYear,
      input.playerName,
      input.position,
      input.fromTeamId,
      input.toTeamId,
      input.movedOn,
    ],
  );
}

type UnlinkedCompensationRow = RowDataPacket & {
  id: number;
  player_name: string;
  position: string;
  from_team_id: number;
  to_team_id: number;
};

type PlayerCandidateRow = RowDataPacket & {
  id: number;
  name: string;
  position: string | null;
  team_id: number;
  is_active: number;
};

/** 사진용 선수 연결. 선수 명단이 늦게 바뀌어 원래 팀이나 새 팀 어느 쪽이든 맞으면 잇는다. */
export async function linkFaCompensationPlayers(faYear: number) {
  const [compensations] = await db.query<UnlinkedCompensationRow[]>(
    `SELECT id, player_name, position, from_team_id, to_team_id
     FROM fa_compensations
     WHERE fa_year = ? AND player_id IS NULL`,
    [faYear],
  );

  if (!compensations.length) {
    return 0;
  }

  const [players] = await db.query<PlayerCandidateRow[]>(
    `SELECT id, name, position, team_id, is_active
     FROM players
     WHERE name IN (?)`,
    [[...new Set(compensations.map((row) => row.player_name))]],
  );
  let linked = 0;

  for (const compensation of compensations) {
    const playerId = pickFreeAgentPlayer(
      {
        position: compensation.position,
        teamIds: [compensation.to_team_id, compensation.from_team_id],
      },
      players
        .filter((player) => player.name === compensation.player_name)
        .map((player) => ({
          id: Number(player.id),
          position: player.position,
          teamId: Number(player.team_id),
          isActive: Boolean(player.is_active),
        })),
    );

    if (playerId) {
      await db.execute('UPDATE fa_compensations SET player_id = ? WHERE id = ?', [
        playerId,
        compensation.id,
      ]);
      linked += 1;
    }
  }

  return linked;
}
