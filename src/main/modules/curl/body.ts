/** Keep bytes and decoded text distinct. An unknown encoding or arbitrary
 * bytes should never become a plausible-looking corrupted response. */
export function decodeCurlBody(
  bytes: Buffer,
  contentType = ''
): { body: string; bodyNotice?: string } {
  if (!bytes.length) return { body: '' };
  const mime = contentType.split(';')[0].trim();
  const charset = contentType.match(
    /(?:^|;)\s*charset\s*=\s*["']?([^;"'\s]+)/i
  )?.[1];
  const binary = {
    body: '',
    bodyNotice: 'Binary response. Text preview and copying are unavailable.',
  };
  if (
    /^(?:image\/(?!svg\+xml)|audio\/|video\/|font\/|application\/(?:octet-stream|zip|pdf|gzip|wasm|x-protobuf))/i.test(
      mime
    )
  )
    return binary;
  const encoding =
    charset ||
    (bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8');
  try {
    const body = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return body.includes('\0') ? binary : { body };
  } catch {
    if (!charset) return binary;
    return {
      body: '',
      bodyNotice:
        'Could not decode this response using its declared character set. Text copying is unavailable.',
    };
  }
}
