'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { PlayerCard } from '@/components/PlayerCard';
import { PlayerDetailDialog } from '@/components/PlayerDetailDialog';
import { Skeleton } from '@/components/Skeleton';
import styles from '@/components/card-collection.module.css';
import {
  cardKey,
  fetchFanPlayerCards,
  type PlayerCard as PlayerCardData,
} from '@/lib/player-api';
import { queryKeys } from '@/lib/query-keys';

export default function FanCardsPage() {
  const params = useParams<{ userId: string }>();
  const userId = Number(params.userId);
  const cardsQuery = useQuery({
    queryKey: queryKeys.fanPlayerCards(userId),
    queryFn: () => fetchFanPlayerCards(userId),
    enabled: Number.isSafeInteger(userId) && userId > 0,
  });
  const fan = cardsQuery.data?.fan ?? null;
  const cards = cardsQuery.data?.items ?? [];
  const [openCard, setOpenCard] = useState<PlayerCardData | null>(null);

  return (
    <main className={`app-shell with-bottom-nav ${styles.page}`}>
      <Link className={styles.back} href={`/fans/${userId}`}>
        ← {fan ? `${fan.nickname} 프로필` : '팬 프로필'}
      </Link>

      {cardsQuery.isLoading ? (
        <Skeleton height={320} radius={16} />
      ) : cardsQuery.isError || !fan ? (
        <EmptyState
          icon="!"
          title="컬렉션을 찾을 수 없습니다"
          description="삭제되었거나 존재하지 않는 프로필입니다."
        />
      ) : (
        <>
          <header className={styles.head}>
            <div>
              <h1>{fan.nickname}의 선수 카드</h1>
              <p>{cards.length}장</p>
            </div>
            <Link href="/players">선수 카드 찾기 →</Link>
          </header>
          {cards.length === 0 ? (
            <div className={styles.empty}>
              <strong>보유 중인 카드가 없습니다.</strong>
            </div>
          ) : (
            <ul className={styles.grid}>
              {cards.map((card) => (
                <li key={cardKey(card)}>
                  <PlayerCard card={card} onOpen={() => setOpenCard(card)} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {openCard ? (
        <PlayerDetailDialog
          initialCard={openCard}
          initialVariant={openCard.variant}
          onClose={() => setOpenCard(null)}
          player={openCard}
        />
      ) : null}
    </main>
  );
}
