import { describe, expect, it } from 'vitest';
import { reportUrl, sanitizeLoadHistory } from '../loadtest-report';
import type { LoadTestHistoryEntry } from '../loadtest';

describe('load test URL privacy', () => {
  it('removes credentials and masks encoded, repeated and custom authentication keys', () => {
    const raw =
      'https://user:password@fixture.test/a?tag=a&tag=b&flag=&access%5Ftoken=alpha&ACCESS-token=beta&custom=gamma#private';
    const safe = reportUrl(raw, 'custom');
    expect(safe).toBe(
      'https://fixture.test/a?tag=a&tag=b&flag=&access%5Ftoken=[redacted]&ACCESS-token=[redacted]&custom=[redacted]'
    );
    expect(reportUrl(safe)).toBe(safe);
  });
  it('redacts marked secrets in path and query and never falls back to the raw URL', () => {
    expect(
      reportUrl(
        'https://fixture.test/private%20value?other=private+value',
        undefined,
        ['private value']
      )
    ).toBe('https://fixture.test/[redacted]?other=[redacted]');
    expect(reportUrl('https://fixture.test/?token=%XX')).toBe('[unavailable]');
    expect(reportUrl('not-a-url?token=secret')).toBe('[unavailable]');
  });
  it('sanitizes old history on read and write without changing the caller', () => {
    const old = {
      targetKind: 'adhoc',
      targetLabel: 'GET https://fixture.test/?access_token=private',
      summary: {},
    } as LoadTestHistoryEntry;
    const safe = sanitizeLoadHistory([old]);
    expect(safe[0].targetLabel).toBe(
      'GET https://fixture.test/?access_token=[redacted]'
    );
    expect(old.targetLabel).toContain('private');
    expect(sanitizeLoadHistory(safe)).toEqual(safe);
  });
});
