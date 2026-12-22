import { publicValues } from '../../../shared/environment-values';
import { ApiRequest } from '../../../shared/types';
import {
  resolveBodyVariables,
  resolveTemplate as expandTemplate,
} from '../../../shared/template-variables';

export interface VariableSources {
  requestVars: Record<string, string>;
  folderVars: Record<string, string>;
  envVars: Record<string, string>;
  globalVars: Record<string, string>;
}

export function resolveTemplate(
  input: string,
  vars: VariableSources,
  maxDepth = 5
): string {
  return expandTemplate(input, { ...vars, maxDepth });
}

/**
 * Resolves variables in an object's keys and values
 */
export function resolveObject(
  input: Record<string, string>,
  resolve: (value: string) => string
): Record<string, string> {
  const resolved: Record<string, string> = {};
  Object.entries(input).forEach(([key, value]) => {
    resolved[resolve(key)] = resolve(value);
  });
  return resolved;
}

/**
 * Resolves variables in params or headers (array or object format)
 */
export function resolveParamsOrHeaders(
  input: ApiRequest['params'] | ApiRequest['headers'],
  resolve: (value: string) => string
): ApiRequest['params'] | ApiRequest['headers'] {
  if (!input) return input;

  if (Array.isArray(input)) {
    return input.map(({ key, value, enabled }) => ({
      key: resolve(key),
      value: resolve(value),
      enabled,
    }));
  }

  return resolveObject(input, resolve);
}

/**
 * Resolves all variables in a request, returning a new request with resolved values
 */
export async function resolveRequestVariables(
  request: ApiRequest
): Promise<ApiRequest> {
  try {
    const { activeEnvironment, globals, folderVars } =
      await window.restbro.store.getVariableContext(request.collectionId);
    const requestVars = request.variables || {};

    const vars: VariableSources = {
      requestVars,
      folderVars,
      envVars: publicValues(activeEnvironment),
      globalVars: publicValues(globals),
    };

    const resolve = (input: string) => resolveTemplate(input, vars);

    const resolved: ApiRequest = {
      ...request,
      url: resolve(request.url || ''),
      params: resolveParamsOrHeaders(request.params, resolve),
      headers: resolveParamsOrHeaders(request.headers, resolve) ?? {},
      body: resolveBodyVariables(request.body, resolve),
      auth: request.auth
        ? {
            ...request.auth,
            config: resolveObject(request.auth.config || {}, resolve),
          }
        : undefined,
    };

    return resolved;
  } catch (error) {
    console.error('Failed to resolve request variables:', error);
    return request;
  }
}
