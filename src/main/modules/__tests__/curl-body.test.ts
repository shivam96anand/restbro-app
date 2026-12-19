import { describe, expect, it } from 'vitest';
import { decodeCurlBody } from '../curl/body';

describe('native cURL response decoding', () => {
  it('uses the declared charset, even with additional parameters and quotes', () => {
    expect(
      decodeCurlBody(
        Buffer.from('café', 'latin1'),
        'text/plain; Charset="ISO-8859-1"; x=1'
      )
    ).toEqual({ body: 'café' });
    expect(
      decodeCurlBody(
        Buffer.from('नमस्ते', 'utf16le'),
        'text/plain; charset=UTF-16LE'
      )
    ).toEqual({ body: 'नमस्ते' });
  });
  it.each(['application/octet-stream', 'image/png', 'application/pdf'])(
    'keeps %s out of the text clipboard',
    (type) => {
      expect(decodeCurlBody(Buffer.from('plain'), type)).toMatchObject({
        body: '',
        bodyNotice: expect.stringMatching(/binary/i),
      });
    }
  );
  it('rejects malformed bytes or an unavailable charset without substituting characters', () => {
    expect(decodeCurlBody(Buffer.from([65, 255, 254, 66]))).toHaveProperty(
      'bodyNotice'
    );
    expect(
      decodeCurlBody(Buffer.from('abc'), 'text/plain;charset=unknown')
    ).toHaveProperty('bodyNotice');
    expect(decodeCurlBody(Buffer.alloc(0), 'application/octet-stream')).toEqual(
      { body: '' }
    );
  });
});
