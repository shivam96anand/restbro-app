import type { PeerCertificate } from 'tls';

const clientCodes = new Set([
  'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED',
  'ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE',
  'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
  'ERR_SSL_CLIENT_AUTH_CERT_NEEDED',
  'ERR_TLS_CLIENT_CERT_UNAVAILABLE',
]);

const issuerCodes = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'INVALID_CA',
]);

export function certificateIssue(code?: string) {
  if (!code) return;
  if (clientCodes.has(code))
    return {
      title: 'Client Certificate Required or Unavailable',
      details:
        'The client certificate could not be loaded or the server rejected the client identity.',
      suggestions: [
        'Check the host, port, validity and private key under Settings → Security & Certificates.',
        'Unlock the system keychain or reimport the client certificate.',
      ],
    };
  if (issuerCodes.has(code))
    return {
      title: 'Untrusted Certificate Chain',
      details:
        'Restbro could not verify the certificate chain against its trusted issuers. The TLS handshake failed before the HTTP request was sent.',
      suggestions: [
        'Check that the server sends its intermediate certificates and verify the issuer with the API provider.',
        'If a proxy inspects HTTPS traffic, ask your administrator for its CA. Check system trust or import the verified CA in Settings → Security & Certificates.',
      ],
    };
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID')
    return {
      title: 'TLS/SSL Error',
      details: 'The certificate does not cover the requested host.',
      suggestions: [
        'Check the host name in the URL and the names covered by the server certificate.',
      ],
    };
  if (code === 'CERT_HAS_EXPIRED' || code === 'CERT_NOT_YET_VALID')
    return {
      title:
        code === 'CERT_HAS_EXPIRED'
          ? 'SSL Certificate Expired'
          : 'Certificate Not Yet Valid',
      details:
        'The current time is outside the validity period of a certificate in the chain.',
      suggestions: [
        'Check the system clock and ask the provider to check certificate validity.',
      ],
    };
  if (
    code.startsWith('ERR_TLS_') ||
    code.startsWith('CERT_') ||
    code === 'INVALID_PURPOSE'
  )
    return {
      title: 'TLS/SSL Error',
      details: 'The TLS handshake failed.',
      suggestions: [
        'Check the server TLS configuration and review Settings → Security & Certificates.',
      ],
    };
}

export function certificateDiagnostic(
  error: { code: string; cert?: PeerCertificate; proxyHost?: string },
  url: string
) {
  const issue = certificateIssue(error.code);
  if (!issue) return;
  let target: URL | undefined;
  try {
    target = new URL(url);
  } catch {
    /* No resolved host. */
  }
  const cert = error.cert;
  // Diagnostics survive in history. Do not include raw errors, credentials,
  // URL paths/queries, or the recursive issuerCertificate chain.
  return {
    error: 'Network Error',
    message: issue.title,
    code: error.code,
    url: target?.origin,
    details: issue.details,
    suggestions: issue.suggestions,
    certificate: {
      host: error.proxyHost || target?.host,
      peer: error.proxyHost ? 'HTTPS proxy' : 'Server',
      issuer: cert?.issuer?.CN,
      subject: cert?.subject?.CN,
      fingerprint: cert?.fingerprint256,
      validFrom: cert?.valid_from,
      expiresAt: cert?.valid_to,
    },
    timestamp: new Date().toISOString(),
  };
}
