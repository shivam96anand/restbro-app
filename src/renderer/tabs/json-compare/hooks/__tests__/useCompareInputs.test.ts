/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { useCompareInputs } from '../useCompareInputs';

let input: ReturnType<typeof useCompareInputs>;
let root: Root;
function Harness(): null {
  input = useCompareInputs(vi.fn());
  return null;
}
const host = window as Window & { __pendingJsonComparePayload?: unknown };
async function mount(): Promise<void> {
  await act(async () => root.render(createElement(Harness)));
  expect(input.loaded).toBe(true);
}
describe('JSON Compare draft lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.defineProperty(window, 'restbro', {
      configurable: true,
      value: {
        store: {
          get: async () => ({
            jsonCompareUIState: {
              leftJson: '{"old":',
              leftTruncated: true,
              rightJson: '{}',
            },
          }),
          set: vi.fn(),
        },
      },
    });
    root = createRoot(document.createElement('div'));
  });
  afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(window, 'restbro');
    delete host.__pendingJsonComparePayload;
    vi.unstubAllGlobals();
  });
  it('keeps legacy truncation visible through partial editing, swapping and formatting', async () => {
    await mount();
    act(() => input.setLeft('{"old":1}', false));
    act(() => input.swap());
    act(() => input.handleFormatBoth());
    expect(input.state).toMatchObject({
      rightJson: '{"old":1}',
      rightTruncated: true,
    });
    act(() => input.setRight('{"new":1}', true));
    expect(input.state.rightTruncated).toBe(false);
  });
  it('loads queued responses over restored data and retains every number and duplicate key', async () => {
    host.__pendingJsonComparePayload = {
      left: '{"a":1,"a":2}',
      right: '{"id":9007199254740993}',
      leftLabel: 'Current response',
      rightLabel: 'Previous',
    };
    await mount();
    expect(host.__pendingJsonComparePayload).toBeUndefined();
    expect(input.state.leftTruncated).toBe(false);
    act(() => input.handleMinifyBoth());
    act(() => input.clearBoth());
    expect(input.cleared).toBe(true);
    act(() => input.undoClear());
    expect(input.state).toMatchObject({
      leftJson: '{"a":1,"a":2}',
      rightJson: '{"id":9007199254740993}',
      leftLabel: 'Current response',
      rightLabel: 'Previous',
    });
  });
  it('updates only the dropped label and discards slow reads after a clear', async () => {
    await mount();
    const file = { name: 'new.json', text: async () => '{"ok":true}' } as File;
    await act(async () => input.dropFile('left', file));
    expect(input.state).toMatchObject({
      leftLabel: 'new.json',
      leftJson: '{"ok":true}',
      leftTruncated: false,
      rightJson: '{}',
    });
    await act(async () => {
      const pending = input.dropFile('right', file);
      input.clearBoth();
      await pending;
    });
    expect(input.state).toMatchObject({ leftJson: '', rightJson: '' });
  });
});
