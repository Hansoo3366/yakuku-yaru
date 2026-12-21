'use client';

/* eslint-disable @next/next/no-img-element */

import { useState } from 'react';
import { DEFAULT_PLAYER_IMAGE_SRC } from '@/lib/player-image';

/** 선수 카드·검색 결과의 사진. 사진이 없거나 주소가 깨지면 공통 실루엣을 보여 준다. */
export function CardPlayerPhoto({
  src,
  className,
}: {
  src: string | null | undefined;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const usable = src && src !== failedSrc ? src : DEFAULT_PLAYER_IMAGE_SRC;

  return (
    <img
      alt=""
      className={className}
      loading="lazy"
      onError={() => {
        if (src) setFailedSrc(src);
      }}
      src={usable}
    />
  );
}
