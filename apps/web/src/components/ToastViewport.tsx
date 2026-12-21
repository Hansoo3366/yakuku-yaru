'use client';

import { useEffect } from 'react';
import { useToastStore } from '@/lib/toast-store';
import styles from './toast.module.css';

const TOAST_MS = 2500;

export function ToastViewport() {
  const { id, message, tone, hide } = useToastStore();

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(hide, TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [id, message, hide]);

  return (
    <div aria-live={tone === 'error' ? 'assertive' : 'polite'} className={styles.viewport}>
      {message ? (
        <p className={styles.toast} data-tone={tone} key={id} role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
