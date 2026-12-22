export interface Globals {
  variables: Record<string, string>;
  variableDescriptions?: Record<string, string>;
  /** Per-variable secret flag. When true, the value is masked in the UI. */
  variableSecrets?: Record<string, boolean>;
  variableDisabled?: Record<string, boolean>;
}

export interface Environment extends Globals {
  id: string;
  name: string;
  color?: string;
  parentId?: string;
  protection?: 'confirm' | 'readonly';
  defaultFor?: string[];
}

/** Variable data needed by the request editor and code previews. */
export interface VariableContext {
  activeEnvironment?: Environment;
  globals: Globals;
  folderVars: Record<string, string>;
}

export type VaultImport = {
  provider: '1password' | 'bitwarden';
  reference: string;
  key: string;
  environmentId?: string;
};
export type EnvironmentResult = { ok: true } | { ok: false; error?: string };
export type DotenvImport =
  | { ok: true; values: Record<string, string> }
  | { ok: false; error?: string };
