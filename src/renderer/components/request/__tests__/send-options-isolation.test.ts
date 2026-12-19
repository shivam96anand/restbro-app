/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SendOptionsManager,
  SEND_WITHOUT_VERIFICATION_ONCE,
} from '../send-options-manager';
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
      getActiveTab: () => ({ request: { id: owner, allowInsecureTls: true } }),
    } as unknown as TabsManager);
    manager.initialize();
    send = vi.fn();
    document.getElementById('send-request')!.addEventListener('click', send);
  });

  afterEach(() => {
    manager['cancelAction']?.();
    vi.useRealTimers();
  });

  function openDevelopmentItem(): HTMLButtonElement | null {
    document.getElementById('send-options-btn')!.click();
    return document.querySelector('.send-options-menu__action--warning');
  }

  it('offers one development send for the active request, separately from normal Send', () => {
    const once = vi.fn();
    document
      .getElementById('send-request')!
      .addEventListener(SEND_WITHOUT_VERIFICATION_ONCE, once);
    const item = openDevelopmentItem()!;
    expect(item.textContent).toContain('Send without TLS verification…');
    expect(item.textContent).toContain(
      'Development only · asks before sending'
    );
    item.click();
    expect(document.querySelector('.send-options-menu')).toBeNull();
    item.click();
    expect(once).toHaveBeenCalledOnce();
    expect(once.mock.calls[0][0].detail).toEqual({ requestId: 'A' });
    expect(send).not.toHaveBeenCalled();
  });

  it('respects a disabled Send button and a request switch while the menu is open', () => {
    const button = document.querySelector<HTMLButtonElement>('#send-request')!;
    const once = vi.fn();
    button.addEventListener(SEND_WITHOUT_VERIFICATION_ONCE, once);
    const stale = openDevelopmentItem()!;
    owner = 'B';
    stale.click();
    const item = openDevelopmentItem()!;
    button.disabled = true;
    item.click();
    expect(openDevelopmentItem()!.disabled).toBe(true);
    expect(once).not.toHaveBeenCalled();
  });

  it.each(['curl-tool-tab', 'curl-section'])(
    'hides the development send in %s',
    (id) => {
      const active = document.createElement('div');
      active.id = id;
      active.className = 'active';
      document.body.append(active);
      expect(openDevelopmentItem()).toBeNull();
    }
  );

  it('keeps a saved TLS override out of the load-test handoff', () => {
    const prefill = vi.fn();
    document.addEventListener('loadtest-prefill-request', prefill, {
      once: true,
    });
    document.getElementById('send-options-btn')!.click();
    const actions = document.querySelectorAll<HTMLButtonElement>(
      '.send-options-menu__action'
    );
    Array.from(actions)
      .find((action) => action.textContent?.includes('Load test'))!
      .click();
    expect(prefill.mock.calls[0][0].detail.request).toEqual({ id: owner });
    expect(send).not.toHaveBeenCalled();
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
