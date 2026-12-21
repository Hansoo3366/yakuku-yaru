import cron from 'node-cron';
import { env } from '../config/env.js';
import { notifyError } from '../lib/error-alert.js';
import { generateKboSeasonProjection } from '../modules/kbo-season-projection/generate-season-projection.js';
import { syncKboTeamRank } from '../modules/kbo-team-rank/sync-team-rank.js';
import { runKboSyncMode } from '../modules/kbo-schedule/sync-modes.js';
import {
  getCurrentStoveLeagueYear,
  syncKboFreeAgents,
} from '../modules/free-agents/sync-free-agents.js';
import {
  isPlayerCardSyncRunning,
  syncActivePlayerCards,
} from '../modules/player-cards/player-card.service.js';

const KST_TIME_ZONE = 'Asia/Seoul';
/** 매일 새벽 04:30, 경기 종료 후 23:30 KST — 12시간 이상 지난 현역 선수 카드 기록 갱신 */
const PLAYER_CARDS_REFRESH_CRON = '30 4,23 * * *';
/** 매 2시간 20분 KST — 미적재·누락·신규 등록 선수 카드 틈틈히 보충 (다 채워져 있으면 KBO 호출 0건) */
const PLAYER_CARDS_BACKFILL_CRON = '20 */2 * * *';

let isRunning = false;
let isProjectionRunning = false;
let isPlayerCardsRunning = false;

async function runGuarded(mode: 'week' | 'today') {
  if (isRunning) {
    console.warn(`[kbo-sync] ${mode} 동기화가 이미 실행 중이라 건너뜁니다.`);
    return;
  }

  isRunning = true;

  try {
    await runKboSyncMode(mode);

    if (mode === 'week') {
      const result = await syncKboTeamRank();
      console.log(
        `[kbo-sync] 팀 순위 반영 — ${result.seasonYear}시즌 ${result.rankDate} 기준 ${result.teamCount}팀`,
      );
    }

    // 스토브리그(11~3월)에만 FA 명단·계약을 받는다. 계약 공시가 수시로 나와 매시간 확인한다.
    const faYear = getCurrentStoveLeagueYear();

    if (faYear) {
      await syncKboFreeAgents(faYear);
    }
  } finally {
    isRunning = false;
  }
}

async function runProjectionGuarded() {
  if (isProjectionRunning) {
    console.warn('[kbo-projection] 시즌 예상 순위 계산이 이미 실행 중이라 건너뜁니다.');
    return;
  }

  isProjectionRunning = true;

  try {
    const result = await generateKboSeasonProjection({
      simulations: env.kboSync.projectionSimulations,
    });

    if (!result.stored) {
      console.warn(
        `[kbo-projection] 저장 건너뜀 — ${result.seasonYear}시즌 (${result.reason})`,
      );
      return;
    }

    console.log(
      `[kbo-projection] 저장 완료 — ${result.seasonYear}시즌 ${result.rankDate} 기준 ${result.teamCount}팀, ${result.simulations.toLocaleString('ko-KR')}회`,
    );
  } finally {
    isProjectionRunning = false;
  }
}

async function runPlayerCardsGuarded(options: {
  onlyMissing: boolean;
  staleHours?: number;
}) {
  if (isPlayerCardsRunning || isPlayerCardSyncRunning()) {
    console.warn('[kbo-player-cards] 선수 카드 동기화가 이미 실행 중이라 건너뜁니다.');
    return;
  }

  isPlayerCardsRunning = true;

  try {
    const result = await syncActivePlayerCards({
      onlyMissing: options.onlyMissing,
      staleHours: options.staleHours,
      onProgress: (done, total, name, ok) => {
        if (done % 50 === 0 || done === total || !ok) {
          console.log(
            `[kbo-player-cards] ${done}/${total} ${name}${ok ? '' : ' 실패'}`,
          );
        }
      },
    });

    if (result.total > 0) {
      console.log(
        `[kbo-player-cards] 완료 — 대상 ${result.total}명, 저장 ${result.saved}명, 실패 ${result.failed}명`,
      );
    }
  } finally {
    isPlayerCardsRunning = false;
  }
}

export function startKboScheduleSyncJob() {
  if (!env.kboSync.enabled) {
    console.log('[kbo-sync] 자동 동기화 비활성화 (KBO_SYNC_ENABLED=false)');
    return;
  }

  if (!cron.validate(env.kboSync.weekCron)) {
    console.error(`[kbo-sync] 잘못된 주간 cron: ${env.kboSync.weekCron}`);
  } else {
    cron.schedule(
      env.kboSync.weekCron,
      () => {
        void runGuarded('week').catch((error) => {
          console.error('[kbo-sync] 주간(일일) 동기화 실패', error);
          notifyError({
            source: 'kbo-sync:cron',
            title: '주간(일일) 동기화 실패',
            error,
          });
        });
      },
      { timezone: KST_TIME_ZONE },
    );
    console.log(
      `[kbo-sync] 주간(일일) 동기화 등록 (${env.kboSync.weekCron}, ${KST_TIME_ZONE})`,
    );
  }

  if (!cron.validate(env.kboSync.todayCron)) {
    console.error(`[kbo-sync] 잘못된 당일 cron: ${env.kboSync.todayCron}`);
  } else {
    cron.schedule(
      env.kboSync.todayCron,
      () => {
        void runGuarded('today').catch((error) => {
          console.error('[kbo-sync] 당일(시간) 동기화 실패', error);
          notifyError({
            source: 'kbo-sync:cron',
            title: '당일(시간) 동기화 실패',
            error,
          });
        });
      },
      { timezone: KST_TIME_ZONE },
    );
    console.log(
      `[kbo-sync] 당일(매시간) 동기화 등록 (${env.kboSync.todayCron}, ${KST_TIME_ZONE})`,
    );
  }

  if (!cron.validate(env.kboSync.projectionCron)) {
    console.error(`[kbo-projection] 잘못된 cron: ${env.kboSync.projectionCron}`);
  } else {
    cron.schedule(
      env.kboSync.projectionCron,
      () => {
        void runProjectionGuarded().catch((error) => {
          console.error('[kbo-projection] 시즌 예상 순위 저장 실패', error);
          notifyError({
            source: 'kbo-projection:cron',
            title: '시즌 예상 순위 저장 실패',
            error,
          });
        });
      },
      { timezone: KST_TIME_ZONE },
    );
    console.log(
      `[kbo-projection] 시즌 예상 순위 저장 등록 (${env.kboSync.projectionCron}, ${KST_TIME_ZONE})`,
    );
  }

  cron.schedule(
    PLAYER_CARDS_REFRESH_CRON,
    () => {
      void runPlayerCardsGuarded({ onlyMissing: false, staleHours: 12 }).catch(
        (error) => {
          console.error('[kbo-player-cards] 정기 선수 카드 동기화 실패', error);
          notifyError({
            source: 'kbo-player-cards:cron',
            title: '정기 선수 카드 동기화 실패',
            error,
          });
        },
      );
    },
    { timezone: KST_TIME_ZONE },
  );
  console.log(
    `[kbo-player-cards] 정기 선수 카드 동기화 등록 (${PLAYER_CARDS_REFRESH_CRON}, ${KST_TIME_ZONE})`,
  );

  cron.schedule(
    PLAYER_CARDS_BACKFILL_CRON,
    () => {
      void runPlayerCardsGuarded({ onlyMissing: true }).catch((error) => {
        console.error('[kbo-player-cards] 미적재 선수 카드 보충 실패', error);
      });
    },
    { timezone: KST_TIME_ZONE },
  );
  console.log(
    `[kbo-player-cards] 미적재 선수 카드 보충 등록 (${PLAYER_CARDS_BACKFILL_CRON}, ${KST_TIME_ZONE})`,
  );

  // 기동 직후 아직 한 번도 적재되지 않은 현역 선수 카드가 있으면 백그라운드로 1회 자동 적재한다.
  setTimeout(() => {
    void runPlayerCardsGuarded({ onlyMissing: true }).catch((error) => {
      console.error('[kbo-player-cards] 초기 선수 카드 적재 실패', error);
    });
  }, 15_000);

  if (env.kboSync.onStart) {
    const delayMs = env.kboSync.startDelayMs;
    setTimeout(() => {
      void runGuarded('week').catch((error) => {
        console.error('[kbo-sync] 시작 시 주간 동기화 실패', error);
        notifyError({
          source: 'kbo-sync:cron',
          title: '시작 시 주간 동기화 실패',
          error,
        });
      });
    }, delayMs);
    console.log(`[kbo-sync] API 기동 ${delayMs / 1000}초 후 주간 동기화 1회 예정`);
  }
}
