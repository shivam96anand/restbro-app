/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { ResponseManager } from '../response-manager';

vi.mock('../response-viewer/ResponseViewer', () => ({
  ResponseViewer: vi.fn(),
}));

it('shows a pending send only in its originating tab and mode across navigation and completion', () => {
  const manager = Object.create(ResponseManager.prototype) as ResponseManager;
  let visible = '';
  Object.assign(manager, {
    pendingRequests: new Map(),
    viewer: {
      suspendPrettyView: vi.fn(),
      setLargeJsonPrettySelection: vi.fn(),
      setMonacoViewStateSelection: vi.fn(),
    },
    persistCurrentResponseViewState: vi.fn(),
    clearResponse: () => {
      visible = 'empty';
    },
    hideLoadingState: vi.fn(),
    showLoadingState: (time: number) => {
      visible = 'sending since ' + time;
    },
    displayResponse: (response: { body: string }) => {
      visible = response.body;
    },
    handleRequestCancelled: () => {
      visible = 'cancelled';
    },
  });
  manager['listenToResponses']();
  manager['listenToTabChanges']();
  const emit = (type: string, detail: unknown) =>
    document.dispatchEvent(new CustomEvent(type, { detail }));
  const tab = (id: string, mode: string) =>
    emit('tab-changed', {
      activeTab: {
        id,
        request: { id },
        requestMode: mode,
        response: { body: mode },
      },
    });
  const mode = (requestMode: string) =>
    emit('mode-response-restored', {
      requestId: 'owner',
      requestMode,
      response: { body: requestMode },
    });

  for (const outcome of [
    'response-received',
    'request-failed',
    'request-cancelled',
  ]) {
    tab('owner', 'rest');
    emit('request-sending', {
      requestId: 'owner',
      requestMode: 'rest',
      timestamp: 123,
    });
    expect(visible).toBe('sending since 123');
    mode('soap');
    expect(visible).toBe('soap');
    mode('rest');
    expect(visible).toBe('sending since 123');
    tab('other', 'rest');
    expect(visible).toBe('rest');
    tab('owner', 'soap');
    expect(visible).toBe('soap');
    emit(outcome, {
      requestId: 'owner',
      request: { id: 'owner' },
      requestMode: 'rest',
      response: { body: 'late rest' },
    });
    expect(visible).toBe('soap');
    mode('rest');
    expect(visible).toBe('rest');
  }
});
