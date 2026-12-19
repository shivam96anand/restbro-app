import { useCallback, useEffect, useRef, useState } from 'react';
import { formatJson } from '../utils/formatJson';
import { useComparePersistence } from './useComparePersistence';

interface Payload {
  left: string;
  right: string;
  leftLabel?: string;
  rightLabel?: string;
}

type InputSetter = (text: string, replaced: boolean) => void;
interface Actions {
  setLeft: InputSetter;
  setRight: InputSetter;
  clearBoth: () => void;
  undoClear: () => void;
  cleared: boolean;
  handleFormatBoth: () => void;
  handleMinifyBoth: () => void;
  swap: () => void;
  dropFile: (side: 'left' | 'right', file: File) => Promise<void>;
}

export function useCompareInputs(
  showToast: (message: string) => void
): ReturnType<typeof useComparePersistence> & Actions {
  const { loaded, state, setState } = useComparePersistence();
  // ---------- text actions ----------
  const [cleared, setCleared] = useState<Pick<
    typeof state,
    | 'leftJson'
    | 'rightJson'
    | 'leftLabel'
    | 'rightLabel'
    | 'leftTruncated'
    | 'rightTruncated'
  > | null>(null);
  const reads = useRef({ left: 0, right: 0 });
  const cancelDrops = useCallback((): void => {
    reads.current.left++;
    reads.current.right++;
  }, []);
  useEffect(() => cancelDrops, [cancelDrops]);
  const setLeft = (v: string, replaced: boolean): void => {
    reads.current.left++;
    setCleared(null);
    setState((s) => ({
      ...s,
      leftJson: v,
      leftTruncated: !!s.leftTruncated && !!v && !replaced,
    }));
  };
  const setRight = (v: string, replaced: boolean): void => {
    reads.current.right++;
    setCleared(null);
    setState((s) => ({
      ...s,
      rightJson: v,
      rightTruncated: !!s.rightTruncated && !!v && !replaced,
    }));
  };
  const clearBoth = (): void => {
    cancelDrops();
    const {
      leftJson,
      rightJson,
      leftLabel,
      rightLabel,
      leftTruncated,
      rightTruncated,
    } = state;
    if (!leftJson && !rightJson) return;
    setCleared({
      leftJson,
      rightJson,
      leftLabel,
      rightLabel,
      leftTruncated,
      rightTruncated,
    });
    setState((s) => ({
      ...s,
      leftJson: '',
      rightJson: '',
      leftLabel: 'Left',
      rightLabel: 'Right',
      leftTruncated: false,
      rightTruncated: false,
    }));
  };
  const undoClear = (): void => {
    if (!cleared) return;
    cancelDrops();
    setState((s) => ({ ...s, ...cleared }));
    setCleared(null);
  };

  // An event can arrive before the lazy tab mounts or before drafts load.
  // Consume its payload once, after hydration, and release the global buffer.
  const pending = useRef<Payload | null>(null);
  useEffect(() => {
    const host = window as Window & { __pendingJsonComparePayload?: Payload };
    const receive = (detail: Payload): void => {
      if (
        !detail ||
        typeof detail.left !== 'string' ||
        typeof detail.right !== 'string'
      )
        return;
      pending.current = detail;
      delete host.__pendingJsonComparePayload;
      applyPending();
    };
    function applyPending(): void {
      if (!loaded || !pending.current) return;
      const payload = pending.current;
      pending.current = null;
      cancelDrops();
      setCleared(null);
      setState((s) => ({
        ...s,
        leftJson: formatJson(payload.left),
        rightJson: formatJson(payload.right),
        leftLabel:
          (typeof payload.leftLabel === 'string' && payload.leftLabel) ||
          'Left',
        rightLabel:
          (typeof payload.rightLabel === 'string' && payload.rightLabel) ||
          'Right',
        leftTruncated: false,
        rightTruncated: false,
      }));
    }
    const handler = (event: Event): void =>
      receive((event as CustomEvent<Payload>).detail);
    document.addEventListener('json-compare-load', handler);
    if (host.__pendingJsonComparePayload)
      receive(host.__pendingJsonComparePayload);
    else applyPending();
    return () => document.removeEventListener('json-compare-load', handler);
  }, [loaded, setState, cancelDrops]);

  const formatBoth = (pretty: boolean): void => {
    cancelDrops();
    setState((s) => ({
      ...s,
      leftJson: s.leftTruncated ? s.leftJson : formatJson(s.leftJson, pretty),
      rightJson: s.rightTruncated
        ? s.rightJson
        : formatJson(s.rightJson, pretty),
    }));
  };
  const handleFormatBoth = (): void => formatBoth(true);
  const handleMinifyBoth = (): void => formatBoth(false);

  const swap: () => void = () => {
    cancelDrops();
    setState((s) => ({
      ...s,
      leftJson: s.rightJson,
      rightJson: s.leftJson,
      leftLabel: s.rightLabel === 'Right' ? 'Left' : s.rightLabel,
      rightLabel: s.leftLabel === 'Left' ? 'Right' : s.leftLabel,
      leftTruncated: s.rightTruncated,
      rightTruncated: s.leftTruncated,
    }));
  };
  // ---------- file drop ----------
  const dropFile = async (
    side: 'left' | 'right',
    file: File
  ): Promise<void> => {
    const id = ++reads.current[side];
    try {
      const text = await file.text();
      if (reads.current[side] !== id) return;
      setCleared(null);
      setState((s) =>
        side === 'left'
          ? {
              ...s,
              leftJson: text,
              leftLabel: file.name || 'Left',
              leftTruncated: false,
            }
          : {
              ...s,
              rightJson: text,
              rightLabel: file.name || 'Right',
              rightTruncated: false,
            }
      );
    } catch {
      if (reads.current[side] === id) showToast('Could not read ' + file.name);
    }
  };

  return {
    loaded,
    state,
    setState,
    setLeft,
    setRight,
    clearBoth,
    undoClear,
    cleared: !!cleared,
    handleFormatBoth,
    handleMinifyBoth,
    swap,
    dropFile,
  };
}
