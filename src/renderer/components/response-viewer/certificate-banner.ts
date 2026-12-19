import type { ApiResponse } from '../../../shared/types';
import { createIconElement } from '../../utils/icons';

function certificateMessage(code: string): string {
  switch (code) {
    case 'ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED':
    case 'ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE':
    case 'ERR_TLS_CLIENT_CERT_UNAVAILABLE':
    case 'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA':
    case 'ERR_SSL_CLIENT_AUTH_CERT_NEEDED':
      return 'Check the client certificate for this host and port.';
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return 'The certificate does not match the host. Check the request URL.';
    case 'CERT_HAS_EXPIRED':
      return 'The server certificate has expired. Contact the API provider.';
    default:
      return 'Restbro could not verify the server certificate.';
  }
}

/** A remote server can return 495 and imitate a network error. Require the
 * transport flag and keep all diagnostic text in the response editor. */
export function createCertificateBanner(
  response: ApiResponse,
  openSettings: () => void
): HTMLElement | undefined {
  if (
    response.certificateError !== true ||
    response.status !== 495 ||
    response.truncated ||
    typeof response.body !== 'string' ||
    response.body.length > 64 * 1024
  )
    return;

  let error: Record<string, unknown>;
  try {
    error = JSON.parse(response.body);
  } catch {
    return;
  }
  if (
    error?.error !== 'Network Error' ||
    typeof error.code !== 'string' ||
    !error.code ||
    typeof error.details !== 'string'
  )
    return;

  const banner = document.createElement('div');
  banner.className = 'response-certificate-banner';
  banner.setAttribute('role', 'status');
  const message = document.createElement('span');
  message.textContent = certificateMessage(error.code);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'response-certificate-banner__action';
  button.textContent = 'Security & Certificates';
  button.addEventListener('click', openSettings);
  banner.append(createIconElement('warning'), message, button);
  return banner;
}
