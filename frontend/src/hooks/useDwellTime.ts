import { useEffect, useRef } from 'react';
import { api } from '../api/client';

const MAX_DWELL_SECONDS = 300;

export function useDwellTime(articleId: number | undefined) {
  const accumulatedMsRef = useRef<number>(0);
  const activeSinceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!articleId) return;

    accumulatedMsRef.current = 0;
    activeSinceRef.current =
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
        ? null
        : Date.now();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (activeSinceRef.current !== null) {
          accumulatedMsRef.current += Math.max(0, Date.now() - activeSinceRef.current);
          activeSinceRef.current = null;
        }
      } else if (document.visibilityState === 'visible') {
        if (activeSinceRef.current === null) {
          activeSinceRef.current = Date.now();
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }

      let totalMs = accumulatedMsRef.current;
      if (activeSinceRef.current !== null) {
        totalMs += Math.max(0, Date.now() - activeSinceRef.current);
        activeSinceRef.current = null;
      }

      const dwellTime = Math.min(
        MAX_DWELL_SECONDS,
        Math.max(0, Math.floor(totalMs / 1000))
      );

      let action = 'skip';
      if (dwellTime >= 5 && dwellTime <= 30) {
        action = 'read_short';
      } else if (dwellTime > 30) {
        action = 'read_long';
      }

      api.logInteraction(articleId, action, dwellTime).catch(console.error);
    };
  }, [articleId]);
}
