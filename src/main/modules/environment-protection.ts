import { dialog } from 'electron';
import type {
  Environment,
  ApiRequest,
  LoadTestConfig,
} from '../../shared/types';

export async function confirmTarget(
  env: Environment,
  request: ApiRequest,
  normalizedUrl: string,
  load?: LoadTestConfig
): Promise<void> {
  const method = request.method.toUpperCase();
  const writes = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (!env.protection || (!load && !writes)) return;
  if (env.protection === 'readonly' && (writes || load))
    throw new Error(
      'Read-only environment. Write requests and load tests are blocked.'
    );
  const target = new URL(normalizedUrl);
  if (!['https:', 'http:'].includes(target.protocol))
    throw new Error('Invalid target protocol.');
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'Protected environment',
    message: load
      ? 'Run a load test against a protected environment?'
      : 'Send a write request to a protected environment?',
    detail: [
      method + '  ' + target.origin,
      'Environment: ' + env.name,
      ...(load
        ? [load.rpm + ' requests/min for ' + load.durationSec + ' seconds']
        : []),
    ].join('\n'),
    buttons: ['Cancel', load ? 'Start load test' : 'Send once'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (response !== 1) throw new Error('Request cancelled by user.');
}
