import * as monaco from 'monaco-editor';
import type { NotepadTab } from '../../../shared/types';
import { monacoLanguageFor } from './notepad-language';

/** Editors belong to panes, but undo history belongs to the document. Only
 * materialize visited tabs and release their Monaco resources on close. */
export class NotepadModels {
  private readonly models = new Map<string, monaco.editor.ITextModel>();

  get(tab: NotepadTab, tabSize: number): monaco.editor.ITextModel {
    let model = this.models.get(tab.id);
    const language = monacoLanguageFor(tab.language, tab.content);
    if (!model) {
      model = monaco.editor.createModel(tab.content, language);
      this.models.set(tab.id, model);
    } else if (model.getLanguageId() !== language)
      monaco.editor.setModelLanguage(model, language);
    model.updateOptions({ tabSize, insertSpaces: true });
    return model;
  }

  replace(id: string, text: string): void {
    const model = this.models.get(id);
    if (!model) return;
    model.pushStackElement();
    model.pushEditOperations(
      null,
      [{ range: model.getFullModelRange(), text }],
      () => null
    );
    model.pushStackElement();
  }

  retain(tabs: NotepadTab[]): void {
    const live = new Set(tabs.map((t) => t.id));
    for (const [id, model] of this.models) {
      if (live.has(id)) continue;
      this.models.delete(id);
      model.dispose();
    }
  }
}
