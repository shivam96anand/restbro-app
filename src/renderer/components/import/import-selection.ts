import type { Collection, Environment, Globals } from '../../../shared/types';

export interface ImportPreview {
  name: string;
  summary: { folders: number; requests: number; environments: number };
  rootFolder?: Collection;
  environments: Environment[];
  globals?: Globals;
}

export function collectRequestIds(node: Collection | undefined): string[] {
  if (!node) return [];
  if (node.type === 'request') return [node.id];
  return (node.children ?? []).flatMap(collectRequestIds);
}

/**
 * Clone a tree keeping only the selected requests and the folders that lead to
 * them. The root survives even when empty so the import keeps its container.
 */
export function filterTree(
  node: Collection,
  selected: ReadonlySet<string>,
  isRoot = true
): Collection | null {
  if (node.type === 'request') {
    return selected.has(node.id) ? { ...node } : null;
  }
  const children = (node.children ?? [])
    .map((child) => filterTree(child, selected, false))
    .filter((child): child is Collection => child !== null);
  if (children.length === 0 && !isRoot) return null;
  return { ...node, children };
}

function countFolders(node: Collection): number {
  return (node.children ?? []).reduce(
    (n, child) => n + (child.type === 'folder' ? 1 + countFolders(child) : 0),
    0
  );
}

/**
 * An environment can't be resolved without its parent, so selecting one brings
 * in its ancestors and deselecting one drops everything that inherits from it.
 */
export function setEnvironmentSelected(
  environments: Environment[],
  selected: Set<string>,
  id: string,
  on: boolean
): void {
  if (selected.has(id) === on) return;
  if (on) {
    selected.add(id);
    const parentId = environments.find((env) => env.id === id)?.parentId;
    if (parentId && environments.some((env) => env.id === parentId)) {
      setEnvironmentSelected(environments, selected, parentId, true);
    }
    return;
  }
  selected.delete(id);
  environments
    .filter((env) => env.parentId === id)
    .forEach((env) =>
      setEnvironmentSelected(environments, selected, env.id, false)
    );
}

/** Narrow a preview to the selected requests and environments. */
export function buildImportPayload(
  preview: ImportPreview,
  requestIds: ReadonlySet<string>,
  environmentIds: ReadonlySet<string>
): ImportPreview {
  const environments = preview.environments.filter((env) =>
    environmentIds.has(env.id)
  );
  // Importing only environments must not leave an empty collection behind.
  const skipCollection =
    requestIds.size === 0 && collectRequestIds(preview.rootFolder).length > 0;
  const rootFolder =
    preview.rootFolder && !skipCollection
      ? (filterTree(preview.rootFolder, requestIds) ?? undefined)
      : undefined;

  return {
    ...preview,
    rootFolder,
    environments,
    summary: {
      folders: rootFolder ? countFolders(rootFolder) : 0,
      requests: collectRequestIds(rootFolder).length,
      environments: environments.length,
    },
  };
}
