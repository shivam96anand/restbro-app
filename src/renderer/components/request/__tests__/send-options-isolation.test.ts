/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendOptionsManager } from '../send-options-manager';
import { TabsManager } from '../../tabs-manager';

describe('scheduled send isolation', () => {
  let manager: SendOptionsManager;
  let owner: string;
  let send: ReturnType<typeof vi.fn>;
  const emit = (type: string, requestId: string): void => {
    document.dispatchEvent(
      new CustomEvent(type, {
        detail: { requestId, request: { id: requestId } },
      })
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<button id="send-options-btn"></button><button id="send-request"></button>';
    owner = 'A';
    manager = new SendOptionsManager({
      getActiveTab: () => ({ request: { id: owner } }),
    } as unknown as TabsManager);
    manager.initialize();
    send = vi.fn();
    document.getElementById('send-request')!.addEventListener('click', send);
  });

  afterEach(() => {
    manager['cancelAction']?.();
    vi.useRealTimers();
  });

  it.each(['delay', 'repeat', 'count'])(
    'stops %s sends when switching from A to B',
    async (mode) => {
      if (mode === 'delay') manager['runDelayed'](1000);
      else if (mode === 'repeat') manager['runInterval'](1000);
      else manager['runNTimes'](3);
      const before = send.mock.calls.length;
      owner = 'B';
      emit('tab-changed', 'B');
      emit('response-received', 'A');
      await vi.advanceTimersByTimeAsync(2000);
      expect(send).toHaveBeenCalledTimes(before);
      expect(document.querySelector('.send-options-status')).toBeNull();
    }
  );

  it('waits for A, ignoring completions from other requests', async () => {
    manager['runNTimes'](2);
    expect(send).toHaveBeenCalledTimes(1);
    emit('response-received', 'B');
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    emit('response-received', 'A');
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(2);
    emit('response-received', 'A');
    await Promise.resolve();
    expect(document.querySelector('.send-options-status')).toBeNull();
  });

  it('registers completion before sending, including immediate failures', async () => {
    send.mockImplementation(() => emit('request-failed', 'A'));
    manager['runNTimes'](2);
    await Promise.resolve();
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.send-options-status')).toBeNull();
  });

  it('stops repetitions on cancellation', async () => {
    manager['runInterval'](100);
    emit('request-cancelled', 'A');
    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.send-options-status')).toBeNull();
  });
});
