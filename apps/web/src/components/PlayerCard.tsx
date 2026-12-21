/* eslint-disable @next/next/no-img-element */

import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { CardPlayerPhoto } from '@/components/CardPlayerPhoto';
import { getTeamLogoSrc } from '@/lib/team-logo';
import {
  cardTierOf,
  seasonLabel,
  shortPosition,
  type PlayerCard as PlayerCardData,
} from '@/lib/player-api';
import styles from './player-card.module.css';

type PlayerCardProps = {
  card: PlayerCardData;
  /** fluid: 감싼 칸(container-type: inline-size) 너비에 맞춘다 */
  size?: 'sm' | 'md' | 'lg' | 'fluid';
  /**
   * 기록 없이 틀만 보여 줄 때.
   * loading: 기록을 받는 중 · pending: 아직 받지 않음(누르면 받음) · empty: 1군 기록 없음
   */
  placeholder?: 'loading' | 'pending' | 'empty';
  /** 보유 장수 배지 */
  badge?: ReactNode;
  /** 있으면 카드 전체가 버튼이 된다(상세 기록 열기) */
  onOpen?: () => void;
  /** 카드 아래에 붙는 버튼 등 */
  children?: ReactNode;
};

const tierLabel = {
  legend: '레전드',
  diamond: '다이아',
  platinum: '플래티넘',
  gold: '골드',
  silver: '실버',
  bronze: '브론즈',
  plain: '기록 없는',
} as const;

const tierStamp = {
  legend: 'LEGEND',
  diamond: 'DIAMOND',
  platinum: 'PLATINUM',
  gold: 'GOLD',
  silver: 'SILVER',
  bronze: 'BRONZE',
  plain: null,
} as const;

const TILT_VARS = ['--mx', '--my', '--rx', '--ry'] as const;

/** 승급 카드(플래티넘·다이아·레전드) 호버 3D 틸트 + 리프랙터 반사광 */
function tiltCard(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const element = event.currentTarget;
  const rect = element.getBoundingClientRect();
  const x = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
  const y = Math.min(Math.max((event.clientY - rect.top) / rect.height, 0), 1);
  element.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
  element.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
  element.style.setProperty('--rx', `${((0.5 - y) * 11).toFixed(2)}deg`);
  element.style.setProperty('--ry', `${((x - 0.5) * 13).toFixed(2)}deg`);
  element.dataset.tilt = 'on';
}

function resetTilt(event: PointerEvent<HTMLElement>) {
  const element = event.currentTarget;
  for (const name of TILT_VARS) element.style.removeProperty(name);
  delete element.dataset.tilt;
}

/**
 * 실물 야구 카드형(전용 아트워크 프레임 + Topps Chrome × MLB The Show × Superfractor).
 * 상단 포트레이트 윈도우(58%) + 조각 금속 디바이더 + 하단 다크 스탯 데크(42%).
 */
export function PlayerCard({
  card,
  size = 'md',
  placeholder,
  badge,
  onOpen,
  children,
}: PlayerCardProps) {
  const tier = cardTierOf(card);
  const promoted =
    tier === 'platinum' || tier === 'diamond' || tier === 'legend';
  const logo = card.teamLabel
    ? getTeamLogoSrc({ shortName: card.teamLabel })
    : '';
  const overall = card.stats?.overall ?? null;
  const games = card.stats
    ? `${card.stats.games.toLocaleString('ko-KR')}경기`
    : null;
  const footer = placeholder
    ? [card.teamLabel, card.isRetired ? '은퇴' : null]
    : card.season === null
      ? [games ? `통산 ${games}` : null, card.isRetired ? '은퇴' : null]
      : [`${card.season} ${card.teamLabel ?? ''}`.trim(), games];
  const seasonName = placeholder
    ? ''
    : card.season === null
      ? '통산'
      : `${card.season}시즌`;
  const seasonBadge = card.season === null ? '통산' : `'${seasonLabel(card)}`;
  const position = shortPosition(card.position);
  const stamp = placeholder ? null : tierStamp[tier];
  const label =
    `${seasonName} ${card.name} ${placeholder ? '' : `${tierLabel[tier]} `}카드${overall === null ? '' : `, 종합 ${overall}점`}`.trim();

  return (
    <div className={styles.wrap} data-size={size}>
      <article
        aria-label={label}
        className={styles.card}
        data-fx={promoted || undefined}
        data-tier={tier}
        onPointerLeave={promoted ? resetTilt : undefined}
        onPointerMove={promoted ? tiltCard : undefined}
        style={
          {
            '--card-team-color': card.teamPrimaryColor ?? '#6b7280',
          } as CSSProperties
        }
      >
        {/* 승급 카드 크롬 광택 스윕 & 커서 반사광 */}
        {promoted ? <span aria-hidden="true" className={styles.refractor} /> : null}
        {promoted ? <span aria-hidden="true" className={styles.glare} /> : null}

        {/* 상단 밝은 포트레이트 윈도우 (아트워크 상단 57% 내부 안전영역) */}
        <div className={styles.window}>
          <div className={styles.ovrShield}>
            <strong>{overall ?? '–'}</strong>
            <span>OVR</span>
          </div>

          <div className={styles.cornerRight}>
            {!placeholder ? (
              <span className={styles.seasonTag}>{seasonBadge}</span>
            ) : null}
            {logo ? (
              <img
                alt={card.teamLabel ?? ''}
                className={styles.teamLogo}
                src={logo}
              />
            ) : card.teamLabel ? (
              <span className={styles.teamText}>{card.teamLabel}</span>
            ) : null}
          </div>

          <div className={styles.portraitWrap}>
            <CardPlayerPhoto
              className={styles.photo}
              src={card.profileImageUrl}
            />
          </div>

          {badge ? <span className={styles.ownedBadge}>{badge}</span> : null}
        </div>

        {/* 하단 다크 새틴 스탯 데크 (아트워크 하단 64%~92% 안전영역) */}
        <div className={styles.deck}>
          <div className={styles.plateHead}>
            <span aria-hidden="true" className={styles.teamBar} />
            <div className={styles.identity}>
              <div className={styles.nameLine}>
                <strong>{card.name}</strong>
                {card.backNumber ? <span>#{card.backNumber}</span> : null}
              </div>
              <span className={styles.posLine}>
                {[card.teamLabel, position].filter(Boolean).join(' · ')}
              </span>
            </div>
            {stamp ? <span className={styles.tierStamp}>{stamp}</span> : null}
          </div>

          {card.stats ? (
            <dl className={styles.stats}>
              {card.stats.items.map((item) => (
                <div key={item.key}>
                  <dd>{item.value}</dd>
                  <dt>{item.label}</dt>
                </div>
              ))}
            </dl>
          ) : (
            <p
              aria-busy={placeholder === 'loading' || undefined}
              className={styles.noStats}
              data-state={placeholder ?? 'empty'}
            >
              {placeholder === 'loading'
                ? '기록 불러오는 중'
                : placeholder === 'pending'
                  ? '기록 보기'
                  : '1군 기록 없음'}
            </p>
          )}

          <p className={styles.footer}>
            {footer.filter(Boolean).join(' · ')}
          </p>
        </div>

        {onOpen ? (
          <button
            aria-label={`${label} 상세 기록 보기`}
            className={styles.open}
            onClick={onOpen}
            type="button"
          />
        ) : null}
      </article>
      {children}
    </div>
  );
}
