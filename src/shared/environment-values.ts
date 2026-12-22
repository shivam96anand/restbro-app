import type { Globals, Environment, Collection } from './types';

export function enabled<T extends Globals | undefined>(scope: T): T {
  if (!scope?.variableDisabled) return scope;
  const variables = Object.fromEntries(
    Object.entries(scope.variables).filter(
      ([key]) => scope.variableDisabled?.[key] !== true
    )
  );
  return { ...scope, variables };
}

export const MASK = '••••••';

/** Never mutate a live scope while preparing a snippet or a shareable copy. */
export function publicValues(
  scope?: Globals,
  replacement = MASK
): Record<string, string> {
  if (!scope) return {};
  return Object.fromEntries(
    Object.entries(scope.variables ?? {}).map(([key, value]) => [
      key,
      scope.variableSecrets?.[key] === true ? replacement : value,
    ])
  );
}

export function exportScope<T extends Globals>(scope: T): T {
  return { ...scope, variables: publicValues(scope, '') };
}

export function chain(env: Environment, all: Environment[]): Environment[] {
  const result: Environment[] = [];
  const seen = new Set<string>();
  let current: Environment | undefined = env;
  while (current) {
    if (seen.has(current.id))
      throw new Error('Environment inheritance contains a cycle.');
    seen.add(current.id);
    result.unshift(current);
    const id: string | undefined = current.parentId;
    if (!id) break;
    current = all.find((e) => e.id === id);
    if (!current)
      throw new Error('Missing parent environment. Select another parent.');
  }
  return result;
}

export function effectiveEnvironment(
  all: Environment[],
  id?: string
): Environment | undefined {
  if (!id) return;
  const selected = all?.find((e) => e.id === id);
  if (!selected) return;
  if (!selected.parentId) return enabled(selected);
  const out: Environment = {
    ...selected,
    variables: {},
    variableSecrets: {},
    variableDescriptions: {},
    variableDisabled: {},
  };
  for (const scope of chain(selected, all)) {
    if (
      scope.protection === 'readonly' ||
      (!out.protection && scope.protection)
    )
      out.protection = scope.protection;
    for (const [key, value] of Object.entries(scope.variables)) {
      if (scope.variableDisabled?.[key]) continue;
      out.variables[key] = value;
      out.variableDescriptions![key] = scope.variableDescriptions?.[key] ?? '';
      out.variableSecrets![key] = scope.variableSecrets?.[key] === true;
    }
  }
  return out;
}

export function selectedEnvironment(
  state: {
    environments: Environment[];
    activeEnvironmentId?: string;
    collections: Pick<Collection, 'id' | 'parentId'>[];
  },
  collectionId?: string,
  explicit?: string
): Environment | undefined {
  let id = explicit ?? state.activeEnvironmentId;
  if (!id && explicit === undefined) {
    const seen = new Set<string>();
    while (collectionId && !seen.has(collectionId)) {
      seen.add(collectionId);
      id = state.environments?.find((e) =>
        e.defaultFor?.includes(collectionId!)
      )?.id;
      if (id) break;
      collectionId = state.collections?.find(
        (c) => c.id === collectionId
      )?.parentId;
    }
  }
  return effectiveEnvironment(state.environments, id);
}
