import { createPrivateKey, X509Certificate } from 'crypto';
import { asn1, pkcs12, pki } from 'node-forge';
import { createSecureContext } from 'tls';

function readBundle(bytes: Buffer, passphrase: string): pkcs12.Pkcs12Pfx {
  const der = bytes.toString('latin1');
  try {
    return pkcs12.pkcs12FromAsn1(asn1.fromDer(der), true, passphrase);
  } catch {
    if (Buffer.byteLength(passphrase) === passphrase.length) throw new Error();
    // OpenSSL uses Unicode for the MAC and UTF-8 bytes for PBES2. Forge
    // accepts only one password representation. Authenticate the original
    // container in a throwaway context that never reaches a socket.
    const pfx = asn1.fromDer(der);
    if (
      !Array.isArray(pfx.value) ||
      pfx.value.length !== 3 ||
      asn1.toDer(pfx).getBytes() !== der
    )
      throw new Error();
    createSecureContext({ ca: [], pfx: bytes, passphrase });
    // Decode the already authenticated contents using the PBES2 bytes.
    const contents = asn1.create(
      asn1.Class.UNIVERSAL,
      asn1.Type.SEQUENCE,
      true,
      pfx.value.slice(0, 2)
    );
    return pkcs12.pkcs12FromAsn1(
      contents,
      true,
      Buffer.from(passphrase).toString('latin1')
    );
  }
}

function readCertificate(bag: pkcs12.Bag): X509Certificate {
  // Forge leaves algorithms it does not decode (including EC) as ASN.1.
  return new X509Certificate(
    bag.cert
      ? pki.certificateToPem(bag.cert)
      : Buffer.from(asn1.toDer(bag.asn1).getBytes(), 'latin1')
  );
}

function clientChain(
  leaf: X509Certificate,
  certificates: X509Certificate[]
): string {
  const chain = [leaf];
  let current = leaf;
  while (chain.length < certificates.length) {
    const issuer = certificates.find(
      (candidate) =>
        candidate.ca &&
        !chain.includes(candidate) &&
        current.checkIssued(candidate) &&
        current.verify(candidate.publicKey)
    );
    // Trust anchors belong to the peer's trust store.
    if (
      !issuer ||
      (issuer.checkIssued(issuer) && issuer.verify(issuer.publicKey))
    )
      break;
    chain.push(issuer);
    current = issuer;
  }
  return chain.map((cert) => cert.toString()).join('');
}

/**
 * Passing a PFX directly to Node TLS adds its extra certificates to the
 * verification store. Extract only the identity and its issuing chain so
 * server trust stays under the configured CA policy.
 */
export function parsePfxIdentity(
  bytes: Buffer,
  passphrase = ''
): { cert: string; key: string } {
  try {
    const pfx = readBundle(bytes, passphrase);
    const bags = pfx.safeContents.flatMap((content) => content.safeBags);
    const keys = bags.filter(
      ({ type }) =>
        type === pki.oids.keyBag || type === pki.oids.pkcs8ShroudedKeyBag
    );
    if (keys.length !== 1) throw new Error();
    const key = keys[0].key
      ? pki.privateKeyToPem(keys[0].key)
      : pki.privateKeyInfoToPem(keys[0].asn1);
    const privateKey = createPrivateKey(key);
    const unique = new Map<string, X509Certificate>();
    for (const bag of bags) {
      if (bag.type !== pki.oids.certBag) continue;
      const cert = readCertificate(bag);
      unique.set(cert.fingerprint256, cert);
    }
    const certificates = Array.from(unique.values());
    const matches = certificates.filter((cert) =>
      cert.checkPrivateKey(privateKey)
    );
    if (matches.length !== 1) throw new Error();
    return { cert: clientChain(matches[0], certificates), key };
  } catch {
    throw new Error(
      'Cannot load PFX. Check the password and provide one matching client certificate and private key.'
    );
  }
}
