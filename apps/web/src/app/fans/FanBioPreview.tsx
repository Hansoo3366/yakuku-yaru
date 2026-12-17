'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import styles from './fans.module.css';

// 팬 카드의 자기소개 한 줄. 잘린 경우에만 마우스를 올리거나 탭했을 때 전체를 팝오버로 보여 준다.
export function FanBioPreview({ bio }: { bio: string }) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const [isClipped, setIsClipped] = useState(false);

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element) return;

    const measure = () => {
      setIsClipped(
        element.scrollWidth > element.clientWidth + 1 || bio.includes('\n'),
      );
    };
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bio]);

  return (
    <div
      className={styles.fanBio}
      data-clipped={isClipped ? 'true' : undefined}
      tabIndex={isClipped ? 0 : undefined}
    >
      <p className={styles.fanBioText} ref={textRef}>
        {bio.replace(/\s*\n+\s*/g, ' · ')}
      </p>
      {isClipped ? (
        <div aria-hidden="true" className={styles.fanBioPopover}>
          {bio}
        </div>
      ) : null}
    </div>
  );
}
