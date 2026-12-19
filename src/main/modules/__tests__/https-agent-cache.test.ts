import { cert, key } from './test-certificate';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { X509Certificate, randomBytes } from 'crypto';
import { createSecureContext, rootCertificates } from 'tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearHttpsAgentCache,
  getPublicTlsOptions,
  getRequestTlsOptions,
  trustCounts,
} from '../https-agent-cache';
import {
  emptyCertificates,
  importAuthorities,
  importIdentity,
  normalizeHost,
  openIdentity,
  restoreCertificates,
} from '../certificate-store';
import { storeManager } from '../store-manager';
import { safeStorage } from 'electron';

vi.mock('tls', async (original) => {
  const tls = await original<typeof import('tls')>();
  return {
    ...tls,
    createSecureContext: vi.fn(tls.createSecureContext),
    getCACertificates: (type: string) =>
      type === 'system' ? [cert.toString()] : tls.getCACertificates('extra'),
  };
});

vi.mock('electron', async () => ({
  ...(await import('../../../__mocks__/electron')),
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: vi.fn(async () => randomBytes(64)),
    decryptStringAsync: vi.fn(),
  },
}));
vi.mock('../store-manager', () => ({
  storeManager: { getCertificateStore: vi.fn() },
}));

const input = {
  host: 'LOCALHOST',
  port: 443,
  fileId: 'unused',
  format: 'pem' as const,
};
const original = { url: 'https://localhost' };
const state = vi.mocked(storeManager.getCertificateStore);
state.mockReturnValue(emptyCertificates);

afterEach(() => {
  state.mockReturnValue(emptyCertificates);
  clearHttpsAgentCache();
  vi.clearAllMocks();
});

describe('TLS settings', () => {
  it('uses verified public and system trust by default and separates exceptions', async () => {
    expect(trustCounts().publicRootCount).toEqual(rootCertificates.length);
    expect(trustCounts().systemRootCount).toBe(1);
    expect(emptyCertificates.useSystemRoots).toBe(true);
    const { agent } = await getRequestTlsOptions(original);
    const initial = vi.mocked(createSecureContext).mock.calls.at(-1)?.[0]?.ca;
    expect(initial).toContain(cert.toString());
    expect(initial).toContain(rootCertificates[0]);
    expect(agent.options.secureContext).toBe(
      getPublicTlsOptions().secureContext
    );
    expect(agent.options.rejectUnauthorized).toBe(true);
    expect((await getRequestTlsOptions(original)).agent).toBe(agent);
    const insecure = await getRequestTlsOptions({
      ...original,
      allowInsecureTls: true,
    });
    expect(insecure.agent).not.toBe(agent);
    expect(insecure.agent.options.rejectUnauthorized).toBe(false);
    const soap = await getRequestTlsOptions({
      ...original,
      soapCerts: {
        mode: 'pem',
        caCert: { source: 'text', content: rootCertificates[0] },
      },
    });
    expect(soap.agent.options.secureContext).not.toBe(
      agent.options.secureContext
    );
    expect(soap.agent.options.rejectUnauthorized).toBe(true);
    state.mockReturnValue({ ...emptyCertificates, useSystemRoots: false });
    expect((await getRequestTlsOptions(original)).agent).not.toBe(agent);
    const publicOnly = vi
      .mocked(createSecureContext)
      .mock.calls.at(-1)?.[0]?.ca;
    expect(publicOnly).not.toContain(cert.toString());
    expect(publicOnly).toContain(rootCertificates[0]);
  });

  it('normalizes DER and PEM chains, rejects malformed input and key material', () => {
    const [a, b] = importAuthorities(
      Buffer.from(rootCertificates.slice(0, 2).join('\n')),
      false
    );
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(
      importAuthorities(new X509Certificate(a.pem).raw, false)[0].fingerprint
    ).toBe(a.fingerprint);
    expect(() => importAuthorities(Buffer.from('broken'), false)).toThrow();
    expect(() =>
      importAuthorities(Buffer.concat([key, cert]), false)
    ).toThrow();
    expect(() =>
      importAuthorities(Buffer.from('broken'), true, 'synthetic')
    ).toThrow();
  });

  it('recovers from incomplete certificate records in older backups', () => {
    const partial = JSON.parse(
      '{"useSystemRoots":false,"authorities":[null,{"pem":"invalid"}],"clients":[{}]}'
    );
    expect(restoreCertificates(partial)).toEqual({
      ...emptyCertificates,
      useSystemRoots: false,
    });
    expect(restoreCertificates(null)).toEqual(emptyCertificates);
  });

  it('only opens encrypted identities for the exact destination, once per agent', async () => {
    const client = await importIdentity(input, cert, key);
    expect(client.host).toBe('localhost');
    expect(JSON.stringify(client)).not.toContain('PRIVATE KEY');
    state.mockReturnValue({ ...emptyCertificates, clients: [client] });
    const elsewhere = await getRequestTlsOptions(
      original,
      new URL('https://foo.localhost/')
    );
    const otherPort = await getRequestTlsOptions(
      original,
      new URL('https://localhost:444/')
    );
    expect(elsewhere.agent).toBe(otherPort.agent);
    expect(safeStorage.decryptStringAsync).not.toHaveBeenCalled();
    const result = vi.mocked(safeStorage.encryptStringAsync).mock.calls[0][0];
    vi.mocked(safeStorage.decryptStringAsync).mockResolvedValue({
      result,
      shouldReEncrypt: false,
    });
    const { agent } = await getRequestTlsOptions(original);
    expect(agent.options.secureContext).not.toBe(
      getPublicTlsOptions().secureContext
    );
    expect((await getRequestTlsOptions(original)).agent).toBe(agent);
    expect(safeStorage.decryptStringAsync).toHaveBeenCalledTimes(1);
    await expect(
      openIdentity({ ...client, host: 'other.example' })
    ).rejects.toThrow('Client certificate unavailable');
  });

  it('accepts password-protected P12 and JKS identities and rejects incorrect passwords', async () => {
    const pfx = execFileSync(
      'openssl',
      ['pkcs12', '-export', '-passout', 'pass:synthetic'],
      { input: Buffer.concat([key, cert]) }
    );
    const p12 = await importIdentity(
      { ...input, format: 'pfx', passphrase: 'synthetic' },
      pfx
    );
    expect(p12.fingerprint).toEqual(new X509Certificate(cert).fingerprint256);
    await expect(
      importIdentity({ ...input, format: 'pfx', passphrase: 'wrong' }, pfx)
    ).rejects.toThrow('Cannot load');
    const jks = readFileSync(
      require.resolve('jks-js/examples/assets/keystore.jks')
    );
    const client = await importIdentity(
      { ...input, format: 'jks', passphrase: 'password' },
      jks
    );
    expect(client.fingerprint).toMatch(/^[A-F0-9:]{95}$/);
    await expect(
      importIdentity({ ...input, format: 'jks', passphrase: 'wrong' }, jks)
    ).rejects.toThrow('Cannot load');
  });

  it('rejects invalid key pairs or unavailable secure storage', async () => {
    await expect(importIdentity(input, cert, cert)).rejects.toThrow(
      'Cannot load'
    );
    vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValueOnce(
      false
    );
    await expect(importIdentity(input, cert, key)).rejects.toThrow('keychain');
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
  });
  it('normalizes exact hosts including IPv6 and rejects URLs and wildcards', () => {
    expect(normalizeHost('[::1]')).toBe('::1');
    expect(normalizeHost('example.COM')).toBe('example.com');
    for (const host of [
      '*.test',
      'https://api.example',
      'test:123',
      'user@test',
      'foo/bar',
    ])
      expect(() => normalizeHost(host)).toThrow();
  });
});
