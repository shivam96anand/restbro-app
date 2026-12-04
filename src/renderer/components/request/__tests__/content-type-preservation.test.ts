/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequest } from '../../../../shared/types';

vi.mock('../MonacoJsonEditor', () => ({
  MonacoJsonEditor: function (options: {
    value: string;
    onChange: (value: string) => void;
  }) {
    let value = options.value;
    return {
      setValue: (next: string) => {
        value = next;
        options.onChange(next);
      },
      getValue: () => value,
      getEditor: () => ({ setPosition: vi.fn() }),
      format: () =>
        options.onChange(JSON.stringify(JSON.parse(value), null, 2)),
      focus: vi.fn(),
      dispose: vi.fn(),
      setFontSize: vi.fn(),
    };
  },
}));
vi.mock('../MonacoXmlEditor', () => ({ MonacoXmlEditor: vi.fn() }));
vi.mock('../variable-helper', () => ({
  addVariableTooltips: vi.fn(),
  addVariableHighlighting: vi.fn(),
  detectVariables: () => [],
}));
vi.mock('../variable-autocomplete', () => ({ setupAutocomplete: vi.fn() }));

import { RequestEditorsManager } from '../request-editors-manager';
import { HeadersManager } from '../editors/HeadersManager';
import { RequestDataManager } from '../request-data-manager';

describe('request content-type preservation', () => {
  let manager: RequestEditorsManager;
  let headers: HeadersManager;
  let request: ApiRequest;
  const customType = 'application/merge-patch+json';
  const values = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>(
        '#headers-editor .value-input'
      )
    ).map((input) => input.value);
  const selectBody = (value: string) => {
    const select =
      document.querySelector<HTMLSelectElement>('#body-type-select')!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="headers-section"><button class="add-header-btn"></button><div id="headers-editor"></div></div><div id="request-body-editor-host"></div>';
    request = {
      id: 'patch',
      name: 'PATCH',
      method: 'PATCH',
      url: 'https://example.invalid',
      headers: {},
    };
    const update = (updates: Partial<ApiRequest>) => {
      request = { ...request, ...updates };
    };
    headers = new HeadersManager(document.getElementById('headers-section')!);
    headers.onUpdate((rows) => update({ headers: rows }));
    manager = Object.create(
      RequestEditorsManager.prototype
    ) as RequestEditorsManager;
    Object.assign(manager, {
      headersManager: headers,
      onRequestUpdate: update,
      isContentTypeSyncEnabled: true,
    });
    manager.setupBodyEditor();
  });

  afterEach(() => {
    manager['bodyEditor']?.destroy();
    vi.restoreAllMocks();
  });

  it.each(['Content-Type', 'content-type', 'CONTENT-TYPE'])(
    'preserves a loaded %s while editing, formatting, and removing the JSON body',
    (key) => {
      headers.loadHeaders({ [key]: customType });
      manager.loadBody({ type: 'json', content: '{"name":"before"}' });
      manager['bodyEditor']!['monacoEditor']!.setValue('{"name":"after"}');
      manager['bodyEditor']!['monacoEditor']!.format();
      expect(values()).toEqual([customType]);
      selectBody('none');
      expect(values()).toEqual([customType]);
    }
  );

  it('updates and removes an untouched automatic default when the body format changes', () => {
    selectBody('json');
    expect(values()).toEqual(['application/json']);
    selectBody('text');
    expect(values()).toEqual(['text/plain']);
    selectBody('none');
    expect(values().filter(Boolean)).toEqual([]);
  });

  it('does not rescan the headers while typing in the same body format', () => {
    const sync = vi.spyOn(headers, 'syncDefaultHeader');
    selectBody('text');
    const callsAfterFormatChange = sync.mock.calls.length;
    const textarea =
      document.querySelector<HTMLTextAreaElement>('#request-body')!;
    for (const value of ['a', 'ab', 'abc']) {
      textarea.value = value;
      textarea.dispatchEvent(new Event('input'));
    }
    expect(request.body?.content).toBe('abc');
    expect(sync).toHaveBeenCalledTimes(callsAfterFormatChange);
  });

  it.each([customType, '{{contentType}}', 'application/json'])(
    'preserves a manually edited default (%s) across format changes',
    (value) => {
      selectBody('json');
      const input = document.querySelector<HTMLInputElement>(
        '#headers-editor .value-input'
      )!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      selectBody('text');
      expect(values()).toEqual([value]);
    }
  );

  it('preserves disabled headers and duplicate user rows', () => {
    headers.loadHeaders([
      { key: 'Content-Type', value: customType, enabled: false },
      {
        key: 'content-type',
        value: 'application/vnd.example+json',
        enabled: true,
      },
    ]);
    selectBody('json');
    expect(values()).toEqual([customType, 'application/vnd.example+json']);
    expect(
      document.querySelector<HTMLInputElement>('.kv-checkbox')!.checked
    ).toBe(false);
  });

  it('does not carry automatic ownership into another loaded request', () => {
    selectBody('json');
    headers.clear();
    headers.loadHeaders({ 'Content-Type': customType });
    selectBody('text');
    expect(values()).toEqual([customType]);
  });

  it('also preserves explicit headers through the legacy editor synchronization', () => {
    headers.loadHeaders({ 'Content-Type': customType });
    manager['handleHeaderSync']({ 'Content-Type': 'application/json' });
    expect(values()).toEqual([customType]);
  });

  it.each([400, 'network failure'])(
    'sends the custom type again after %s and a body edit',
    async (outcome) => {
      selectBody('json');
      const input = document.querySelector<HTMLInputElement>(
        '#headers-editor .value-input'
      )!;
      input.value = customType;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const send = vi.fn().mockResolvedValue({ status: 200 });
      if (outcome === 400) send.mockResolvedValueOnce({ status: 400 });
      else send.mockRejectedValueOnce(new Error('synthetic network failure'));
      Object.assign(window, { restbro: { request: { send } } });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const data = new RequestDataManager(vi.fn());
      Object.assign(data, { scheduleUnifiedPreviewUpdate: vi.fn() });
      data.setCurrentRequest(request);
      await data['sendRequest']();
      manager['bodyEditor']!['monacoEditor']!.setValue('{"retry":true}');
      data.setCurrentRequest(request);
      await data['sendRequest']();
      expect(send).toHaveBeenCalledTimes(2);
      for (const [sent] of send.mock.calls) {
        expect(sent.headers).toContainEqual({
          key: 'Content-Type',
          value: customType,
          enabled: true,
        });
      }
    }
  );
});
