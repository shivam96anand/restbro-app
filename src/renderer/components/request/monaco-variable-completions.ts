import * as monaco from 'monaco-editor';
import type { VariableContext } from '../../../shared/types';
import {
  filterOptions,
  getAllVariables,
  variableCompletionAt,
} from './variable-options';

/** Register only for this editable request model; response and Notepad editors
 * share the same language registry. Fetch variables when the picker is opened. */
export function registerVariableCompletions(
  editor: monaco.editor.IStandaloneCodeEditor,
  context: () => VariableContext
): void {
  const owner = editor.getModel();
  if (!owner) return;
  const provider = monaco.languages.registerCompletionItemProvider(
    owner.getLanguageId(),
    {
      triggerCharacters: ['{', '@', '.'],
      provideCompletionItems(model, position) {
        if (model !== owner) return;
        const { column, lineNumber } = position;
        const line = model.getLineContent(lineNumber);
        const token = variableCompletionAt(line, column - 1);
        if (!token) return;
        const range = new monaco.Range(
          lineNumber,
          token.from + 1,
          lineNumber,
          token.to + 1
        );
        const { activeEnvironment, globals, folderVars } = context();
        return {
          suggestions: filterOptions(
            getAllVariables(activeEnvironment, globals, folderVars),
            token.query
          ).map((item) => ({
            label: { label: item.name, description: item.source },
            kind: monaco.languages.CompletionItemKind.Variable,
            filterText:
              '{{' + (token.query.startsWith('@') ? item.reference : item.name),
            insertText: '{{' + item.reference + token.fallback + '}}',
            range,
          })),
        };
      },
    }
  );
  editor.onDidDispose(() => provider.dispose());
}
