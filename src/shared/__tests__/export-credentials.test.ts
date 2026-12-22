import { expect, it } from 'vitest';
import { exportRequest } from '../export-credentials';
import type { ApiRequest } from '../types';
it('keeps safe references, removing credential literals and OAuth state from copies', () => {
  const request: ApiRequest = {
    name: 'test',
    id: 'r',
    method: 'GET',
    url: 'https://example.test',
    auth: {
      type: 'oauth2',
      config: {
        accessToken: 'dummy-value',
        refreshToken: 'dummy-value',
        clientSecret: '{{@env.auth}}',
        tokenUrl: '{{base}}',
      },
    },
    headers: { Authorization: 'Bearer {{auth}}', Cookie: 'dummy-value' },
    params: [{ key: 'api_key', value: '{{auth:dummy-value}}', enabled: true }],
  };
  const copy = exportRequest(request);
  expect(JSON.stringify(copy)).not.toContain('dummy-value');
  expect(copy.headers).toMatchObject({ Authorization: 'Bearer {{auth}}' });
  expect(copy.auth?.config).toEqual({
    clientSecret: '{{@env.auth}}',
    tokenUrl: '{{base}}',
  });
  expect(request.auth?.config.accessToken).toBe('dummy-value');
});
