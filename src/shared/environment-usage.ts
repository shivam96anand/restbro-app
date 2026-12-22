import {
  templateVariable,
  parseVariableReference,
  lookupVariable,
  ResolveOptions,
} from './template-variables';
import type { ApiRequest, Globals, Collection, RequestTab } from './types';

type VariableReference = NonNullable<
  ReturnType<typeof parseVariableReference>
> & { raw: string };
interface InspectedVariable {
  key: string;
  source: string;
  value?: string;
  problem?: string;
}
export type VariableOwner = 'env' | 'global';

export function references(text: string): VariableReference[] {
  return Array.from(text.matchAll(templateVariable), (m) => ({
    raw: m[0],
    ...parseVariableReference(m[1])!,
    fallback: m[2],
  }));
}

/** Operate only on templated request inputs. Preserve IDs, paths, history and literal response bodies. */
export function mapInputs(
  request: ApiRequest,
  map: (s: string) => string
): ApiRequest {
  const dictionary = (
    values: Record<string, string>,
    keys = true
  ): Record<string, string> => {
    const entries = Object.entries(values).map(([k, v]) => [
      keys ? map(k) : k,
      typeof v === 'string' ? map(v) : v,
    ]);
    const out = Object.fromEntries(entries);
    if (Object.keys(out).length < entries.length)
      throw new Error('Renaming would overwrite a header or parameter.');
    return out;
  };
  const fields = (pairs: ApiRequest['headers']): ApiRequest['headers'] =>
    Array.isArray(pairs)
      ? pairs.map((p) => ({ ...p, key: map(p.key), value: map(p.value) }))
      : dictionary(pairs);
  const out = {
    ...request,
    url: map(request.url),
    headers: fields(request.headers ?? {}),
  };
  if (request.params) out.params = fields(request.params);
  if (request.variables) out.variables = dictionary(request.variables, false);
  if (request.auth)
    out.auth = {
      ...request.auth,
      config: dictionary(request.auth.config ?? {}),
    };
  if (request.body) {
    const body = request.body;
    out.body = { ...body, content: map(body.content ?? '') };
    if (body.contentType) out.body.contentType = map(body.contentType);
    if (body.formDataFields)
      out.body.formDataFields = body.formDataFields.map((p) => ({
        ...p,
        key: map(p.key),
        value: p.type === 'text' ? map(p.value) : p.value,
      }));
  }
  return out;
}

export function requestReferences(request: ApiRequest): VariableReference[] {
  const refs: ReturnType<typeof references> = [];
  mapInputs(request, (s) => {
    if (s?.includes('{{')) refs.push(...references(s));
    return s;
  });
  return refs;
}

export function inspectReferences(
  request: ApiRequest,
  opts: ResolveOptions
): InspectedVariable[] {
  const rows = new Map<string, InspectedVariable>();
  const visit = (
    ref: ReturnType<typeof references>[number],
    path: Set<string>
  ): void => {
    const id = ref.raw;
    if (path.has(id)) {
      for (const item of path) {
        const row = rows.get(item);
        if (row) row.problem = 'Circular reference';
      }
      return;
    }
    if (rows.has(id)) return;
    const { value, source } = lookupVariable(ref.name, ref.scope, opts);
    const result = value ?? ref.fallback;
    rows.set(id, {
      key: id,
      source:
        value === undefined
          ? ref.fallback !== undefined
            ? 'fallback'
            : (ref.scope ?? 'unresolved')
          : source,
      value: result,
      problem:
        result === undefined
          ? 'Undefined'
          : result === ''
            ? 'Empty'
            : undefined,
    });
    if (result && path.size < 32)
      references(result).forEach((next) => visit(next, new Set([...path, id])));
  };
  requestReferences(request).forEach((ref) => visit(ref, new Set()));
  return Array.from(rows.values());
}

export interface Workspace {
  collections: Collection[];
  tabs: RequestTab[];
  active?: RequestTab;
  open: (request: ApiRequest, collectionId?: string) => void;
  save: () => void;
}

export function requestList(
  workspace: Workspace
): { request: ApiRequest; collectionId?: string }[] {
  const list: { request: ApiRequest; collectionId?: string }[] = [];
  const visit = (items: Collection[]): void =>
    items.forEach((c) => {
      if (c.request) list.push({ request: c.request, collectionId: c.id });
      if (c.children) visit(c.children);
    });
  visit(workspace.collections);
  workspace.tabs.forEach((t) =>
    [t.request, t.restDraft, t.soapDraft].forEach((request) => {
      if (request) list.push({ request, collectionId: t.collectionId });
    })
  );
  return list;
}

export function usesKey(
  request: ApiRequest,
  key: string,
  scope: VariableOwner
): boolean {
  return requestReferences(request).some(
    (ref) =>
      ref.name === key &&
      (ref.scope === scope ||
        (!ref.scope &&
          !Object.prototype.hasOwnProperty.call(request.variables ?? {}, key)))
  );
}

export function renameReferences(
  text: string,
  key: string,
  to: string,
  owner: VariableOwner,
  unqualified = true
): string {
  return text.replace(templateVariable, (match, token: string) => {
    const ref = parseVariableReference(token)!;
    if (ref.name !== key || (ref.scope ? ref.scope !== owner : !unqualified))
      return match;
    return match.replace(token, ref.scope ? '@' + ref.scope + '.' + to : to);
  });
}

export function renameWorkspace(
  workspace: Workspace,
  scopes: Globals[],
  owner: VariableOwner,
  key: string,
  to: string,
  otherScopes: Globals[] = []
): void {
  const has = (scope: Globals): boolean =>
    Object.prototype.hasOwnProperty.call(scope.variables, key);
  if (scopes.some((s) => Object.prototype.hasOwnProperty.call(s.variables, to)))
    throw new Error('That name already exists in this scope.');
  // A bare reference may resolve to another scope as the user switches
  // environments. Refuse ambiguous renames before changing any live object.
  const conflicts = [
    ...otherScopes,
    ...workspace.collections
      .filter((c) => c.type === 'folder' && c.variables)
      .map((c) => ({ variables: c.variables! })),
  ];
  const ambiguous = conflicts.some(
    (s) => has(s) || Object.prototype.hasOwnProperty.call(s.variables, to)
  );
  const check = (text: string): void => {
    if (ambiguous && references(text).some((r) => !r.scope && r.name === key))
      throw new Error(
        'This key overlaps another scope. Qualify ambiguous references before renaming.'
      );
  };
  for (const scope of [...scopes, ...otherScopes])
    Object.values(scope.variables).forEach(check);
  const changes = new Map<ApiRequest, ApiRequest>();
  for (const { request } of requestList(workspace)) {
    if (!usesKey(request, key, owner)) continue;
    const local = request.variables ?? {};
    if (Object.prototype.hasOwnProperty.call(local, to))
      throw new Error('A request already defines that name.');
    if (ambiguous && !Object.prototype.hasOwnProperty.call(local, key))
      requestReferences(request).forEach((r) => check(r.raw));
    changes.set(
      request,
      mapInputs(request, (text) =>
        renameReferences(
          text,
          key,
          to,
          owner,
          !Object.prototype.hasOwnProperty.call(local, key)
        )
      )
    );
  }
  for (const scope of scopes) {
    if (has(scope)) {
      for (const record of [
        scope.variables,
        scope.variableDescriptions,
        scope.variableSecrets,
        scope.variableDisabled,
      ]) {
        if (record && Object.prototype.hasOwnProperty.call(record, key)) {
          Object.assign(record, { [to]: record[key] });
          delete record[key];
        }
      }
    }
    for (const [name, value] of Object.entries(scope.variables)) {
      scope.variables[name] = renameReferences(value, key, to, owner);
    }
  }
  for (const scope of otherScopes) {
    for (const [name, value] of Object.entries(scope.variables))
      scope.variables[name] = renameReferences(value, key, to, owner);
  }
  changes.forEach((next, request) => Object.assign(request, next));
}
