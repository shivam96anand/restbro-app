/**
 * Variable Resolution Engine for Restbro
 * Resolves {{variable}} placeholders in URLs, headers, params, and body content
 *
 * Precedence: Request Local > Active Environment > Folder (ancestor chain) > Globals
 * Supports: nested variables, default values {{var:default}}, URL encoding
 */

import { ApiRequest, KeyValuePair } from '../../shared/types';
import {
  ResolveOptions,
  resolveBodyVariables,
  resolveTemplate,
  templateVariable,
} from '../../shared/template-variables';
export { resolveTemplate };
export type { ResolveOptions };

/**
 * Builds folder variables by merging ancestor folder variables
 * Precedence: nearest folder (child) overrides distant folder (parent)
 */
export function buildFolderVars(
  collectionId: string | undefined,
  collections: any[]
): Record<string, string> {
  if (!collectionId) {
    return {};
  }

  const folderVars: Record<string, string> = {};
  const ancestorChain: any[] = [];

  // Build ancestor chain from child to root. `seen` guards against a corrupt
  // or imported tree where parentId forms a cycle, which would otherwise loop
  // forever and take the whole process down.
  const seen = new Set<string>();
  let currentId: string | undefined = collectionId;
  while (currentId && !seen.has(currentId)) {
    seen.add(currentId);
    const collection = collections.find((c) => c.id === currentId);
    if (!collection) break;

    ancestorChain.push(collection);
    currentId = collection.parentId;
  }

  // Merge variables from root to child (so child overrides parent)
  for (let i = ancestorChain.length - 1; i >= 0; i--) {
    const ancestor = ancestorChain[i];
    if (ancestor.variables && ancestor.type === 'folder') {
      Object.assign(folderVars, ancestor.variables);
    }
  }

  return folderVars;
}

/**
 * Resolves variables in a key-value record
 */
export function resolveObject(
  obj: Record<string, string>,
  opts: ResolveOptions = {}
): Record<string, string> {
  const resolved: Record<string, string> = {};

  for (const [key, value] of Object.entries(obj)) {
    // Skip entries with undefined/null keys or values
    if (
      key === undefined ||
      key === null ||
      value === undefined ||
      value === null
    ) {
      continue;
    }
    resolved[resolveTemplate(key, opts)] = resolveTemplate(value, opts);
  }

  return resolved;
}

/**
 * Resolves variables in a KeyValuePair array
 */
export function resolveKeyValueArray(
  arr: KeyValuePair[],
  opts: ResolveOptions = {}
): KeyValuePair[] {
  return arr.map(({ key, value, enabled }) => ({
    key: resolveTemplate(key || '', opts),
    value: resolveTemplate(value || '', opts),
    enabled,
  }));
}

/**
 * Resolves variables in params/headers (handles both formats)
 */
export function resolveParamsOrHeaders(
  input: KeyValuePair[] | Record<string, string> | undefined,
  opts: ResolveOptions = {}
): KeyValuePair[] | Record<string, string> {
  if (!input) return {};

  if (Array.isArray(input)) {
    return resolveKeyValueArray(input, opts);
  } else {
    return resolveObject(input, opts);
  }
}

/**
 * Scans a string for unresolved variable placeholders
 * Returns array of variable names that couldn't be resolved
 */
export function scanUnresolvedVars(
  input: string,
  opts: ResolveOptions = {}
): string[] {
  return Array.from(
    resolveTemplate(input, opts).matchAll(templateVariable),
    (match) => match[1]
  );
}

/**
 * Composes a final request with all variables resolved
 */
export function composeFinalRequest(
  request: any,
  activeEnv?: { variables: Record<string, string> },
  globals?: { variables: Record<string, string> },
  folderVars?: Record<string, string>
): {
  url: string;
  params: KeyValuePair[] | Record<string, string>;
  headers: KeyValuePair[] | Record<string, string>;
  body?: { type: string; content: string };
  auth?: any;
} {
  const opts: ResolveOptions = {
    requestVars: request.variables || {},
    folderVars: folderVars || {},
    envVars: activeEnv?.variables || {},
    globalVars: globals?.variables || {},
    systemVars: {},
    maxDepth: 5,
  };

  // Resolve URL (without URL encoding the template itself)
  const resolvedUrl = resolveTemplate(request.url, opts);

  // Resolve params WITHOUT pre-encoding. The query string is assembled and
  // percent-encoded exactly once by buildUrlWithParams (URLSearchParams);
  // pre-encoding here would double-encode reserved characters (e.g. a comma
  // would become "%2C" and then "%252C").
  const resolvedParams = resolveParamsOrHeaders(request.params, opts);

  // Resolve headers
  const resolvedHeaders = resolveParamsOrHeaders(request.headers, opts);

  // Resolve body content
  const resolvedBody = resolveBodyVariables(request.body, (text) =>
    resolveTemplate(text, opts)
  );

  // Resolve auth config values
  let resolvedAuth = request.auth;
  if (request.auth && request.auth.config) {
    resolvedAuth = {
      ...request.auth,
      config: resolveObject(request.auth.config, opts),
    };
  }

  return {
    url: resolvedUrl,
    params: resolvedParams,
    headers: resolvedHeaders,
    body: resolvedBody,
    auth: resolvedAuth,
  };
}

export function unresolvedInputs(
  updatedRequest: ApiRequest,
  opts: ResolveOptions = {}
): string[] {
  const scanTargets: string[] = [updatedRequest.url];
  if (Array.isArray(updatedRequest.headers)) {
    updatedRequest.headers.forEach((h) => {
      if (h.enabled) scanTargets.push(h.key, h.value);
    });
  } else if (updatedRequest.headers) {
    Object.entries(updatedRequest.headers).forEach(([k, v]) => {
      scanTargets.push(k, String(v));
    });
  }
  if (Array.isArray(updatedRequest.params)) {
    updatedRequest.params.forEach((param) => {
      if (param.enabled !== false) scanTargets.push(param.key, param.value);
    });
  } else if (updatedRequest.params) {
    Object.entries(updatedRequest.params).forEach(([key, value]) =>
      scanTargets.push(key, String(value))
    );
  }
  if (updatedRequest.body?.content) {
    scanTargets.push(updatedRequest.body.content);
  }
  if (updatedRequest.body?.contentType)
    scanTargets.push(updatedRequest.body.contentType);
  updatedRequest.body?.formDataFields?.forEach((field) => {
    if (!field.enabled) return;
    scanTargets.push(field.key);
    if (field.type === 'text') scanTargets.push(field.value);
  });
  if (updatedRequest.auth?.config) {
    Object.values(updatedRequest.auth.config).forEach((v) => {
      if (typeof v === 'string') scanTargets.push(v);
    });
  }

  const unresolvedVarsSet = new Set<string>();
  for (const target of scanTargets) {
    if (typeof target !== 'string' || !target.includes('{{')) continue;
    scanUnresolvedVars(target, opts).forEach((v) => unresolvedVarsSet.add(v));
  }
  return Array.from(unresolvedVarsSet);
}
