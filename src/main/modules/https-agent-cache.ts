import * as https from 'https';
import { createHash } from 'crypto';
import {
  createSecureContext,
  getCACertificates,
  rootCertificates,
  type SecureContext,
} from 'tls';
import type { ApiRequest } from '../../shared/types';
import { parseKeystoreJks, parseTruststoreJks } from './jks-parser';
import { parsePfxIdentity } from './pfx-identity';
import { openIdentity, type CertificateStore } from './certificate-store';
import { storeManager } from './store-manager';

const agents = new Map<string, https.Agent>();
let current: CertificateStore | undefined;
let roots: string[] = [];
let publicContext: SecureContext | undefined;
let systemRoots: string[] | undefined;

function systemCertificates() {
  return (systemRoots ??= getCACertificates('system'));
}

export function trustCounts() {
  return {
    systemRootCount: systemCertificates().length,
    publicRootCount: rootCertificates.length,
  };
}

function trust() {
  const store = storeManager.getCertificateStore();
  // Immutable snapshots also change when an older backup is restored.
  if (store !== current) {
    clearHttpsAgentCache();
    roots = [
      ...new Set([
        ...rootCertificates,
        ...getCACertificates('extra'),
        ...(store.useSystemRoots ? systemCertificates() : []),
        ...store.authorities.map((c) => c.pem),
      ]),
    ];
    current = store;
  }
  return store;
}

/** Only the server trust policy is shared with an HTTPS proxy. */
export function getPublicTlsOptions(): {
  secureContext: SecureContext;
  rejectUnauthorized: true;
} {
  trust();
  publicContext ??= createSecureContext({ ca: roots });
  return { secureContext: publicContext, rejectUnauthorized: true };
}

function soapOptions(sc: ApiRequest['soapCerts']): https.AgentOptions {
  const options: https.AgentOptions = {};
  if (!sc) return options;
  if (!sc.mode || sc.mode === 'jks') {
    if (sc.keystoreJks && sc.keystorePassword) {
      Object.assign(
        options,
        parseKeystoreJks(sc.keystoreJks, sc.keystorePassword)
      );
    }
    if (sc.truststoreJks && sc.truststorePassword) {
      options.ca = parseTruststoreJks(
        sc.truststoreJks,
        sc.truststorePassword
      ).ca;
    }
  } else {
    if (sc.clientCert?.content) options.cert = sc.clientCert.content;
    if (sc.clientKey?.content) options.key = sc.clientKey.content;
    if (sc.caCert?.content) options.ca = sc.caCert.content;
    if (sc.pfx?.content)
      Object.assign(
        options,
        parsePfxIdentity(Buffer.from(sc.pfx.content, 'base64'), sc.passphrase)
      );
    else if (sc.passphrase) options.passphrase = sc.passphrase;
  }
  return options;
}

/** Isolate pools and TLS session tickets by trust, identity, and verification
 * mode. Resolve credentials only after the destination URL is known. */
export async function getRequestTlsOptions(
  request: Pick<ApiRequest, 'url' | 'soapCerts' | 'allowInsecureTls'>,
  target = new URL(request.url)
): Promise<{ agent: https.Agent }> {
  const store = trust();
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const port = Number(target.port || 443);
  const client = store.clients.find((c) => c.host === host && c.port === port);
  const insecure = request.allowInsecureTls === true;
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        request.soapCerts,
        client && [client.id, host, port],
        insecure,
      ])
    )
    .digest('hex');
  const cached = agents.get(key);
  if (cached) return { agent: cached };

  const options = soapOptions(request.soapCerts);
  const localIdentity = options.cert || options.key;
  if (client && !localIdentity) {
    Object.assign(options, await openIdentity(client));
    if (store !== storeManager.getCertificateStore())
      return getRequestTlsOptions(request, target);
    const opened = agents.get(key);
    if (opened) return { agent: opened };
  }
  // An explicit request truststore remains exclusive. When only an identity
  // is supplied it should still trust the standard roots and configured CAs.
  const context =
    options.ca || localIdentity || client
      ? createSecureContext({ ...options, ca: options.ca || roots })
      : getPublicTlsOptions().secureContext;
  const agent = new https.Agent({
    keepAlive: !insecure,
    ...(insecure && { maxCachedSessions: 0 }),
    timeout: 5000,
    secureContext: context,
    rejectUnauthorized: !insecure,
  });
  agents.set(key, agent);
  return { agent };
}

export function clearHttpsAgentCache(): void {
  for (const agent of agents.values()) agent.destroy();
  agents.clear();
  current = undefined;
  roots = [];
  publicContext = undefined;
}
