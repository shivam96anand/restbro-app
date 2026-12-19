import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import type {
  CompareOptions,
  DiffResult,
  WorkerRequest,
  WorkerResponse,
} from '../types';

interface UseJsonDiffOptions {
  debounceMs?: number;
  compareOptions?: CompareOptions;
}

export function useJsonDiff(
  leftJson: string,
  rightJson: string,
  leftValid: boolean,
  rightValid: boolean,
  { debounceMs = 300, compareOptions }: UseJsonDiffOptions = {}
): {
  status: 'idle' | 'computing' | 'error' | 'success';
  result: DiffResult | null;
  error: string | null;
  compute: () => void;
} {
  // Tie results to the render that supplied the input. This also hides old
  // exports during the debounce window, before effect cleanup can run.
  const input = useMemo(
    () =>
      leftValid && rightValid && leftJson.trim() && rightJson.trim()
        ? { leftJson, rightJson, options: compareOptions }
        : null,
    [leftJson, rightJson, leftValid, rightValid, compareOptions]
  );
  const [reply, setReply] = useState<{
    input: typeof input;
    data: WorkerResponse;
  } | null>(null);
  const sequence = useRef(0);
  const runNow = useRef<(() => void) | null>(null);
  const compute = useCallback(() => runNow.current?.(), []);

  useEffect(() => {
    setReply(null);
    if (!input) return;
    let active: Worker | undefined;
    function start(): void {
      clearTimeout(timer);
      active?.terminate();
      active = undefined;
      setReply(null);
      const requestId = ++sequence.current;
      const finish = (data: WorkerResponse): void => {
        if (sequence.current !== requestId || data.requestId !== requestId)
          return;
        active?.terminate();
        active = undefined;
        setReply({ input, data });
      };
      const fail = (): void =>
        finish({
          type: 'error',
          requestId,
          error:
            'Comparison worker unavailable. Press Ctrl/Cmd+Enter to retry.',
        });
      try {
        // A slow job must stay off the renderer even after several seconds.
        active = new Worker(
          new URL('../worker/diffWorker.ts', import.meta.url)
        );
        active.onmessage = (event: MessageEvent<WorkerResponse>): void =>
          finish(event.data);
        active.onerror = fail;
        active.onmessageerror = fail;
        active.postMessage({
          type: 'diff',
          requestId,
          ...input,
        } as WorkerRequest);
      } catch {
        fail();
      }
    }
    const timer = setTimeout(start, debounceMs);
    runNow.current = start;
    return () => {
      sequence.current++;
      clearTimeout(timer);
      runNow.current = null;
      active?.terminate();
    };
  }, [input, debounceMs]);

  const data = reply?.input === input ? reply.data : null;
  const result = data?.type === 'diff-result' ? (data.result ?? null) : null;
  const error =
    data?.type === 'error' ? (data.error ?? 'Comparison failed') : null;
  const status = !input
    ? 'idle'
    : error
      ? 'error'
      : result
        ? 'success'
        : 'computing';
  return { status, result, error, compute };
}
