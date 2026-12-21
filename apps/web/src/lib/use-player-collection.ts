'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { useAuthStore } from '@/lib/auth-store';
import {
  FEATURED_CARD_LIMIT,
  addMyPlayerCard,
  cardKey,
  cardTitle,
  fetchMyPlayerCards,
  removeMyPlayerCard,
  saveFeaturedCards,
  sortByFeatured,
  type PlayerCard,
} from '@/lib/player-api';
import { queryKeys } from '@/lib/query-keys';
import { showToast } from '@/lib/toast-store';

/** 내 카드 컬렉션: 추가·삭제·대표 설정. /players 의 컬렉션 탭과 상세 모달이 함께 쓴다. */
export function usePlayerCollection() {
  const token = useAuthStore((state) => state.token);
  const queryClient = useQueryClient();

  const cardsQuery = useQuery({
    queryKey: queryKeys.myPlayerCards(token),
    queryFn: () => fetchMyPlayerCards(token ?? ''),
    enabled: Boolean(token),
  });
  const cards = cardsQuery.data?.items ?? [];
  const featured = sortByFeatured(cards);
  const ownedKeys = new Set(cards.map(cardKey));

  function applyResult(items: PlayerCard[]) {
    queryClient.setQueryData(queryKeys.myPlayerCards(token), { items });
    void queryClient.invalidateQueries({ queryKey: ['fan-profile'] });
    void queryClient.invalidateQueries({ queryKey: ['fan-player-cards'] });
  }

  function handleError(error: unknown) {
    showToast(
      error instanceof ApiError
        ? error.message
        : '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      'error',
    );
  }

  const addMutation = useMutation({
    mutationFn: (card: PlayerCard) => addMyPlayerCard(card, token ?? ''),
    onSuccess: (response, card) => {
      applyResult(response.items);
      showToast(`${cardTitle(card)} 카드를 컬렉션에 추가했습니다.`);
    },
    onError: handleError,
  });

  const removeMutation = useMutation({
    mutationFn: (card: PlayerCard) => removeMyPlayerCard(card, token ?? ''),
    onSuccess: (response, card) => {
      applyResult(response.items);
      showToast(`${cardTitle(card)} 카드를 삭제했습니다.`);
    },
    onError: handleError,
  });

  const featuredMutation = useMutation({
    mutationFn: (input: { next: PlayerCard[]; message: string }) =>
      saveFeaturedCards(input.next, token ?? ''),
    onSuccess: (response, input) => {
      applyResult(response.items);
      showToast(input.message);
    },
    onError: handleError,
  });

  /** 보유한 카드면 저장된 카드(대표 순서 포함)를 돌려준다 */
  function ownedCardOf(card: PlayerCard) {
    return cards.find((item) => cardKey(item) === cardKey(card)) ?? null;
  }

  function toggleFeatured(card: PlayerCard) {
    const owned = ownedCardOf(card);
    if (!owned) return;
    if (owned.featuredOrder !== null) {
      featuredMutation.mutate({
        next: featured.filter((item) => cardKey(item) !== cardKey(card)),
        message: `${cardTitle(card)} 카드를 대표에서 해제했습니다.`,
      });
      return;
    }
    if (featured.length >= FEATURED_CARD_LIMIT) {
      showToast(
        `대표 카드는 최대 ${FEATURED_CARD_LIMIT}장까지 설정할 수 있습니다. 기존 대표 카드를 먼저 해제해 주세요.`,
        'error',
      );
      return;
    }
    featuredMutation.mutate({
      next: [...featured, owned],
      message: `${cardTitle(card)} 카드를 대표 카드 ${featured.length + 1}번으로 설정했습니다.`,
    });
  }

  return {
    token,
    cards,
    featured,
    ownedKeys,
    isLoading: Boolean(token) && cardsQuery.isLoading,
    isBusy:
      addMutation.isPending ||
      removeMutation.isPending ||
      featuredMutation.isPending,
    isAdding: addMutation.isPending,
    ownedCardOf,
    add: (card: PlayerCard) => addMutation.mutate(card),
    remove: (card: PlayerCard) => removeMutation.mutate(card),
    toggleFeatured,
  };
}

export type PlayerCollection = ReturnType<typeof usePlayerCollection>;
