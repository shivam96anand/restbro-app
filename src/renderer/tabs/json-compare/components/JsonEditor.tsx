/**
 * Monaco-based JSON editor with validation and diff highlighting.
 *
 * - Theme is registered once at module scope (avoids per-mount re-registration).
 * - Validation is debounced.
 * - Decorations are applied with stable identity to avoid extra deltaDecorations work.
 * - Supports drop-file via the onDropFile prop.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as monaco from 'monaco-editor';
import { getRestbroMonacoTheme } from '../../../utils/monaco-restbro-theme';
import {
  parseJsonErrorOffset,
  validateJsonText,
} from '../../../components/request/json-error-position';
import type { DiffDecoration } from '../types';
import { findTextRangeForPath } from '../utils/diffMap';
import Icon from './Icon';
import './JsonEditor.css';

interface JsonEditorProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  side: 'left' | 'right';
  onCopy: () => void;
  decorations: DiffDecoration[];
  onValidityChange: (valid: boolean, error?: string) => void;
  onDropFile?: (file: File) => void;
}

export interface JsonEditorRef {
  revealPath: (path: string) => void;
  focusEditor: () => void;
}

function errorPosition(model: monaco.editor.ITextModel, message: string) {
  const offset = parseJsonErrorOffset(message);
  if (offset !== null) return model.getPositionAt(offset);
  if (/unexpected end of JSON/i.test(message))
    return model.getPositionAt(model.getValueLength());
  const marker = monaco.editor
    .getModelMarkers({ resource: model.uri })
    .find((item) => item.severity === monaco.MarkerSeverity.Error);
  return marker
    ? new monaco.Position(marker.startLineNumber, marker.startColumn)
    : null;
}

const JsonEditor = forwardRef<JsonEditorRef, JsonEditorProps>(
  (
    {
      value,
      onChange,
      label,
      side,
      onCopy,
      decorations,
      onValidityChange,
      onDropFile,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
    const decorationsRef = useRef<string[]>([]);
    const errorDecorationsRef = useRef<string[]>([]);
    const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
      null
    );
    const [errorMsg, setErrorMsg] = useState('');
    const [isDragging, setIsDragging] = useState(false);

    const validateJson = useCallback(
      (text: string) => {
        const { valid, error } = validateJsonText(text);
        setErrorMsg(error ?? '');
        if (error) addErrorDecoration(error);
        else clearErrorDecorations();
        onValidityChange(valid, error);
      },
      [onValidityChange]
    );

    const scheduleValidate = useCallback(
      (text: string) => {
        if (validationTimerRef.current)
          clearTimeout(validationTimerRef.current);
        validationTimerRef.current = setTimeout(() => validateJson(text), 200);
      },
      [validateJson]
    );

    const clearErrorDecorations = () => {
      if (!editorRef.current) return;
      errorDecorationsRef.current = editorRef.current.deltaDecorations(
        errorDecorationsRef.current,
        []
      );
    };

    const addErrorDecoration = (errorMessage: string) => {
      if (!editorRef.current) return;
      const model = editorRef.current.getModel();
      if (!model) return;
      const pos = errorPosition(model, errorMessage);
      if (!pos) {
        clearErrorDecorations();
        return;
      }
      errorDecorationsRef.current = editorRef.current.deltaDecorations(
        errorDecorationsRef.current,
        [
          {
            range: new monaco.Range(
              pos.lineNumber,
              pos.column,
              pos.lineNumber,
              pos.column + 1
            ),
            options: {
              className: 'json-error-decoration',
              glyphMarginClassName: 'json-error-glyph',
              inlineClassName: 'json-error-inline',
              minimap: {
                color: '#f85149',
                position: monaco.editor.MinimapPosition.Inline,
              },
            },
          },
        ]
      );
    };

    /** Jump the caret to the reported syntax error. */
    const revealError = () => {
      const editor = editorRef.current;
      const model = editor?.getModel();
      if (!editor || !model) return;
      const pos = errorPosition(model, errorMsg);
      if (pos) {
        editor.setPosition(pos);
        editor.revealPositionInCenterIfOutsideViewport(pos);
      }
      editor.focus();
    };

    // ---------- mount Monaco ----------
    useEffect(() => {
      if (!containerRef.current) return;

      const editor = monaco.editor.create(containerRef.current, {
        value,
        language: 'json',
        theme: getRestbroMonacoTheme(),
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        scrollbar: {
          verticalScrollbarSize: 12,
          horizontalScrollbarSize: 12,
          useShadows: false,
        },
        // Copy as plain text only (no syntax-highlighted HTML on the clipboard).
        copyWithSyntaxHighlighting: false,
        ariaLabel: `${side === 'left' ? 'Left' : 'Right'} JSON editor`,
        fontSize: 12,
        lineHeight: 19,
        padding: { top: 8, bottom: 8 },
        renderLineHighlightOnlyWhenFocus: true,
        lineNumbers: 'on',
        folding: true,
        formatOnPaste: true,
        formatOnType: true,
        fontFamily: "'Monaco', 'Menlo', 'Ubuntu Mono', monospace",
        glyphMargin: false,
        lineDecorationsWidth: 4,
        lineNumbersMinChars: 3,
        bracketPairColorization: { enabled: false },
      });
      editorRef.current = editor;

      const changeDisposable = editor.onDidChangeModelContent(() => {
        const newValue = editor.getValue();
        onChange(newValue);
        scheduleValidate(newValue);
      });
      validateJson(value);

      return () => {
        changeDisposable.dispose();
        editor.dispose();
        if (validationTimerRef.current)
          clearTimeout(validationTimerRef.current);
      };
    }, []);

    // ---------- sync prop value into editor ----------
    useEffect(() => {
      if (editorRef.current && editorRef.current.getValue() !== value) {
        editorRef.current.setValue(value);
        validateJson(value);
      }
    }, [value, validateJson]);

    // ---------- apply diff decorations ----------
    useEffect(() => {
      if (!editorRef.current) return;
      const monacoDecorations = decorations.map((dec) => ({
        range: new monaco.Range(
          dec.startLine,
          dec.startColumn,
          dec.endLine,
          dec.endColumn
        ),
        options: {
          className: `diff-${dec.type}`,
          isWholeLine: false,
          inlineClassName: `diff-inline-${dec.type}`,
        },
      }));
      decorationsRef.current = editorRef.current.deltaDecorations(
        decorationsRef.current,
        monacoDecorations
      );
    }, [decorations]);

    // ---------- imperative API ----------
    useImperativeHandle(ref, () => ({
      revealPath: (path: string) => {
        const editor = editorRef.current;
        if (!editor) return;
        const model = editor.getModel();
        if (!model) return;

        const segments =
          path === ''
            ? []
            : path
                .slice(1)
                .split('/')
                .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

        if (segments.length === 0) {
          editor.revealLine(1, monaco.editor.ScrollType.Smooth);
          editor.focus();
          return;
        }

        let targetRange: monaco.Range | null = null;

        const exact = findTextRangeForPath(model.getValue(), path);
        if (exact) {
          targetRange = new monaco.Range(
            exact.startLine,
            exact.startColumn,
            exact.endLine,
            exact.endColumn
          );
        } else {
          // Fallback: key-name walk (best effort).
          const lineCount = model.getLineCount();
          let searchStartLine = 1;
          for (const seg of segments) {
            if (!isNaN(Number(seg))) continue;
            const searchRange = new monaco.Range(
              searchStartLine,
              1,
              lineCount,
              model.getLineMaxColumn(lineCount)
            );
            const escaped = seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const matches = model.findMatches(
              `"${escaped}"\\s*:`,
              searchRange,
              true,
              false,
              null,
              false
            );
            if (matches.length === 0) break;
            targetRange = matches[0].range;
            searchStartLine = targetRange.startLineNumber + 1;
          }
        }

        if (targetRange) {
          editor.revealRangeInCenter(
            targetRange,
            monaco.editor.ScrollType.Smooth
          );
          editor.setSelection(targetRange);
        }
        editor.focus();
      },
      focusEditor: () => editorRef.current?.focus(),
    }));

    // ---------- drag-drop ----------
    const handleDragOver = (e: React.DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer.types.includes('Files')) setIsDragging(true);
    };
    const handleDragLeave = (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
    };
    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const f = e.dataTransfer.files?.[0];
      if (f && onDropFile) onDropFile(f);
    };

    return (
      <div
        data-side={side}
        className={`json-editor-wrapper ${isDragging ? 'is-dragging' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="json-editor-header">
          <Icon
            name={side === 'left' ? 'pane-left' : 'pane-right'}
            className="editor-side-icon"
          />
          <span className="editor-label" title={label}>
            {label}
          </span>
          <button
            type="button"
            className="compare-action-btn compare-copy"
            title={`Copy ${side} JSON`}
            aria-label={`Copy ${side} JSON`}
            onClick={onCopy}
            disabled={!value}
          >
            <Icon name="copy" /> Copy
          </button>
        </div>
        <div className="json-editor-feedback" role="status" aria-atomic="true">
          {errorMsg && (
            <button
              type="button"
              className="json-editor-error"
              title={`Focus ${side} JSON editor: ${errorMsg}`}
              onClick={revealError}
            >
              <Icon name="alert" />
              <span>
                <strong>Invalid JSON</strong> {errorMsg}
              </span>
            </button>
          )}
        </div>
        <div ref={containerRef} className="monaco-container" />
        {isDragging && (
          <div className="json-editor-drop-overlay" aria-hidden="true">
            Drop file to load JSON
          </div>
        )}
      </div>
    );
  }
);

JsonEditor.displayName = 'JsonEditor';

export default JsonEditor;
