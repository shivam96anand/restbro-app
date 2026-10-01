/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestFormHandler } from '../request-form-handler';
import { HeadersManager } from '../editors/HeadersManager';
import { ParamsManager } from '../editors/ParamsManager';
import { ApiRequest } from '../../../../shared/types';

describe('request form isolation', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([true, false])(
    'a deferred URL paste only affects its own form (switch=%s)',
    async (switchRequest) => {
      vi.useFakeTimers();
      document.body.innerHTML = '<input id="request-url">';
      const update = vi.fn();
      const handler = new RequestFormHandler(update);
      handler.setupRequestForm();
      const input = document.getElementById('request-url') as HTMLInputElement;
      input.value = 'https://example.invalid/A?a=1';
      input.dispatchEvent(new Event('paste'));
      if (switchRequest) {
        handler.clearBasicForm();
        handler.loadBasicRequestData({
          id: 'B',
          method: 'GET',
          url: 'https://example.invalid/B?b=2',
        } as ApiRequest);
      }
      await vi.runAllTimersAsync();
      if (switchRequest) {
        expect(input.value).toBe('https://example.invalid/B?b=2');
        expect(update).not.toHaveBeenCalled();
      } else {
        expect(input.value).toBe('https://example.invalid/A');
        expect(update).toHaveBeenCalledWith({
          url: 'https://example.invalid/A',
        });
      }
    }
  );

  it.each(['headers', 'params'])(
    '%s loading is silent and subsequent edits contain only B’s rows',
    (kind) => {
      const container = document.createElement('div');
      container.innerHTML = `<div id="${kind}-editor"></div><button class="add-${kind === 'headers' ? 'header' : 'param'}-btn"></button>`;
      document.body.replaceChildren(container);
      const update = vi.fn();
      const a = [{ key: 'owner', value: 'A', enabled: true }];
      const b = [{ key: 'owner', value: 'B', enabled: false }];
      if (kind === 'headers') {
        const manager = new HeadersManager(container);
        manager.onUpdate(update);
        manager.loadHeaders(a);
        manager.clear();
        manager.loadHeaders(b);
      } else {
        const manager = new ParamsManager(container);
        manager.onUpdate(update);
        manager.loadParams(a);
        manager.clear();
        manager.loadParams(b);
      }
      expect(update).not.toHaveBeenCalled();
      const input = container.querySelector('.value-input') as HTMLInputElement;
      input.value = 'edited-B';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(update).toHaveBeenLastCalledWith([
        { key: 'owner', value: 'edited-B', enabled: false },
      ]);
      expect(a).toEqual([{ key: 'owner', value: 'A', enabled: true }]);
    }
  );
});
