import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'KBO 선수 카드 - 현역·은퇴 선수 검색',
  description:
    '현역·은퇴 KBO 선수의 시즌·통산 기록 선수 카드를 검색하고 수집합니다.',
  alternates: {
    canonical: '/players',
  },
};

export default function PlayersLayout({ children }: { children: ReactNode }) {
  return children;
}
