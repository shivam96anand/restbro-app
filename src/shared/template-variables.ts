import type { ApiRequest } from './types';
import { resolveSystemVariable } from './system-variables';

export interface ResolveOptions {
  requestVars?: Record<string, string>;
  folderVars?: Record<string, string>; // Merged from all ancestor folders (nearest first)
  envVars?: Record<string, string>;
  globalVars?: Record<string, string>;
  systemVars?: Record<string, string>;
  urlEncodeValues?: boolean;
  maxDepth?: number;
}

export type VariableScope = 'env' | 'folder' | 'global';

const reference = /^(?:@(env|folder|global)\.)?([\w.-]+)(?::([^}]+))?$/;
export const templateVariable =
  /{{\s*((?:@(?:env|folder|global)\.)?[\w.-]+)(?::([^}]+))?\s*}}/g;

export function parseVariableReference(
  token: string
): { scope?: VariableScope; name: string; fallback?: string } | undefined {
  const match = reference.exec(token.trim());
  return match
    ? {
        scope: match[1] as VariableScope | undefined,
        name: match[2],
        fallback: match[3],
      }
    : undefined;
}

function own(
  map: Record<string, string> | undefined,
  key: string
): string | undefined {
  return map && Object.prototype.hasOwnProperty.call(map, key)
    ? map[key]
    : undefined;
}

export function lookupVariable(
  name: string,
  scope: VariableScope | undefined,
  opts: ResolveOptions
): { source: VariableScope | 'request' | 'system'; value: string | undefined } {
  const environment = own(opts.envVars, name);
  const folder = own(opts.folderVars, name);
  const global = own(opts.globalVars, name);
  if (scope === 'env') return { source: scope, value: environment };
  if (scope === 'folder') return { source: scope, value: folder };
  if (scope === 'global') return { source: scope, value: global };
  const local = own(opts.requestVars, name);
  if (local !== undefined) return { source: 'request', value: local };
  if (environment !== undefined) return { source: 'env', value: environment };
  if (folder !== undefined) return { source: 'folder', value: folder };
  if (global !== undefined) return { source: 'global', value: global };
  const cached = own(opts.systemVars, name);
  const value = cached ?? resolveSystemVariable(name);
  if (opts.systemVars && value !== undefined && cached === undefined)
    opts.systemVars[name] = value;
  return { source: 'system', value };
}

export function resolveTemplate(
  input: string,
  opts: ResolveOptions = {}
): string {
  let output = input ?? '';
  for (let depth = 0; depth < (opts.maxDepth ?? 5); depth++) {
    const next = output.replace(
      templateVariable,
      (match, token: string, fallback?: string) => {
        const { name, scope } = parseVariableReference(token)!;
        const value = lookupVariable(name, scope, opts).value ?? fallback;
        if (value === undefined) return match;
        return opts.urlEncodeValues ? encodeURIComponent(value) : String(value);
      }
    );
    if (next === output) break;
    output = next;
  }
  return output;
}

export function resolveBodyVariables(
  body: ApiRequest['body'],
  resolve: (text: string) => string
): ApiRequest['body'] {
  if (!body) return body;
  const result = { ...body, content: resolve(body.content ?? '') };
  if (body.contentType) result.contentType = resolve(body.contentType);
  if (body.formDataFields)
    result.formDataFields = body.formDataFields.map((field) => ({
      ...field,
      key: resolve(field.key),
      value: field.type === 'text' ? resolve(field.value) : field.value,
    }));
  return result;
}
