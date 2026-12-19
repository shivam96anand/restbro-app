import { parsePfxIdentity } from './pfx-identity';
import { safeStorage } from 'electron';
import { X509Certificate, createPrivateKey, randomUUID } from 'crypto';
import { isIP } from 'net';
import { createSecureContext } from 'tls';
import type {
  CertificateSummary,
  ClientCertificateSummary,
  ClientCertificateImport,
} from '../../shared/types';
import { parseKeystoreJks, parseTruststoreJks } from './jks-parser';

export interface CertificateStore {
  useSystemRoots: boolean;
  authorities: (CertificateSummary & { pem: string })[];
  clients: (ClientCertificateSummary & { sealed: string })[];
}

export const emptyCertificates: CertificateStore = {
  useSystemRoots: true,
  authorities: [],
  clients: [],
};

// A malformed entry in a backup must not block access to the settings
// panel or disable verification for otherwise unrelated requests.
export function restoreCertificates(
  value: Partial<CertificateStore> | null
): CertificateStore {
  const valid = (item: CertificateSummary) =>
    item &&
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    typeof item.fingerprint === 'string';
  const authorities = Array.isArray(value?.authorities)
    ? value.authorities.filter((item) => {
        try {
          if (!valid(item) || typeof item.pem !== 'string') return false;
          const cert = new X509Certificate(item.pem);
          return (
            cert.ca &&
            cert.fingerprint256 === item.fingerprint &&
            item.pem === cert.toString()
          );
        } catch {
          return false;
        }
      })
    : [];
  const clients = Array.isArray(value?.clients)
    ? value.clients.filter(
        (item) =>
          valid(item) &&
          typeof item.host === 'string' &&
          Number.isInteger(item.port) &&
          ['pem', 'pfx', 'jks'].includes(item.format) &&
          typeof item.sealed === 'string'
      )
    : [];
  return {
    useSystemRoots: value?.useSystemRoots !== false,
    authorities,
    clients,
  };
}

export class CertificateError extends Error {}

function describe(cert: X509Certificate): CertificateSummary {
  return {
    id: randomUUID(),
    name:
      cert.subject
        .split('\n')
        .find((s) => s.startsWith('CN='))
        ?.slice(3) ||
      cert.subject ||
      'Certificate',
    fingerprint: cert.fingerprint256,
    expiresAt: new Date(cert.validTo).toISOString(),
  };
}

export function importAuthorities(
  bytes: Buffer,
  jks: boolean,
  password?: string
): CertificateStore['authorities'] {
  try {
    if (jks && !password) throw new CertificateError('Enter the JKS password.');
    const text = jks
      ? parseTruststoreJks(bytes.toString('base64'), password!).ca || ''
      : bytes.toString();
    const blocks = text.match(
      /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
    );
    if (jks && !blocks) throw new Error();
    if (
      blocks &&
      (blocks.length !== text.split('-----BEGIN CERTIFICATE-----').length - 1 ||
        text.includes('PRIVATE KEY-----'))
    )
      throw new Error();
    const certs = (blocks || [bytes]).map(
      (value) => new X509Certificate(value)
    );
    return certs.map((cert) => {
      if (!cert.ca)
        throw new CertificateError(
          'Choose a CA certificate issued for signing certificates.'
        );
      return { ...describe(cert), pem: cert.toString() };
    });
  } catch (error) {
    if (error instanceof CertificateError) throw error;
    throw new CertificateError(
      'Unable to read this CA. Check the certificate format and JKS password.'
    );
  }
}

export function normalizeHost(value: string): string {
  const host = value.trim().replace(/^\[([^\]]+)\]$/, '$1');
  if (isIP(host) === 6)
    return new URL('https://[' + host + ']').hostname.slice(1, -1);
  try {
    if (!host || /[\\/?#@:%\s*[\]]/.test(host)) throw new Error();
    const name = new URL('https://' + host).hostname;
    if (!name || name.length > 253 || !/^[a-z0-9._-]+$/.test(name))
      throw new Error();
    return name;
  } catch {
    throw new CertificateError(
      'Enter one host name or IP address without a protocol, path or port.'
    );
  }
}

interface Identity {
  host: string;
  port: number;
  cert: string;
  key: string;
}

async function checkKeychain() {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === 'linux' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    throw new CertificateError(
      'Unlock the system keychain to use client certificates.'
    );
  }
}

export async function importIdentity(
  input: ClientCertificateImport,
  bytes: Buffer,
  key?: Buffer
): Promise<CertificateStore['clients'][number]> {
  const { port, format, passphrase } = input;
  const host = normalizeHost(input.host);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new CertificateError('Enter a port from 1 to 65535.');
  let identity: Identity;
  let summary: CertificateSummary;
  try {
    let pair: { cert?: string; key?: string };
    if (format === 'pfx') pair = parsePfxIdentity(bytes, passphrase);
    else if (format === 'pem')
      pair = { cert: bytes.toString(), key: key?.toString() };
    else if (format === 'jks' && passphrase)
      pair = parseKeystoreJks(bytes.toString('base64'), passphrase);
    else throw new Error();
    if (
      !pair.cert ||
      !pair.key ||
      pair.key.match(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g)?.length !== 1
    )
      throw new Error();

    // Store only the selected identity under OS encryption. Discard the
    // original container, password and any unrelated certificates.
    const privateKey = createPrivateKey({
      key: pair.key,
      passphrase: format === 'pem' ? passphrase : undefined,
    });
    const cert = new X509Certificate(pair.cert);
    if (!cert.checkPrivateKey(privateKey)) throw new Error();
    identity = {
      host,
      port,
      cert: pair.cert,
      key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    };
    createSecureContext({ cert: identity.cert, key: identity.key });
    summary = describe(cert);
  } catch {
    throw new CertificateError(
      'Cannot load client certificate. Check the password and provide one matching certificate and private key.'
    );
  }
  await checkKeychain();
  const encrypted = await safeStorage.encryptStringAsync(
    JSON.stringify(identity)
  );
  return {
    ...summary,
    host,
    port,
    format,
    sealed: encrypted.toString('base64'),
  };
}

export async function openIdentity(
  client: CertificateStore['clients'][number]
) {
  try {
    await checkKeychain();
    const { result } = await safeStorage.decryptStringAsync(
      Buffer.from(client.sealed, 'base64')
    );
    const identity: Identity = JSON.parse(result);
    if (identity.host !== client.host || identity.port !== client.port)
      throw new Error();
    return { cert: identity.cert, key: identity.key };
  } catch {
    throw Object.assign(
      new Error(
        'Client certificate unavailable. Unlock the system keychain or reimport the certificate in Security & Certificates.'
      ),
      { code: 'ERR_TLS_CLIENT_CERT_UNAVAILABLE' }
    );
  }
}
