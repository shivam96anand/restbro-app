/** @vitest-environment jsdom */
import { expect, it, vi } from 'vitest';
import { getRestbroMonacoTheme } from '../monaco-restbro-theme';
import * as monaco from 'monaco-editor';

vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn(), getEditors: () => [] },
}));

it('preserves open model tokens on editor creation and follows the visible tab and palette', () => {
  document.body.innerHTML = '<section id="notepad-tab"></section>';
  document.documentElement.style.setProperty('--primary-color', '#14b8a6');
  expect(getRestbroMonacoTheme()).toBe('restbro-json');
  getRestbroMonacoTheme();
  expect(monaco.editor.defineTheme).toHaveBeenCalledTimes(2);

  document.getElementById('notepad-tab')!.classList.add('active');
  document.dispatchEvent(new Event('nav-tab-switched'));
  expect(monaco.editor.setTheme).toHaveBeenLastCalledWith('restbro-notepad');
  document.getElementById('notepad-tab')!.classList.remove('active');
  document.dispatchEvent(new Event('nav-tab-switched'));
  expect(monaco.editor.setTheme).toHaveBeenLastCalledWith('restbro-json');
  expect(monaco.editor.defineTheme).toHaveBeenCalledTimes(2);

  document.documentElement.style.setProperty('--primary-color', '#f97316');
  document.dispatchEvent(new Event('theme-changed'));
  const definitions = vi.mocked(monaco.editor.defineTheme).mock.calls;
  expect(definitions).toHaveLength(4);
  const [, { rules }] = definitions[2];
  expect(rules).toContainEqual({
    token: 'string.key.json',
    foreground: 'f97316',
    fontStyle: 'bold',
  });
});
