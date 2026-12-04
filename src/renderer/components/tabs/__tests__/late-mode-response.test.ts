/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import type {
  ApiRequest,
  ApiResponse,
  RequestMode,
} from '../../../../shared/types';
import { RequestDataManager } from '../../request/request-data-manager';
import { TabsManager } from '../../tabs-manager';

it('delivers a pending send to its original tab and protocol after a mode change', async () => {
  const tabs = new TabsManager();
  tabs.initialize();
  const data = new RequestDataManager(vi.fn());
  let finish!: (value: ApiResponse) => void;
  Object.assign(window, {
    restbro: {
      request: {
        send: () =>
          new Promise<ApiResponse>((resolve) => {
            finish = resolve;
          }),
      },
    },
  });
  const request: ApiRequest = {
    id: 'inventory',
    name: 'Inventory',
    method: 'POST',
    url: 'https://example.invalid',
    headers: {},
  };
  const makeResponse = (body: string, timestamp: number): ApiResponse => ({
    status: 200,
    statusText: 'OK',
    body,
    headers: {},
    time: 1,
    size: body.length,
    timestamp,
  });
  const switchMode = (requestMode: RequestMode) => {
    data.setRequestMode(requestMode);
    document.dispatchEvent(
      new CustomEvent('request-mode-switched', {
        detail: { request, requestMode },
      })
    );
  };
  for (const sentMode of ['rest', 'soap'] as const) {
    const destination = sentMode === 'rest' ? 'soap' : 'rest';
    const existing = makeResponse('already visible in destination', 2);
    const incoming = makeResponse('completed in background', 3);
    tabs.setTabs(
      [
        {
          id: 'owner',
          name: 'Inventory',
          request,
          isModified: false,
          requestMode: sentMode,
          response: makeResponse('previous send', 1),
          responseViewState: { monacoViewStateResponseTimestamp: 1 },
          [destination === 'soap' ? 'soapResponse' : 'restResponse']: existing,
          [destination === 'soap'
            ? 'soapResponseViewState'
            : 'restResponseViewState']: {
            monacoViewStateResponseTimestamp: 2,
          },
        },
        {
          id: 'other',
          name: 'Other',
          request: { ...request, id: 'other' },
          isModified: false,
        },
      ],
      'owner'
    );
    data.setRequestMode(sentMode);
    data.setCurrentRequest(request);
    const send = data['sendRequest']();
    switchMode(destination);
    expect(tabs.getActiveTab()?.response).toEqual(existing);
    tabs.setTabs(tabs.getTabs(), 'other');
    finish(incoming);
    await send;
    expect(tabs.getActiveTab()?.response).toBeUndefined();
    tabs.setTabs(tabs.getTabs(), 'owner');
    expect(tabs.getActiveTab()?.response).toEqual(existing);
    expect(
      tabs.getActiveTab()?.responseViewState?.monacoViewStateResponseTimestamp
    ).toBe(2);
    switchMode(sentMode);
    expect(tabs.getActiveTab()?.response).toEqual(incoming);
    expect(tabs.getActiveTab()?.responseViewState).toBeUndefined();
  }
});
