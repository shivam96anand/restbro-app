import { dialog } from 'electron';
import { expect, it, vi } from 'vitest';
import { confirmTarget } from '../environment-protection';
import type {
  Environment,
  ApiRequest,
  LoadTestConfig,
} from '../../../shared/types';
vi.mock('electron', () => ({
  dialog: { showMessageBox: vi.fn(async () => ({ response: 0 })) },
}));
const env: Environment = {
  id: 'p',
  name: 'Prod',
  variables: {},
  protection: 'confirm',
};
const request: ApiRequest = {
  id: 'r',
  name: 'request',
  url: 'https://example.test/private?q=sensitive',
  method: 'POST',
  headers: {},
};
it('confirms writes and load tests against only the resolved origin, cancelling by default', async () => {
  await expect(confirmTarget(env, request, request.url)).rejects.toThrow(
    /cancelled/
  );
  expect(
    JSON.stringify(vi.mocked(dialog.showMessageBox).mock.calls)
  ).not.toContain('sensitive');
  await expect(
    confirmTarget(env, { ...request, method: 'GET' }, request.url, {
      rpm: 10,
      durationSec: 60,
    } as LoadTestConfig)
  ).rejects.toThrow(/cancelled/);
  expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
});
it('blocks read-only writes and lets ordinary reads through', async () => {
  await expect(
    confirmTarget({ ...env, protection: 'readonly' }, request, request.url)
  ).rejects.toThrow(/blocked/);
  await expect(
    confirmTarget(env, { ...request, method: 'GET' }, request.url)
  ).resolves.toBeUndefined();
});
