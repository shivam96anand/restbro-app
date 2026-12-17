import { readFileSync } from 'fs';
import { rootCertificates } from 'tls';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../../shared/types';
import {
  clearHttpsAgentCache,
  getRequestTlsOptions,
} from '../https-agent-cache';

vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  readFileSync: vi.fn(),
}));

const request: ApiRequest = {
  id: 'test',
  name: 'test',
  method: 'POST',
  url: 'https://example.test',
  headers: {},
};

describe('request TLS trust', () => {
  beforeEach(() => {
    vi.stubGlobal('process', {
      ...process,
      versions: { ...process.versions, node: '18.16.1', electron: '26.6.10' },
      env: {},
      execArgv: [],
    });
    vi.mocked(readFileSync).mockReturnValue(
      Buffer.from(rootCertificates.join('\n'))
    );
  });

  afterEach(() => {
    clearHttpsAgentCache();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('loads the public roots once without overriding verification or the proxy agent', () => {
    const tls = getRequestTlsOptions(request);
    expect(tls.secureContext).toBeDefined();
    expect(Object.keys(tls)).toEqual(['secureContext']);
    expect(getRequestTlsOptions(request).secureContext).toBe(tls.secureContext);
    expect(readFileSync).toHaveBeenCalledWith(
      expect.stringMatching(/public-roots\.pem$/)
    );
    expect(readFileSync).toHaveBeenCalledTimes(1);
  });

  it('retains verified Node defaults when a development build lacks the asset', () => {
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('missing asset'), { code: 'ENOENT' });
    });
    expect(getRequestTlsOptions(request)).toEqual({});
    expect(getRequestTlsOptions(request)).toEqual({});
    expect(readFileSync).toHaveBeenCalledTimes(1);
  });

  it('keeps a request truststore separate from the public context', () => {
    const tls = getRequestTlsOptions({
      ...request,
      soapCerts: {
        mode: 'pem',
        caCert: { source: 'text', content: rootCertificates[0] },
      },
    });
    expect(tls.agent?.options.ca).toBe(rootCertificates[0]);
    expect(tls.agent?.options.rejectUnauthorized).not.toBe(false);
    expect(tls.secureContext).toBeUndefined();
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it('honors operator configured trust roots', () => {
    process.env.NODE_EXTRA_CA_CERTS = '/test/example.pem';
    expect(getRequestTlsOptions(request)).toEqual({});
    expect(readFileSync).not.toHaveBeenCalled();
  });
});
