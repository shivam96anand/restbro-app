import type { Environment, Globals } from '../../../shared/types';
import { getSystemVariableDefinitions } from '../../../shared/system-variables';

export interface AutocompleteOption {
  name: string;
  value: string;
  source: 'Folder' | 'Environment' | 'Global' | 'System';
  reference: string;
}

export function getAllVariables(
  activeEnvironment: Environment | undefined,
  globals: Globals,
  folderVars: Record<string, string>
): AutocompleteOption[] {
  const options: AutocompleteOption[] = [];
  const seen = new Set<string>();
  for (const [scope, source, variables, secrets] of [
    [
      'env',
      'Environment',
      activeEnvironment?.variables ?? {},
      activeEnvironment?.variableSecrets,
    ],
    ['folder', 'Folder', folderVars, undefined],
    ['global', 'Global', globals.variables, globals.variableSecrets],
  ] as const) {
    for (const [name, value] of Object.entries(variables)) {
      options.push({
        name,
        source,
        reference: `@${scope}.${name}`,
        value: secrets?.[name] === true ? '••••••' : value,
      });
      seen.add(name);
    }
  }

  // System aliases remain available where a user variable does not shadow them.
  getSystemVariableDefinitions().forEach((definition) => {
    const sampleValue = definition.generator();
    const names = [definition.name, ...(definition.aliases || [])];
    names.forEach((name) => {
      if (!seen.has(name)) {
        options.push({
          name,
          reference: name,
          value: sampleValue,
          source: 'System',
        });
        seen.add(name);
      }
    });
  });

  return options;
}

/**
 * Filters options based on the search query
 */
export function filterOptions(
  options: AutocompleteOption[],
  query: string
): AutocompleteOption[] {
  if (!query) {
    return options;
  }

  const lowerQuery = query.toLowerCase();
  return options.filter(
    (option) =>
      option.name.toLowerCase().includes(lowerQuery) ||
      option.reference.toLowerCase().includes(lowerQuery)
  );
}

/** Range to replace when completing a new or existing placeholder. */
export function variableCompletionAt(
  text: string,
  cursor: number
):
  | {
      query: string;
      from: number;
      to: number;
      fallback: string;
    }
  | undefined {
  const from = text.lastIndexOf('{{', cursor - 2);
  if (from < 0 || from + 2 > cursor) return;
  const query = text.slice(from + 2, cursor).trimStart();
  if (!/^[\w@.-]*$/.test(query)) return;
  const rest = /^([\w@.-]*)(:[^{}]*)?\s*}}/.exec(text.slice(cursor));
  return {
    query,
    from,
    to: cursor + (rest?.[0].length ?? 0),
    fallback: rest?.[2] ?? '',
  };
}
