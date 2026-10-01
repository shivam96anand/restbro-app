/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { RequestDataManager } from '../request-data-manager';
import { invalidateEnvironmentTokens } from '../../environments/environment-tokens';
import { ApiRequest, ApiResponse } from '../../../../shared/types';

const request: ApiRequest = {
  id: 'a',
  name: 'A',
  method: 'GET',
  url: 'https://example.invalid',
  headers: {},
  auth: {
    type: 'oauth2',
    config: {
      clientId: 'example',
      accessToken: 'dummy-old',
      refreshToken: 'dummy-refresh',
    },
  },
};

describe('environment changes during sends', () => {
  it('does not restore old credentials into history when an in-flight response arrives', async () => {
    const manager = new RequestDataManager(vi.fn());
    manager.setCurrentRequest(request);
    let finish!: (response: Partial<ApiResponse>) => void;
    Object.assign(window, {
      restbro: {
        request: {
          send: vi.fn(
            () =>
              new Promise((resolve) => {
                finish = resolve;
              })
          ),
        },
      },
    });
    let completed: ApiRequest | undefined;
    const listener = (event: Event) => {
      completed = (event as CustomEvent).detail.request;
    };
    document.addEventListener('response-received', listener);
    const send = manager['sendRequest']();
    invalidateEnvironmentTokens();
    finish({ status: 200, body: 'ok' });
    await send;
    document.removeEventListener('response-received', listener);
    expect(completed?.auth?.config).toEqual({ clientId: 'example' });
    expect(request.auth?.config.accessToken).toBe('dummy-old');
  });

  it('reports an environment-change error and finishes loading if token work is interrupted', async () => {
    const onError = vi.fn();
    const manager = new RequestDataManager(onError);
    manager.setCurrentRequest(request);
    Object.assign(window, {
      restbro: {
        request: {
          send: vi
            .fn()
            .mockRejectedValue(new Error('Environment changed. Send again.')),
        },
      },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await manager['sendRequest']();
    log.mockRestore();
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining('Environment changed')
    );
    expect(manager['sendingRequestIds'].size).toBe(0);
  });
});
