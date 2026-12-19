export type ClientFormat = 'pem' | 'pfx' | 'jks';
export type CertificateFileKind = 'ca' | 'key' | ClientFormat;

export interface CertificateSelection {
  id: string;
  name: string;
}

export interface CertificateImport {
  fileId: string;
  passphrase?: string;
}

export interface ClientCertificateImport extends CertificateImport {
  host: string;
  port: number;
  format: ClientFormat;
  keyId?: string;
}

export interface CertificateSummary {
  id: string;
  name: string;
  fingerprint: string;
  expiresAt?: string;
}

export interface ClientCertificateSummary extends CertificateSummary {
  host: string;
  port: number;
  format: ClientFormat;
}

export interface CertificateSettings {
  useSystemRoots: boolean;
  systemRootCount: number;
  publicRootCount: number;
  authorities: CertificateSummary[];
  clients: ClientCertificateSummary[];
}

export type CertificateResult =
  | { ok: true; state: CertificateSettings }
  | { ok: false; error: string };
