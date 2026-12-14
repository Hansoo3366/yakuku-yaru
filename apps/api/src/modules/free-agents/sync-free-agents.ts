import { syncLog } from '../../lib/sync-log.js';
import { listTeamIdsByShortName } from '../kbo-schedule/kbo-game.repository.js';
import {
  fetchKboTradeRows,
  KBO_TRADE_SECTIONS,
} from './kbo-free-agent.client.js';
import {
  linkFaCompensationPlayers,
  upsertFaCompensation,
} from './fa-compensation.repository.js';
import {
  getRegularSeasonEndDate,
  linkForeignPlayers,
  markForeignPlayerReleased,
  removeInSeasonReleasedForeignPlayer,
  seedForeignPlayers,
} from './foreign-player.repository.js';
import {
  applyFreeAgentContract,
  countFreeAgents,
  linkFreeAgentPlayers,
  upsertQualifiedFreeAgent,
} from './free-agent.repository.js';
import { syncFreeAgentRecords } from './player-record.service.js';
import {
  getKoreaDateKey,
  getStoveLeagueYear,
  isContractInStoveLeague,
  parseCompensationMove,
  type KboTradeRow,
} from './parse-free-agent.js';

type TeamIds = Awaited<ReturnType<typeof listTeamIdsByShortName>>;

/**
 * 정규시즌 마지막 경기 다음 날부터의 방출만 스토브리그 결별로 본다. 그 전 방출은 시즌 중 교체라 명단에서 뺀다.
 * 경기 기록이 없으면 10월 1일을 기준으로 쓴다.
 */
async function getInSeasonReleaseCutoff(seasonYear: number) {
  const lastGame = await getRegularSeasonEndDate(seasonYear);

  if (!lastGame) {
    return `${seasonYear}-10-01`;
  }

  const next = new Date(`${lastGame}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/** faYear 스토브리그에 걸친 두 해(올해까지만)의 한 항목을 모두 받는다 */
async function fetchStoveLeagueRows(
  faYear: number,
  section: (typeof KBO_TRADE_SECTIONS)[keyof typeof KBO_TRADE_SECTIONS],
) {
  const currentYear = Number(getKoreaDateKey(new Date()).slice(0, 4));
  const rows: KboTradeRow[] = [];

  for (const seasonYear of [faYear, faYear + 1]) {
    if (seasonYear <= currentYear) {
      rows.push(...(await fetchKboTradeRows({ seasonYear, section })));
    }
  }

  return rows.filter((row) => row.date < `${faYear + 1}-11-01`);
}

/** FA 보상선수. 비고 "SSG→삼성"이 보상선수의 이동 방향이다. */
async function syncFaCompensations(
  faYear: number,
  qualifiedOn: string,
  teamIds: TeamIds,
) {
  const rows = await fetchStoveLeagueRows(
    faYear,
    KBO_TRADE_SECTIONS.faCompensation,
  );
  let saved = 0;

  for (const row of rows) {
    const move = parseCompensationMove(row.note);
    const fromTeamId = move ? teamIds.get(move.fromShortName) : undefined;
    // 비고가 비면 표의 팀(보상선수를 받은 팀)만 안다. 그때는 건너뛴다.
    const toTeamId = move ? teamIds.get(move.toShortName) : undefined;

    if (row.date < qualifiedOn || !fromTeamId || !toTeamId) {
      continue;
    }

    await upsertFaCompensation({
      faYear,
      playerName: row.playerName,
      position: row.position,
      fromTeamId,
      toTeamId,
      movedOn: row.date,
    });
    saved += 1;
  }

  return { saved, linked: await linkFaCompensationPlayers(faYear) };
}

/**
 * 지난 시즌(faYear) 외국인 재계약 현황. 처음 한 번 시즌 출전 기록으로 명단을 채우고,
 * KBO 자유계약선수·웨이버 공시가 나면 결별로 바꾼다. 재계약·새 외국인은 관리자가 넣는다.
 */
async function syncForeignPlayers(faYear: number, teamIds: TeamIds) {
  const cutoff = await getInSeasonReleaseCutoff(faYear);
  const releases: KboTradeRow[] = [];

  for (const section of [KBO_TRADE_SECTIONS.release, KBO_TRADE_SECTIONS.waiver]) {
    releases.push(...(await fetchStoveLeagueRows(faYear, section)));
  }

  const inSeason = new Set(
    releases
      .filter((row) => row.date.startsWith(`${faYear}-`) && row.date < cutoff)
      .map((row) => `${row.teamShortName}:${row.playerName}`),
  );
  const seeded = await seedForeignPlayers(faYear, inSeason);
  let released = 0;
  let removed = 0;

  for (const row of releases) {
    const teamId = teamIds.get(row.teamShortName);

    if (!teamId) {
      continue;
    }

    if (row.date < cutoff) {
      if (row.date.startsWith(`${faYear}-`)) {
        removed += await removeInSeasonReleasedForeignPlayer({
          seasonYear: faYear,
          teamId,
          playerName: row.playerName,
        });
      }
      continue;
    }

    released += await markForeignPlayerReleased({
      seasonYear: faYear,
      teamId,
      playerName: row.playerName,
      releasedOn: row.date,
    });
  }

  return {
    seeded,
    released,
    removed,
    linked: await linkForeignPlayers(faYear),
  };
}

/** 지금이 스토브리그면 그해, 아니면 null. 매일 동기화가 비시즌에만 FA 를 받는다. */
export function getCurrentStoveLeagueYear(now = new Date()) {
  return getStoveLeagueYear(getKoreaDateKey(now));
}

/**
 * faYear 스토브리그의 FA 명단과 계약 팀을 받는다.
 * 자격 공시는 faYear 11월, 계약은 faYear 11월 ~ 이듬해 봄이라 두 해를 함께 본다.
 */
export async function syncKboFreeAgents(faYear: number) {
  const teamIds = await listTeamIdsByShortName();
  const currentYear = Number(getKoreaDateKey(new Date()).slice(0, 4));
  const qualified = await fetchKboTradeRows({
    seasonYear: faYear,
    section: KBO_TRADE_SECTIONS.faQualified,
  });

  // 이미 있는 행도 '1행 영향'으로 돌아와서, 새로 생긴 수는 전후 개수로 센다
  const countBefore = await countFreeAgents(faYear);
  let unknownTeams = 0;

  for (const row of qualified) {
    const teamId = teamIds.get(row.teamShortName);

    if (!teamId) {
      unknownTeams += 1;
      continue;
    }

    await upsertQualifiedFreeAgent({
      faYear,
      playerName: row.playerName,
      position: row.position,
      previousTeamId: teamId,
      qualifiedOn: row.date,
    });
  }

  const inserted = (await countFreeAgents(faYear)) - countBefore;
  const qualifiedOn = qualified.map((row) => row.date).sort()[0];
  let signed = 0;

  if (qualifiedOn) {
    const contractYears = [faYear, faYear + 1].filter(
      (year) => year <= currentYear,
    );

    for (const seasonYear of contractYears) {
      const contracts = await fetchKboTradeRows({
        seasonYear,
        section: KBO_TRADE_SECTIONS.faContract,
      });

      for (const row of contracts) {
        const teamId = teamIds.get(row.teamShortName);

        if (
          !teamId ||
          !isContractInStoveLeague(row.date, faYear, qualifiedOn)
        ) {
          continue;
        }

        signed += await applyFreeAgentContract({
          faYear,
          playerName: row.playerName,
          position: row.position,
          newTeamId: teamId,
          signedOn: row.date,
        });
      }
    }
  }

  const linked = await linkFreeAgentPlayers(faYear);
  const compensations = qualifiedOn
    ? await syncFaCompensations(faYear, qualifiedOn, teamIds)
    : { saved: 0, linked: 0 };
  const foreignPlayers = await syncForeignPlayers(faYear, teamIds);
  // 선수 기록(올시즌·통산)은 없거나 오래된 것만 받는다
  const records = await syncFreeAgentRecords(faYear);

  syncLog(
    'kbo-free-agents',
    `${faYear} 스토브리그 — 자격 ${qualified.length}명(신규 ${inserted}), 계약 반영 ${signed}건, 사진 연결 ${linked}명, 보상선수 ${compensations.saved}명, 외국인 새로 채움 ${foreignPlayers.seeded}명·결별 반영 ${foreignPlayers.released}명·시즌 중 방출 정리 ${foreignPlayers.removed}명`,
  );

  return {
    faYear,
    qualified: qualified.length,
    inserted,
    signed,
    linked,
    unknownTeams,
    compensations,
    foreignPlayers,
    records,
  };
}
