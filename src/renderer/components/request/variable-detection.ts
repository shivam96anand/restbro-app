/**
 * Variable Detection and Resolution Utilities
 * Core functions for detecting {{variable}} syntax and resolving values
 */

import { Environment, Globals, Collection } from '../../../shared/types';
import {
  lookupVariable,
  parseVariableReference,
} from '../../../shared/template-variables';

/**
 * Builds folder variables by merging ancestor folder variables
 * Precedence: nearest folder (child) overrides distant folder (parent)
 */
export function buildFolderVars(
  collectionId: string | undefined,
  collections: Collection[]
): Record<string, string> {
  if (!collectionId) return {};

  const folderVars: Record<string, string> = {};
  const ancestorChain: Collection[] = [];

  // Build ancestor chain from child to root. `seen` guards against a corrupt
  // or imported tree where parentId forms a cycle.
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
 * Detects variables in text and returns their positions
 */
export function detectVariables(
  text: string
): Array<{ start: number; end: number; name: string }> {
  const variables: Array<{ start: number; end: number; name: string }> = [];
  const regex = /\{\{([^}]+)\}\}/g;
  let match;

  while ((match = regex.exec(text)) !== null) {
    variables.push({
      start: match.index,
      end: match.index + match[0].length,
      name: match[1].trim(),
    });
  }

  return variables;
}

/**
 * Resolves a variable name to its value from active environment, folder vars, and globals
 * Precedence: Request Local > Active Environment > Folder (ancestor chain) > Globals
 */
export function resolveVariable(
  variableName: string,
  activeEnvironment: Environment | undefined,
  globals: Globals,
  folderVars?: Record<string, string>,
  requestVars?: Record<string, string>
): { value: string | undefined; source: string; secret?: boolean } {
  const parsed = parseVariableReference(variableName);
  if (!parsed) return { value: undefined, source: 'Not defined' };
  const { source, value } = lookupVariable(parsed.name, parsed.scope, {
    requestVars,
    envVars: activeEnvironment?.variables,
    folderVars,
    globalVars: globals.variables,
  });
  if (value === undefined && parsed.fallback !== undefined)
    return { value: parsed.fallback, source: 'Default value' };
  if (value === undefined && !parsed.scope)
    return { value, source: 'Not defined' };
  if (source === 'env')
    return {
      value,
      ...(activeEnvironment?.variableSecrets?.[parsed.name] === true && {
        secret: true,
      }),
      source: activeEnvironment
        ? `Environment: ${activeEnvironment.name}`
        : 'Active environment',
    };
  if (source === 'request') return { value, source: 'Request variables' };
  if (source === 'folder') return { value, source: 'Folder variables' };
  if (source === 'global')
    return {
      value,
      ...(globals.variableSecrets?.[parsed.name] === true && { secret: true }),
      source: 'Global variables',
    };
  return { value, source: 'System variable' };
}
