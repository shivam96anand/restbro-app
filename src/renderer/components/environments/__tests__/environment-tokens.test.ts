/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { ApiRequest, Collection, RequestTab } from '../../../../shared/types';
import {
  clearEnvironmentTokens,
  clearGeneratedToken,
  getEnvironmentVersion,
  invalidateEnvironmentTokens,
  assertEnvironmentUnchanged,
} from '../environment-tokens';

const request = (): ApiRequest => ({
  id: 'a',
  name: 'A',
  method: 'GET',
  url: '{{host}}',
  headers: {},
  params: {},
  auth: {
    type: 'oauth2',
    config: {
      clientId: '{{client}}',
      clientSecret: '{{secret}}',
      tokenUrl: '{{issuer}}',
      accessToken: 'dummy',
      refreshToken: 'dummy-refresh',
      expiresAt: '2099-01-01',
    },
  },
});

describe('environment token invalidation', () => {
  it('clears generated credentials while preserving OAuth setup and request fields', () => {
    const original = request();
    const cleared = clearGeneratedToken(original)!;
    expect(cleared.auth?.config).toEqual({
      clientId: '{{client}}',
      clientSecret: '{{secret}}',
      tokenUrl: '{{issuer}}',
    });
    expect(cleared.url).toBe('{{host}}');
    expect(original.auth?.config.accessToken).toBe('dummy');
    const basic = {
      ...original,
      auth: {
        type: 'basic' as const,
        config: { username: 'name', password: 'dummy' },
      },
    };
    expect(clearGeneratedToken(basic)).toBe(basic);
  });

  it('clears nested saved requests, background tabs, and REST drafts behind SOAP', () => {
    const collections = [
      { children: [{ request: request() }] },
    ] as Collection[];
    const tabs = [
      { id: 'tab-a', request: request(), restDraft: request() },
      {
        id: 'tab-b',
        requestMode: 'soap',
        request: { ...request(), auth: undefined },
        restDraft: request(),
      },
    ] as RequestTab[];
    clearEnvironmentTokens(collections, tabs);
    expect(
      collections[0].children![0].request?.auth?.config.accessToken
    ).toBeUndefined();
    expect(tabs[0].request.auth?.config.refreshToken).toBeUndefined();
    expect(tabs[1].restDraft?.auth?.config.accessToken).toBeUndefined();
  });

  it('rejects pending work even after switching back to the original environment', () => {
    const version = getEnvironmentVersion();
    invalidateEnvironmentTokens();
    invalidateEnvironmentTokens();
    expect(() => assertEnvironmentUnchanged(version)).toThrow(
      'Environment changed'
    );
    expect(() =>
      assertEnvironmentUnchanged(getEnvironmentVersion())
    ).not.toThrow();
  });
});
