import {
  LEGEND_GAMES,
  attendanceProgressOf,
  promotionTierOf,
  type PlayerCard,
} from '@/lib/player-api';
import styles from './attendance-progress.module.css';

/** 대표 카드 직관 승급 진행 상황(플래티넘 5회 · 다이아 10회 · 레전드 20회) */
export function AttendanceProgress({
  card,
  compact = false,
}: {
  card: PlayerCard;
  compact?: boolean;
}) {
  const progress = attendanceProgressOf(card);
  const games = card.attendedGames ?? 0;
  const stage = promotionTierOf(card) ?? 'base';

  if (!progress.featured) {
    return <p className={styles.hint}>{progress.text}</p>;
  }

  return (
    <div
      className={styles.wrap}
      data-compact={compact || undefined}
      data-stage={stage}
    >
      <div
        aria-label="올해 직관 승급 진행"
        aria-valuemax={LEGEND_GAMES}
        aria-valuemin={0}
        aria-valuenow={Math.min(games, LEGEND_GAMES)}
        className={styles.track}
        role="progressbar"
      >
        <span
          className={styles.fill}
          style={{ width: `${progress.ratio * 100}%` }}
        />
        {/* 5회 플래티넘 · 10회 다이아 지점 */}
        <i aria-hidden="true" className={styles.mark} style={{ left: '25%' }} />
        <i aria-hidden="true" className={styles.mark} style={{ left: '50%' }} />
      </div>
      <p className={styles.text}>{progress.text}</p>
    </div>
  );
}
