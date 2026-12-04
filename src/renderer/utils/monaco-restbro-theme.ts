/** Monaco has one global token palette shared by all its standalone editors. */
import * as monaco from 'monaco-editor';
import { xmlTokenRules } from './monaco-xml-tokens';
import { forceInitialViewportTokenization } from '../components/request/monaco-tokenization';

let palette = '';

function activeTheme(): string {
  return document.getElementById('notepad-tab')?.classList.contains('active')
    ? 'restbro-notepad'
    : 'restbro-json';
}

function applyActiveTheme(): void {
  monaco.editor.setTheme(getRestbroMonacoTheme());
  // A palette switch resets the tokenizer even for one-line models. Finish
  // coloring all visible panes before returning to the browser for paint.
  for (const editor of monaco.editor.getEditors()) {
    if (editor.getDomNode()?.getClientRects().length) {
      forceInitialViewportTokenization(editor);
    }
  }
}

/** Defining an active theme invalidates tokens in *every* live model. Only
 * redefine it when the palette changes, never just because another tab opens. */
export function getRestbroMonacoTheme(): string {
  const style = getComputedStyle(document.documentElement);
  const hex = (name: string, fallback: string): string =>
    style.getPropertyValue(name).trim().replace('#', '') || fallback;
  const primary = hex('--primary-color', '14b8a6');
  const text = hex('--text-primary', 'ffffff');
  const background = hex('--bg-primary', '1a1a1a');
  const gutter = hex('--json-line-number', '6e6e6e');
  const next = [primary, text, background, gutter].join('/');
  if (palette !== next) {
    if (!palette) {
      // The registry and these listeners share the renderer's lifetime.
      document.addEventListener('theme-changed', applyActiveTheme);
      document.addEventListener('nav-tab-switched', applyActiveTheme);
    }
    palette = next;
    for (const notepad of [false, true]) {
      const bracket = notepad ? text : primary;
      const fontStyle = notepad ? '' : 'bold';
      monaco.editor.defineTheme(notepad ? 'restbro-notepad' : 'restbro-json', {
        base: 'vs-dark',
        inherit: true,
        rules: [
          { token: '', foreground: text },
          { token: 'string.key.json', foreground: primary, fontStyle: 'bold' },
          { token: 'string.value.json', foreground: text },
          { token: 'string.json', foreground: text },
          { token: 'number.json', foreground: text },
          { token: 'keyword.json', foreground: text },
          { token: 'delimiter.array.json', foreground: bracket, fontStyle },
          { token: 'delimiter.bracket.json', foreground: bracket, fontStyle },
          { token: 'delimiter.colon.json', foreground: text },
          { token: 'delimiter.comma.json', foreground: bracket },
          ...xmlTokenRules(primary, text),
        ],
        colors: {
          'editor.background': `#${background}`,
          'editor.foreground': `#${text}`,
          'editorLineNumber.foreground': `#${gutter}`,
          'editor.selectionBackground': '#404040',
          'editor.lineHighlightBackground': '#2d2d2d',
          'editorBracketHighlight.foreground1': `#${bracket}`,
          'editorBracketHighlight.foreground2': `#${bracket}`,
          'editorBracketHighlight.foreground3': `#${bracket}`,
          'editorBracketHighlight.foreground4': `#${bracket}`,
          'editorBracketHighlight.foreground5': `#${bracket}`,
          'editorBracketHighlight.foreground6': `#${bracket}`,
          'editorBracketPairGuide.activeBackground1': `#${bracket}`,
          'editorBracketPairGuide.activeBackground2': `#${bracket}`,
          'editorBracketPairGuide.activeBackground3': `#${bracket}`,
          'editorBracketPairGuide.activeBackground4': `#${bracket}`,
          'editorBracketPairGuide.activeBackground5': `#${bracket}`,
          'editorBracketPairGuide.activeBackground6': `#${bracket}`,
          'editorBracketHighlight.unexpectedBracket.foreground': `#${bracket}`,
          'scrollbarSlider.background': '#ffffff26',
          'scrollbarSlider.hoverBackground': `#${primary}66`,
          'scrollbarSlider.activeBackground': `#${primary}99`,
        },
      });
    }
  }
  return activeTheme();
}
