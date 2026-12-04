import type { RequestOptions } from 'http';

interface ConnectError extends NodeJS.ErrnoException {
  address?: string;
  port?: number;
}

type SendAttempt = (
  options: RequestOptions,
  onError: (error: ConnectError) => void
) => void;

function failedEndpoint(error: ConnectError): string | undefined {
  if (error.syscall !== 'connect' || error.port === undefined) return;
  if (error.address === '::1') return `[::1]:${error.port}`;
  if (error.address === '127.0.0.1') return `127.0.0.1:${error.port}`;
}

export function sendLocalhostRequest(
  options: RequestOptions,
  send: SendAttempt,
  onError: (error: Error) => void
): void {
  // Keep the system's preferred address first. Manage the second attempt
  // explicitly because Electron 26's autoSelectFamily can crash on cancel.
  const firstOptions = { ...options, autoSelectFamily: false };
  send(firstOptions, (firstError) => {
    const first = failedEndpoint(firstError);
    if (!first) {
      onError(firstError);
      return;
    }

    // A failed connect syscall precedes HTTP delivery. A reset, timeout or
    // TLS error after connecting must never cause a request body to be replayed.
    const ipv4 = firstError.address === '::1';
    const address = ipv4 ? '127.0.0.1' : '::1';
    const family = ipv4 ? 4 : 6;
    send(
      {
        ...options,
        family,
        // Only change the socket destination. Host, TLS SNI and certificate
        // verification still use the original hostname.
        lookup: (_host, _opts, callback) =>
          process.nextTick(callback, null, address, family),
      },
      (error) => {
        const second = failedEndpoint(error);
        if (second) {
          error.message = `Could not connect to localhost. Tried ${first} (${firstError.code}) and ${second} (${error.code}).`;
        }
        onError(error);
      }
    );
  });
}
