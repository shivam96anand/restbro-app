/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestDataManager } from '../request-data-manager';
import { ApiRequest } from '../../../../shared/types';

describe('request preview isolation', () => {
  afterEach(() => {
    vi.useRealTimers();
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
