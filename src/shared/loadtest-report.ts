import type {
  LoadTestHistoryEntry,
  LoadTestSummary,
  LoadTestReport,
} from './loadtest';

const sensitive =
  /token|secret|password|passwd|credential|authorization|signature|session|cookie|apikey|accesskey|privatekey|clientkey|subscriptionkey|authkey|authcode|^key$|^pwd$|^sig$|^code$|^auth$|^jwt$|^bearer$/i;

/** Transport keeps the original URL. Only this copy may enter a report. */
export function reportUrl(
  raw: string,
  authKey?: string,
  secrets: string[] = []
): string {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '[unavailable]';
    url.username = '';
    url.password = '';
    url.hash = '';
    // Keep the original parameter order, encoding and repeated values.
    if (url.search)
      url.search = url.search
        .slice(1)
        .split('&')
        .map((pair) => {
          const name = pair.split('=', 1)[0];
          const decoded = decodeURIComponent(name.replace(/\+/g, ' '));
          const value = decodeURIComponent(
            pair.slice(name.length + 1).replace(/\+/g, ' ')
          );
          if (
            secrets.some((secret) => value.includes(secret)) ||
            sensitive.test(decoded.replace(/[^a-z0-9]/gi, '')) ||
            decoded.toLowerCase() === authKey?.toLowerCase()
          )
            return name + '=[redacted]';
          return pair;
        })
        .join('&');
    if (secrets.length) {
      url.pathname = url.pathname
        .split('/')
        .map((part) =>
          secrets.some((secret) => decodeURIComponent(part).includes(secret))
            ? '[redacted]'
            : part
        )
        .join('/');
    }
    return url.toString();
  } catch {
    return '[unavailable]';
  }
}

export function targetLabel(report: LoadTestReport): string {
  return report.method + ' ' + report.url;
}

export function sanitizeLoadHistory(
  entries: LoadTestHistoryEntry[]
): LoadTestHistoryEntry[] {
  return entries.slice(0, 50).map((entry) => {
    const report = entry.summary?.report;
    if (report) {
      const safe = { ...report, url: reportUrl(report.url) };
      return {
        ...entry,
        targetLabel: targetLabel(safe),
        summary: { ...entry.summary, report: safe },
      };
    }
    const label = entry.targetLabel || '';
    const match = /^([A-Z]+)\s+(.+)$/s.exec(label);
    const target =
      match && (entry.targetKind === 'adhoc' || /^https?:\/\//i.test(match[2]))
        ? match[1] + ' ' + reportUrl(match[2])
        : label.replace(/https?:\/\/\S+/gi, (value) => reportUrl(value));
    return { ...entry, targetLabel: target };
  });
}

export function resultTitle(summary: LoadTestSummary): string {
  switch (summary.outcome) {
    case 'cancelled':
      return 'Load Test Cancelled';
    case 'failed':
      return 'Load Test Failed';
    case 'incomplete':
      return 'Load Test Incomplete';
    default:
      return 'Load Test Complete';
  }
}

export function responseRate(summary: LoadTestSummary, precision = 1): string {
  const count = summary.responses ?? summary.completed;
  return count
    ? ((100 * summary.success) / count).toFixed(precision) + '%'
    : '—';
}

export function escapeReportText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
