import { execFileSync } from 'child_process';
import { createPrivateKey, X509Certificate } from 'crypto';
import { once } from 'events';
import { Agent, createServer, get } from 'https';
import type { AddressInfo } from 'net';
import { createSecureContext } from 'tls';
import { asn1, md, pkcs12, pki } from 'node-forge';
import { describe, expect, it } from 'vitest';
import { parsePfxIdentity } from '../pfx-identity';
import { cert, key } from './test-certificate';

function encode(value: asn1.Asn1): Buffer {
  return Buffer.from(asn1.toDer(value).getBytes(), 'latin1');
}

function at(value: asn1.Asn1, ...path: number[]): asn1.Asn1 {
  return path.reduce(
    (node, index) => (node.value as asn1.Asn1[])[index],
    value
  );
}

const root = {
  certificate: pki.certificateFromPem(cert.toString()),
  key: pki.privateKeyFromPem(key.toString()),
};

function issue(name: string, issuer: typeof root, ca = false): typeof root {
  const pair = pki.rsa.generateKeyPair(2048);
  const certificate = pki.createCertificate();
  certificate.publicKey = pair.publicKey;
  certificate.setSubject([{ name: 'commonName', value: name }]);
  certificate.setIssuer(issuer.certificate.subject.attributes);
  certificate.validity.notAfter = new Date(Date.now() + 86_400_000);
  certificate.setExtensions([{ name: 'basicConstraints', cA: ca }]);
  certificate.sign(issuer.key, md.sha256.create());
  return { certificate, key: pair.privateKey };
}

describe('PFX identity conversion', () => {
  it('authenticates the complete OpenSSL container before handling UTF-8 encrypted bags', () => {
    const passphrase = 'tést-Øü';
    const bytes = execFileSync(
      'openssl',
      ['pkcs12', '-export', '-passout', 'pass:' + passphrase],
      {
        input: Buffer.concat([key, cert]),
      }
    );
    const identity = parsePfxIdentity(bytes, passphrase);
    expect(new X509Certificate(identity.cert).fingerprint256).toBe(
      new X509Certificate(cert).fingerprint256
    );
    expect(() => parsePfxIdentity(bytes, 'wröng')).toThrow(
      /^Cannot load PFX\./
    );
    const pfx = asn1.fromDer(bytes.toString('latin1'));
    const digest = at(pfx, 2, 0, 1);
    const mac = Buffer.from(digest.value as string, 'latin1');
    mac[0] ^= 1;
    digest.value = mac.toString('latin1');
    expect(() => parsePfxIdentity(encode(pfx), passphrase)).toThrow(
      /^Cannot load PFX\./
    );
  });

  it('matches a protected RSA key to the correct leaf and orders only its issuing chain', () => {
    const intermediate = issue('issuer', root, true);
    const client = issue('client', intermediate);
    const pfx = encode(
      pkcs12.toPkcs12Asn1(
        client.key,
        [root.certificate, client.certificate, intermediate.certificate],
        'example'
      )
    );
    const identity = parsePfxIdentity(pfx, 'example');
    const chain = identity.cert.match(
      /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g
    )!;
    expect(chain.map((pem) => new X509Certificate(pem).subject)).toEqual([
      'CN=client',
      'CN=issuer',
    ]);
    expect(
      new X509Certificate(chain[0]).checkPrivateKey(
        createPrivateKey(identity.key)
      )
    ).toBe(true);
    expect(() => parsePfxIdentity(pfx, 'incorrect')).toThrow(
      /^Cannot load PFX\./
    );
  });

  it('handles passwordless EC keys without trusting an extra server CA bundled in the PFX', async () => {
    const pem = execFileSync(
      'openssl',
      [
        'req',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-x509',
        '-days',
        '1',
        '-keyout',
        '-',
        '-out',
        '-',
        '-subj',
        '/CN=client.test',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const pfx = execFileSync(
      'openssl',
      ['pkcs12', '-export', '-passout', 'pass:'],
      {
        input: Buffer.concat([pem, cert]),
      }
    );
    const identity = parsePfxIdentity(pfx);
    expect(createPrivateKey(identity.key).asymmetricKeyType).toBe('ec');
    expect(new X509Certificate(identity.cert).subject).toBe('CN=client.test');
    expect(identity.cert).not.toContain(cert.toString().trim());

    const server = createServer(
      {
        cert,
        key,
        requestCert: true,
        rejectUnauthorized: true,
        ca: identity.cert,
      },
      (_, response) => response.end('ok')
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const request = (ca: Buffer[]): Promise<number | undefined> =>
      new Promise((resolve, reject) => {
        const secureContext = createSecureContext({ ...identity, ca });
        get(
          {
            hostname: '127.0.0.1',
            servername: 'localhost',
            port,
            agent: new Agent({ secureContext, rejectUnauthorized: true }),
          },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          }
        ).on('error', reject);
      });
    try {
      await expect(request([])).rejects.toMatchObject({
        code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
      });
      await expect(request([cert])).resolves.toBe(200);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects malformed, missing, mismatched and multiple keys without exposing parser details', () => {
    const other = issue('other', root);
    const noKey = pkcs12.toPkcs12Asn1(null, root.certificate, null);
    const mismatch = pkcs12.toPkcs12Asn1(other.key, root.certificate, null);
    const twoKeys = pkcs12.toPkcs12Asn1(root.key, root.certificate, null, {
      useMac: false,
    });
    // Duplicate the key ContentInfo inside an unencrypted AuthenticatedSafe.
    const data = at(twoKeys, 1, 1, 0);
    const safe = asn1.fromDer(data.value as string);
    const contents = safe.value as asn1.Asn1[];
    contents.push(contents[1]);
    data.value = asn1.toDer(safe).getBytes();
    for (const bytes of [
      Buffer.from('invalid'),
      encode(noKey),
      encode(mismatch),
      encode(twoKeys),
    ]) {
      expect(() => parsePfxIdentity(bytes)).toThrow(/^Cannot load PFX\./);
    }
  });
});
