export interface Globals {
  variables: Record<string, string>;
  variableDescriptions?: Record<string, string>;
  /** Per-variable secret flag. When true, the value is masked in the UI. */
  variableSecrets?: Record<string, boolean>;
}

export interface Environment extends Globals {
  id: string;
  name: string;
}

/** Variable data needed by the request editor and code previews. */
export interface VariableContext {
  activeEnvironment?: Environment;
  globals: Globals;
  folderVars: Record<string, string>;
}
