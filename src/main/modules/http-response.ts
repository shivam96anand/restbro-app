import type { IncomingMessage } from 'http';
import { createBrotliDecompress, createGunzip, createInflate } from 'zlib';
import { resolveStatusText } from '../../shared/http-status';
import type { ApiResponse } from '../../shared/types';
import { RequestErrorFormatter } from './request-error-formatter';

function contentDecoder(encoding?: string) {
  switch (encoding?.trim().toLowerCase()) {
    case 'gzip':
      return createGunzip();
    case 'deflate':
      return createInflate();
    case 'br':
      return createBrotliDecompress();
    default:
      return undefined;
  }
}

export function readHttpResponse(
  res: IncomingMessage,
  method: string,
  startedAt: number,
  limit: number,
  resolve: (response: ApiResponse) => void,
  onNetworkError: (error: Error) => void
): void {
  const status = res.statusCode ?? 0;
  const bodyless =
    method === 'HEAD' || status === 204 || status === 205 || status === 304;
  const decoder = bodyless
    ? undefined
    : contentDecoder(res.headers['content-encoding']);
  const chunks: Buffer[] = [];
  let wireBytes = 0;
  let decodedBytes = 0;

  function finish(truncated = false): void {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(res.headers)) {
      headers[key] = Array.isArray(value) ? value.join(', ') : (value ?? '');
    }
    const timestamp = Date.now();
    resolve({
      status,
      statusText: resolveStatusText(status, res.statusMessage),
      headers,
      body: Buffer.concat(chunks).toString(),
      time: timestamp - startedAt,
      size: wireBytes,
      timestamp,
      ...(truncated && { truncated: true, truncatedSize: decodedBytes }),
    });
  }

  res.on('data', (chunk: Buffer) => {
    wireBytes += chunk.length;
  });
  res.on('error', (error) => {
    decoder?.destroy();
    onNetworkError(error);
  });
  decoder?.on('error', (error: Error) => {
    const timestamp = Date.now();
    const body = RequestErrorFormatter.formatDecompressionError(error);
    resolve({
      status: 422,
      clientFailure: 'decoding',
      statusText: 'Decompression Error',
      headers: { 'Content-Type': 'application/json' },
      body,
      time: timestamp - startedAt,
      size: Buffer.byteLength(body),
      timestamp,
    });
    res.destroy();
  });

  const stream = decoder ? res.pipe(decoder) : res;
  stream.on('data', (chunk: Buffer) => {
    const available = limit - decodedBytes;
    decodedBytes += chunk.length;
    if (chunk.length <= available) {
      chunks.push(chunk);
      return;
    }
    if (available > 0) chunks.push(chunk.subarray(0, available));
    // Destroying an oversized stream can prevent 'end' from firing.
    finish(true);
    decoder?.destroy();
    res.destroy();
  });
  stream.once('end', () => finish());
}
