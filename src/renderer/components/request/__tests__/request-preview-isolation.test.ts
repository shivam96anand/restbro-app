/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestDataManager } from '../request-data-manager';
import { ApiRequest } from '../../../../shared/types';

describe('request preview isolation', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits to generate code until the preview is opened, then uses the latest body', async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div id="curl-section"><textarea id="curl-command-output"></textarea></div>';
    const getVariableContext = vi.fn().mockResolvedValue({
      activeEnvironment: {
        variables: { host: 'api.example', value: 'environment' },
      },
      globals: { variables: { scope: 'global', route: 'global' } },
      folderVars: { route: 'folder', value: 'folder' },
    });
    Object.assign(window, { restbro: { store: { getVariableContext } } });
    const manager = new RequestDataManager(vi.fn());
    manager.setupCurlTab();
    manager.setCurrentRequest({
      id: 'test',
      method: 'POST',
      name: 'Test',
      url: 'https://{{host}}/{{route}}/{{scope}}/{{value}}',
      collectionId: 'folder-id',
      variables: { scope: 'local' },
      headers: {},
    });
    for (const content of ['a', 'ab', 'abc']) {
      manager.updateCurrentRequest({ body: { type: 'raw', content } });
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(getVariableContext).not.toHaveBeenCalled();
    document.getElementById('curl-section')!.classList.add('active');
    document.dispatchEvent(
      new CustomEvent('active-details-tab-changed', {
        detail: { activeDetailsTab: 'curl' },
      })
    );
    await vi.runAllTimersAsync();
    expect(getVariableContext).toHaveBeenCalledTimes(1);
    expect(getVariableContext).toHaveBeenCalledWith('folder-id');
    expect(document.querySelector('textarea')!.value).toContain(
      'https://api.example/folder/local/environment'
    );
    expect(document.querySelector('textarea')!.value).toContain('abc');
  });

  it.each(['switch', 'close', 'edit'])(
    'does not display an old cURL result after %s',
    async (action) => {
      vi.useFakeTimers();
      document.body.innerHTML =
        '<textarea id="curl-command-output"></textarea>';
      const manager = new RequestDataManager(vi.fn());
      const request: ApiRequest = {
        id: 'A',
        name: 'A',
        method: 'GET',
        url: 'https://example.invalid/A',
        headers: {},
      };
      manager.setCurrentRequest(request);
      let complete!: (value: string) => void;
      const pending = new Promise<string>((resolve) => {
        complete = resolve;
      });
      vi.spyOn(
        manager as unknown as { buildCurlForCurrentRequest(): Promise<string> },
        'buildCurlForCurrentRequest'
      ).mockReturnValue(pending);
      const render = manager['renderCurlPreview']();
      if (action === 'switch')
        manager.setCurrentRequest({ ...request, id: 'B' });
      if (action === 'close') manager.setCurrentRequest(null);
      if (action === 'edit')
        manager.updateCurrentRequest({ url: 'https://example.invalid/new' });
      complete('old preview for A');
      await render;
      expect(
        (document.getElementById('curl-command-output') as HTMLTextAreaElement)
          .value
      ).toBe('');
    }
  );
});
