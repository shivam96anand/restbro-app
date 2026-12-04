import { afterEach, expect, it, vi } from 'vitest';
import {
  BACKGROUND_TEXT_THRESHOLD,
  ResponseTextClient,
} from '../response-text-client';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('sends the captured body once and releases outstanding calls when a response is replaced', async () => {
  const worker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onmessage: null as null | ((e: { data: unknown }) => void),
  };
  vi.stubGlobal(
    'Worker',
    vi.fn(() => worker)
  );
  const text = 'a'.repeat(BACKGROUND_TEXT_THRESHOLD);
  const client = new ResponseTextClient(text);
  const formatted = client.run({ type: 'pretty' });
  const search = client.run({ type: 'search', query: 'tail' });
  expect(
    worker.postMessage.mock.calls.map(([message]) => message.command)
  ).toEqual([
    { type: 'init', text },
    { type: 'pretty' },
    { type: 'search', query: 'tail' },
  ]);
  const answer = worker.onmessage!;
  client.dispose();
  answer({ data: { id: 1, result: 'obsolete' } });
  expect(await formatted).toBeUndefined();
  expect(await search).toBeUndefined();
  expect(worker.terminate).toHaveBeenCalledOnce();
});
