/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { useJsonDiff } from '../useJsonDiff';
import { useCompareShortcuts } from '../useCompareShortcuts';
import type {
  CompareOptions,
  WorkerRequest,
  WorkerResponse,
} from '../../types';
import { compareDocuments } from '../../utils/compareDocuments';

class TestWorker {
  request!: WorkerRequest;
  onmessage!: (e: { data: WorkerResponse }) => void;
  onerror!: () => void;
  terminate = vi.fn();
  postMessage(request: WorkerRequest): void {
    this.request = request;
    pending.push(this);
  }
  finish(): void {
    const { requestId, leftJson, rightJson, options } = this.request;
    this.onmessage({
      data: {
        requestId,
        type: 'diff-result',
        result: compareDocuments(leftJson, rightJson, options),
      },
    });
  }
}

const pending: TestWorker[] = [];
let root: Root;
let state: ReturnType<typeof useJsonDiff>;
const format = vi.fn();
const nextDiff = vi.fn();
function Harness({
  left,
  right,
  valid,
  options,
}: {
  left: string;
  right: string;
  valid: boolean;
  options?: CompareOptions;
}): null {
  state = useJsonDiff(left, right, valid, true, { compareOptions: options });
  useCompareShortcuts({
    onCompare: state.compute,
    onNextDiff: nextDiff,
    onPrevDiff: vi.fn(),
    onFormatBoth: format,
  });
  return null;
}
function render(
  left = '1',
  right = '2',
  valid = true,
  options?: CompareOptions
): void {
  act(() =>
    root.render(createElement(Harness, { left, right, valid, options }))
  );
}
const advance = (ms = 300): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('JSON Compare revisions and shortcuts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('Worker', TestWorker);
    document.body.innerHTML = '<div id="json-compare-tab"></div>';
    root = createRoot(document.body.firstElementChild!);
    pending.length = 0;
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('invalidates results before debounce on swap, options change, clear and invalid JSON', () => {
    render();
    advance();
    act(() => pending[0].finish());
    expect(state.result?.rows[0].rightValue).toBe(2);
    render('2', '1');
    expect(state.result).toBeNull();
    advance();
    act(() => pending[1].finish());
    expect(state.result?.rows[0].rightValue).toBe(1);
    render('2', '1', true, { ignoreArrayOrder: false });
    expect(state.result).toBeNull();
    advance();
    render('', '');
    expect(pending[2].terminate).toHaveBeenCalled();
    act(() => pending[2].finish());
    expect(state.status).toBe('idle');
    render();
    advance();
    render('{', '2', false);
    act(() => pending[3].finish());
    expect(state.result).toBeNull();
    expect(state.status).toBe('idle');
  });

  it('keeps slow comparisons off the UI thread and supports explicit retry on failure', () => {
    render();
    advance(5000);
    expect(pending[0].terminate).not.toHaveBeenCalled();
    expect(state.status).toBe('computing');
    act(() => pending[0].onerror());
    expect(state.status).toBe('error');
    act(() => state.compute());
    act(() => pending[1].finish());
    expect(state.status).toBe('success');
  });

  it('intercepts Alt+Down before the focused editor can move a line', () => {
    render();
    const tab = document.body.firstElementChild!;
    tab.classList.add('active');
    const editor = tab.appendChild(document.createElement('textarea'));
    const moveLine = vi.fn();
    editor.addEventListener('keydown', moveLine);
    const press = (): boolean =>
      editor.dispatchEvent(
        new KeyboardEvent('keydown', {
          altKey: true,
          key: 'ArrowDown',
          bubbles: true,
          cancelable: true,
        })
      );
    expect(press()).toBe(false);
    expect(nextDiff).toHaveBeenCalledOnce();
    expect(moveLine).not.toHaveBeenCalled();
    tab.classList.remove('active');
    expect(press()).toBe(true);
    expect(moveLine).toHaveBeenCalledOnce();
  });

  it('does not intercept other tabs or already handled keyboard commands', () => {
    render();
    const press = (handled = false): void => {
      const e = new KeyboardEvent('keydown', {
        key: 'F',
        metaKey: true,
        shiftKey: true,
        cancelable: true,
      });
      if (handled) e.preventDefault();
      window.dispatchEvent(e);
    };
    press();
    expect(format).not.toHaveBeenCalled();
    document.body.firstElementChild!.classList.add('active');
    press(true);
    press();
    expect(format).toHaveBeenCalledTimes(1);
  });
});
