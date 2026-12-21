'use client';

import { X } from 'lucide-react';
import { useEffect } from 'react';
import {
  DIAMOND_GAMES,
  LEGEND_GAMES,
  PLATINUM_GAMES,
} from '@/lib/player-api';
import styles from './card-tier-guide-dialog.module.css';

export function CardTierGuideDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        aria-labelledby="card-tier-guide-title"
        aria-modal="true"
        className={styles.dialog}
        role="dialog"
      >
        <div className={styles.head}>
          <div>
            <span className={styles.eyebrow}>PLAYER CARD GUIDE</span>
            <h2 id="card-tier-guide-title">카드 등급·점수 기준</h2>
          </div>
          <button
            aria-label="등급 기준 닫기"
            className={styles.close}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div className={styles.body}>
          <section className={styles.section}>
            <h3>기본 등급</h3>
            <p className={styles.lead}>
              KBO 정규시즌 기록으로 산출한 종합 점수(40~99점)에 따라 정해집니다.
            </p>
            <ul className={styles.tierList}>
              <li>
                <span className={styles.badge} data-tier="gold">
                  골드
                </span>
                <strong>80점 이상</strong>
                <span>리그 상위권 시즌·통산 기록</span>
              </li>
              <li>
                <span className={styles.badge} data-tier="silver">
                  실버
                </span>
                <strong>70 ~ 79점</strong>
                <span>주전급 안정적인 기록</span>
              </li>
              <li>
                <span className={styles.badge} data-tier="bronze">
                  브론즈
                </span>
                <strong>69점 이하</strong>
                <span>기본 등급 (최소 40점)</span>
              </li>
            </ul>
          </section>

          <section className={styles.section}>
            <h3>종합 점수 계산</h3>
            <p className={styles.lead}>
              적은 경기 수로 점수가 과도하게 튀지 않도록 타석·이닝이 적을수록
              대체 기준 쪽으로 보정합니다.
            </p>
            <dl className={styles.formulaList}>
              <div>
                <dt>타자 · OPS 기준</dt>
                <dd>
                  출루율+장타율(OPS)과 타석 수로 계산합니다(보정 가중치: 시즌
                  150타석 · 통산 400타석, 대체 기준 0.600).
                  <span className={styles.example}>
                    보정 OPS 0.800 → 80점(골드) · 0.700 → 70점(실버) · 1.000 →
                    95점
                  </span>
                </dd>
              </div>
              <div>
                <dt>투수 · 평균자책(ERA) 기준</dt>
                <dd>
                  평균자책점과 이닝 수로 계산합니다(보정 가중치: 시즌 50이닝 ·
                  통산 150이닝, 대체 기준 5.50).
                  <span className={styles.example}>
                    보정 ERA 3.50 → 80점(골드) · 4.50 → 70점(실버) · 2.50 → 90점
                  </span>
                </dd>
              </div>
            </dl>
          </section>

          <section className={styles.section}>
            <h3>직관 승급 등급</h3>
            <p className={styles.lead}>
              기본 등급과 무관하게, 대표 카드로 설정한 선수가 출전한 올해(한국
              시간) 직관 경기 수에 따라 승급합니다.
            </p>
            <ul className={styles.tierList}>
              <li>
                <span className={styles.badge} data-tier="platinum">
                  플래티넘
                </span>
                <strong>올해 직관 {PLATINUM_GAMES}회 이상</strong>
                <span>대표 카드 승급 1단계</span>
              </li>
              <li>
                <span className={styles.badge} data-tier="diamond">
                  다이아
                </span>
                <strong>올해 직관 {DIAMOND_GAMES}회 이상</strong>
                <span>대표 카드 승급 2단계</span>
              </li>
              <li>
                <span className={styles.badge} data-tier="legend">
                  레전드
                </span>
                <strong>올해 직관 {LEGEND_GAMES}회 이상</strong>
                <span>대표 카드 최고 등급</span>
              </li>
            </ul>
            <p className={styles.note}>
              직관 승급은 매년 1월 1일 초기화되며, 대표 카드에서 해제하면 원래
              기본 등급으로 돌아갑니다.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
