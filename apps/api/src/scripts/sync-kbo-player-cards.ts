import { installCrashAlerts } from '../lib/error-alert.js';
import { runMigrations } from '../config/migrations.js';
import { syncActivePlayerCards } from '../modules/player-cards/player-card.service.js';

installCrashAlerts('kbo-sync:player-cards');

await runMigrations();

// 예: npm run sync:kbo-player-cards -- 100   (앞에서부터 100명만)
const requestedLimit = Number(process.argv[2]);
const limit =
  Number.isSafeInteger(requestedLimit) && requestedLimit > 0
    ? requestedLimit
    : undefined;

const result = await syncActivePlayerCards({
  limit,
  onProgress: (done, total, name, ok) => {
    if (done % 20 === 0 || done === total || !ok) {
      console.log(`[kbo-player-cards] ${done}/${total} ${name}${ok ? '' : ' 실패'}`);
    }
  },
});

console.log(
  `[kbo-player-cards] 완료 — 대상 ${result.total}명, 저장 ${result.saved}명, 실패 ${result.failed}명`,
);

process.exit(0);
