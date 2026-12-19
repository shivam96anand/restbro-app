import { execFileSync } from 'child_process';

// A short-lived private CA for localhost. Nothing is installed system-wide
// and the key is never written to disk.
const pem = execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    '-',
    '-out',
    '-',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-addext',
    'subjectAltName=DNS:localhost',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
);
const boundary = pem.indexOf('-----BEGIN CERTIFICATE');
export const key = pem.subarray(0, boundary);
export const cert = pem.subarray(boundary);
