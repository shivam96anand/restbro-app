import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadCompareState,
  saveCompareState,
  DEFAULT_COMPARE_STATE,
} from '../state/persist';
import type { JsonCompareUIState } from '../../../../shared/types';

const PERSIST_DEBOUNCE_MS = 1000;

export function useComparePersistence(): {
  loaded: boolean;
  state: JsonCompareUIState;
  setState: (update: (s: JsonCompareUIState) => JsonCompareUIState) => void;
} {
  const [loaded, setLoaded] = useState(false);
  const [state, setStateInternal] = useState(DEFAULT_COMPARE_STATE);
  const latest = useRef(DEFAULT_COMPARE_STATE);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    void saveCompareState(latest.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadCompareState().then((restored) => {
      if (cancelled) return;
      latest.current = restored;
      setStateInternal(restored);
      setLoaded(true);
    });
    const flushPending = (): void => {
      if (timer.current !== undefined) flush();
    };
    window.addEventListener('pagehide', flushPending);
    return (): void => {
      cancelled = true;
      window.removeEventListener('pagehide', flushPending);
      flushPending();
    };
  }, [flush]);

  const setState = useCallback(
    (update: (s: JsonCompareUIState) => JsonCompareUIState) => {
      const previous = latest.current;
      const next = update(previous);
      latest.current = next;
      setStateInternal(next);
      clearTimeout(timer.current);
      // Send discrete preferences to the store as soon as the user changes them.
      // Text edits can be large, so coalesce those writes.
      if (
        next.options !== previous.options ||
        next.differencesPercent !== previous.differencesPercent
      ) {
        flush();
      } else {
        timer.current = setTimeout(flush, PERSIST_DEBOUNCE_MS);
      }
    },
    [flush]
  );

  return { loaded, state, setState };
}
