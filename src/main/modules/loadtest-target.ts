import { enabled, selectedEnvironment } from '../../shared/environment-values';
import { randomUUID } from 'crypto';
import type {
  ApiRequest,
  Collection,
  LoadTestConfig,
  LoadTestReport,
  LoadTestTarget,
} from '../../shared/types';
import { reportUrl } from '../../shared/loadtest-report';
import { storeManager } from './store-manager';
import { RequestBuilder } from './request-builder';
import {
  buildFolderVars,
  composeFinalRequest,
  unresolvedInputs,
} from './variables';

function findRequest(
  collections: Collection[],
  id: string
): ApiRequest | undefined {
  for (const node of collections) {
    if (node.request?.id === id)
      return { ...node.request, collectionId: node.parentId || node.id };
    const nested = node.children && findRequest(node.children, id);
    if (nested) return nested;
  }
}

function toRequest(
  target: LoadTestTarget,
  collections: Collection[]
): ApiRequest {
  if (target.kind === 'collection') {
    if (target.snapshot) return toRequest(target.snapshot, collections);
    const saved = findRequest(collections, target.requestId);
    if (!saved) throw new Error('The selected request no longer exists.');
    return saved;
  }
  const {
    params,
    auth,
    headers,
    method,
    url,
    body,
    variables,
    collectionId,
    allowBodyOnBodylessMethod,
    soap,
    soapCerts,
  } = target;
  return {
    method,
    url,
    body,
    variables,
    collectionId,
    allowBodyOnBodylessMethod,
    soap,
    soapCerts,
    id: randomUUID(),
    name: 'Load Test Request',
    headers: headers ?? {},
    params: Array.isArray(params)
      ? params
      : Object.fromEntries(
          Object.entries(params ?? {}).map(([k, v]) => [k, String(v)])
        ),
    auth: auth
      ? {
          type: auth.type === 'apikey' ? 'api-key' : auth.type,
          config: auth.data ?? {},
        }
      : undefined,
  };
}

export function prepareTarget(config: LoadTestConfig): {
  request: ApiRequest;
  report: LoadTestReport;
  protection?: import('../../shared/types').Environment;
} {
  const { rpm, durationSec, requestTimeoutMs } = config;
  if (!Number.isInteger(rpm) || rpm < 1 || rpm > 10000)
    throw new Error('RPM must be a whole number from 1 to 10,000.');
  if (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > 86400)
    throw new Error('Duration must be 1 to 86,400 whole seconds.');
  if (
    requestTimeoutMs !== undefined &&
    (!Number.isInteger(requestTimeoutMs) ||
      requestTimeoutMs < 1000 ||
      requestTimeoutMs > 300000)
  )
    throw new Error('Timeout must be 1,000 to 300,000 whole milliseconds.');
  if (rpm * durationSec < 60)
    throw new Error('Test would send 0 requests. Increase RPM or duration.');
  const state = storeManager.getState();
  const envId = config.environmentId ?? state.activeEnvironmentId;
  const source = toRequest(config.target, state.collections);
  const env = selectedEnvironment(
    state,
    source.collectionId,
    config.environmentId
  );
  if (envId && !env)
    throw new Error('The selected environment no longer exists.');
  const folders = buildFolderVars(source.collectionId, state.collections);
  const request = {
    ...source,
    ...composeFinalRequest(source, env, enabled(state.globals), folders),
    allowInsecureTls: false,
  } as ApiRequest;
  const missing = unresolvedInputs(request);
  if (missing.length)
    throw new Error('Unresolved variables in request: ' + missing.join(', '));
  request.url = request.url.trim();
  if (!URL.canParse(request.url) || !/^https?:\/\//i.test(request.url))
    throw new Error('Enter a valid HTTP or HTTPS URL.');
  const params = RequestBuilder.mergeParams(
    request.params,
    RequestBuilder.buildAuthQueryParams(request)
  );
  const url = RequestBuilder.buildUrlWithParams(request.url, params);
  const authKey =
    request.auth?.type === 'api-key' ? request.auth.config.key : undefined;
  const secrets = [env, state.globals]
    .flatMap((scope) =>
      Object.entries(scope?.variableSecrets ?? {})
        .filter(([, secret]) => secret)
        .map(([key]) => scope!.variables[key])
    )
    .filter(Boolean);
  return {
    request,
    ...(env?.protection && { protection: env }),
    report: {
      kind: config.target.kind,
      method: request.method,
      url: reportUrl(url, authKey, secrets),
      environmentName: env?.name || 'No Environment',
      rpm,
      durationSec,
    },
  };
}
