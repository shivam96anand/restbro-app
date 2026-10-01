/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { RequestManager } from '../../request-manager';
import { ApiRequest, RequestTab } from '../../../../shared/types';

vi.mock('../request-editors-manager', () => ({
  RequestEditorsManager: vi.fn(),
}));
vi.mock('../request-form-handler', () => ({ RequestFormHandler: vi.fn() }));

describe('request loading isolation', () => {
  it.each(['B', 'A', 'closed'])(
    'ignores older loads after switching to %s',
    async (destination) => {
      const manager = Object.create(RequestManager.prototype) as RequestManager;
      let current: ApiRequest | null = null;
      const loads: Array<(value: unknown) => void> = [];
      const render = vi.fn();
      Object.assign(manager, {
        requestLoadVersion: 0,
        dataManager: {
          setRequestMode: vi.fn(),
          setCurrentRequest: (request: ApiRequest | null) => {
            current = request;
          },
          getCurrentRequest: () => current,
        },
        formHandler: { showEmptyState: vi.fn() },
        clearForm: vi.fn(),
        getCachedRequestState: () => null,
        loadVariableContext: () =>
          new Promise((resolve) => {
            loads.push(resolve);
          }),
        renderRequestUI: render,
        cacheRequestState: vi.fn(),
      });
      const tab = (id: string): RequestTab => ({
        id: `tab-${id}`,
        name: id,
        isModified: false,
        request: {
          id,
          name: id,
          method: 'GET',
          url: 'https://example.invalid',
          headers: {},
          auth: { type: 'oauth2', config: { clientId: id } },
        },
      });
      const first = manager['loadRequest'](tab('A'));
      const second = manager['loadRequest'](tab('B'));
      const last =
        destination === 'A'
          ? manager['loadRequest'](tab('A'))
          : destination === 'closed'
            ? manager['loadRequest'](null)
            : second;
      const context = { globals: { variables: {} }, folderVars: {} };
      for (let i = loads.length - 1; i >= 0; i--) {
        loads[i](context);
        await Promise.resolve();
      }
      await Promise.all([first, second, last]);
      if (destination === 'closed') {
        expect(render).not.toHaveBeenCalled();
      } else {
        expect(render).toHaveBeenCalledTimes(1);
        expect(render.mock.calls[0][0].id).toBe(destination);
      }
    }
  );
});
