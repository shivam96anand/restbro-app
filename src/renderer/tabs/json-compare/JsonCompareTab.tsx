/**
 * JSON Compare Tab — top-level orchestration component.
 *
 * Responsibilities:
 *  - load/persist UI state via main-process StoreManager
 *  - own the diff result via useJsonDiff (cancellable worker)
 *  - wire keyboard shortcuts + diff navigation
 *  - render toolbar, options panel, both editors, diff table
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import JsonEditor, { JsonEditorRef } from './components/JsonEditor';
import DiffTable, { DiffTableNavApi } from './components/DiffTable';
import CompareWorkspace from './components/CompareWorkspace';
import CompareHeader from './components/CompareHeader';
import CompareToolbar from './components/CompareToolbar';
import CompareOptionsPanel from './components/CompareOptionsPanel';
import { useJsonDiff } from './hooks/useJsonDiff';
import { useCompareInputs } from './hooks/useCompareInputs';
import { useCompareShortcuts } from './hooks/useCompareShortcuts';
import { diffRowsToJsonPatch, diffRowsToMarkdown } from './utils/exportDiff';
import './styles.css';

/** Best-effort clipboard write that survives Electron sandboxes. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Trigger a browser download with the given text contents. */
function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const JsonCompareTab: React.FC = () => {
  const [leftValid, setLeftValid] = useState(true);
  const [rightValid, setRightValid] = useState(true);
  const [ignorePathsOpen, setIgnorePathsOpen] = useState(false);
  const [exportMenu, setExportMenu] = useState<{
    x: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const [exportToast, setExportToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setExportToast(msg);
    setTimeout(() => setExportToast(null), 2200);
  }, []);

  const {
    loaded,
    state,
    setState,
    setLeft,
    setRight,
    clearBoth,
    undoClear,
    cleared,
    handleFormatBoth,
    handleMinifyBoth,
    swap,
    dropFile,
  } = useCompareInputs(showToast);

  const leftEditorRef = useRef<JsonEditorRef>(null);
  const rightEditorRef = useRef<JsonEditorRef>(null);
  const tableRef = useRef<DiffTableNavApi>(null);

  const compareOptions = state.options;

  const { status, result, error, compute } = useJsonDiff(
    state.leftJson,
    state.rightJson,
    leftValid && !state.leftTruncated,
    rightValid && !state.rightTruncated,
    { compareOptions }
  );

  const handleNavigate = useCallback((path: string, side: 'left' | 'right') => {
    if (side === 'left') leftEditorRef.current?.revealPath(path);
    else rightEditorRef.current?.revealPath(path);
  }, []);

  const handleNextDiff = useCallback(() => tableRef.current?.step(1), []);
  const handlePrevDiff = useCallback(() => tableRef.current?.step(-1), []);

  const handleSortKeysToggle = () => {
    setState((s) => ({
      ...s,
      options: { ...(s.options || {}), sortKeys: !s.options?.sortKeys },
    }));
  };

  useCompareShortcuts({
    onCompare: compute,
    onUndoClear: cleared ? undoClear : undefined,
    onNextDiff: handleNextDiff,
    onPrevDiff: handlePrevDiff,
    onFormatBoth: handleFormatBoth,
  });

  // ---------- export ----------
  useEffect(() => setExportMenu(null), [result]);
  const openExportMenu = useCallback((e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const vertical =
      rect.top < window.innerHeight / 2
        ? { top: rect.top }
        : { bottom: window.innerHeight - rect.bottom };
    setExportMenu({ x: rect.right + 6, ...vertical });
  }, []);

  const buildExportPayload = useCallback(
    (
      kind: 'patch' | 'markdown'
    ): { text: string; mime: string; ext: string } => {
      if (!result) return { text: '', mime: 'text/plain', ext: 'txt' };
      if (kind === 'markdown') {
        return {
          text: diffRowsToMarkdown(result.rows, {
            leftLabel: state.leftLabel,
            rightLabel: state.rightLabel,
          }),
          mime: 'text/markdown',
          ext: 'md',
        };
      }
      return {
        text: JSON.stringify(diffRowsToJsonPatch(result.rows), null, 2),
        mime: 'application/json',
        ext: 'json',
      };
    },
    [result, state.leftLabel, state.rightLabel]
  );

  const handleExportCopy = useCallback(
    async (kind: 'patch' | 'markdown') => {
      const { text } = buildExportPayload(kind);
      if (!text) return;
      const ok = await copyText(text);
      setExportMenu(null);
      showToast(
        ok
          ? `Copied ${kind === 'patch' ? 'JSON Patch' : 'Markdown'} to clipboard`
          : 'Copy failed — try Save to file instead'
      );
    },
    [buildExportPayload, showToast]
  );

  const handleExportDownload = useCallback(
    (kind: 'patch' | 'markdown') => {
      const { text, mime, ext } = buildExportPayload(kind);
      if (!text) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      downloadText(`json-diff-${stamp}.${ext}`, text, mime);
      setExportMenu(null);
      showToast(`Saved ${kind === 'patch' ? 'JSON Patch' : 'Markdown'} file`);
    },
    [buildExportPayload, showToast]
  );

  // Close export menu on outside click / Escape.
  useEffect(() => {
    if (!exportMenu) return;
    const onDocClick = (ev: MouseEvent): void => {
      const target = ev.target as Element | null;
      if (target && target.closest('.export-menu')) return;
      setExportMenu(null);
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') setExportMenu(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [exportMenu]);

  function copySide(side: 'left' | 'right') {
    const text = side === 'left' ? state.leftJson : state.rightJson;
    void copyText(text).then((ok) =>
      showToast(
        ok ? `${side === 'left' ? 'Left' : 'Right'} JSON copied` : 'Copy failed'
      )
    );
  }

  // ---------- derived ----------
  const stats = result?.stats;
  const totalDiffs = result?.rows.length ?? 0;
  const identical =
    leftValid &&
    rightValid &&
    state.leftJson.trim() !== '' &&
    state.rightJson.trim() !== '' &&
    status === 'success' &&
    totalDiffs === 0;

  const decorationsLeft = useMemo(
    () => result?.leftDecorations || [],
    [result?.leftDecorations]
  );
  const decorationsRight = useMemo(
    () => result?.rightDecorations || [],
    [result?.rightDecorations]
  );

  const resizeDifferences = useCallback(
    (differencesPercent: number) =>
      setState((s) => ({ ...s, differencesPercent })),
    [setState]
  );

  if (!loaded) return null;

  return (
    <div className="json-compare-container">
      {result && exportMenu && (
        <div
          className="export-menu"
          role="menu"
          aria-label="Export diff"
          style={{
            position: 'fixed',
            top: exportMenu.top,
            bottom: exportMenu.bottom,
            left: exportMenu.x,
            zIndex: 1000,
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => handleExportCopy('patch')}
          >
            <span className="export-menu-title">Copy as JSON Patch</span>
            <span className="export-menu-sub">RFC 6902 — to clipboard</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => handleExportCopy('markdown')}
          >
            <span className="export-menu-title">Copy as Markdown</span>
            <span className="export-menu-sub">Table — to clipboard</span>
          </button>
          <div className="export-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => handleExportDownload('patch')}
          >
            <span className="export-menu-title">Save JSON Patch…</span>
            <span className="export-menu-sub">Download .json file</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="export-menu-item"
            onClick={() => handleExportDownload('markdown')}
          >
            <span className="export-menu-title">Save Markdown…</span>
            <span className="export-menu-sub">Download .md file</span>
          </button>
        </div>
      )}

      {exportToast && (
        <div className="export-toast" role="status" aria-live="polite">
          {exportToast}
        </div>
      )}

      {ignorePathsOpen && (
        <CompareOptionsPanel
          options={compareOptions || {}}
          onChange={(next) =>
            setState((s) => ({ ...s, options: { ...s.options, ...next } }))
          }
        />
      )}

      <CompareWorkspace
        percent={state.differencesPercent ?? 50}
        onResize={resizeDifferences}
        editors={
          <>
            <div className="editor-pane">
              <JsonEditor
                ref={leftEditorRef}
                side="left"
                onCopy={() => copySide('left')}
                value={state.leftJson}
                onChange={setLeft}
                label={state.leftLabel || 'Left'}
                decorations={decorationsLeft}
                onValidityChange={setLeftValid}
                onDropFile={(file) => void dropFile('left', file)}
              />
            </div>
            <div className="compare-middle">
              <CompareHeader
                total={totalDiffs}
                stats={stats}
                truncated={!!(state.leftTruncated || state.rightTruncated)}
              />

              <CompareToolbar
                options={compareOptions || {}}
                onChange={(options) => setState((s) => ({ ...s, options }))}
                onSwap={swap}
                onClear={clearBoth}
                onFormatBoth={handleFormatBoth}
                onMinifyBoth={handleMinifyBoth}
                onSortKeysToggle={handleSortKeysToggle}
                sortKeysActive={!!compareOptions?.sortKeys}
                onToggleIgnorePaths={() => setIgnorePathsOpen((o) => !o)}
                ignorePathsOpen={ignorePathsOpen}
                onExportMenu={openExportMenu}
                exportDisabled={!result || result.rows.length === 0}
              />
            </div>
            <div className="editor-pane">
              <JsonEditor
                ref={rightEditorRef}
                side="right"
                onCopy={() => copySide('right')}
                value={state.rightJson}
                onChange={setRight}
                label={state.rightLabel || 'Right'}
                decorations={decorationsRight}
                onValidityChange={setRightValid}
                onDropFile={(file) => void dropFile('right', file)}
              />
            </div>
          </>
        }
      >
        {state.leftTruncated || state.rightTruncated ? (
          <div className="empty-state empty-state--error">
            <p>
              Saved JSON is incomplete. Reload the original{' '}
              {state.leftTruncated && state.rightTruncated
                ? 'documents'
                : state.leftTruncated
                  ? 'left document'
                  : 'right document'}{' '}
              to compare.
            </p>
          </div>
        ) : !leftValid || !rightValid ? (
          <div className="empty-state">
            <p>Fix JSON errors to see differences</p>
          </div>
        ) : status === 'error' ? (
          <div className="empty-state empty-state--error">
            <p>Compare failed: {error || 'Unknown error'}</p>
          </div>
        ) : !state.leftJson.trim() || !state.rightJson.trim() ? (
          <div className="empty-state">
            <p>Enter JSON in both panes to see differences</p>
            {cleared && (
              <button
                type="button"
                className="compare-action-btn undo-clear"
                onClick={undoClear}
              >
                Undo clear
              </button>
            )}
          </div>
        ) : !result ? (
          <div className="empty-state" role="status">
            <p>Comparing…</p>
          </div>
        ) : identical ? (
          <div className="empty-state empty-state--success">
            <p>✓ Both documents are identical</p>
          </div>
        ) : (
          <DiffTable
            ref={tableRef}
            rows={result?.rows || []}
            onNavigate={handleNavigate}
            searchFilter={state.tableFilter}
            onSearchFilterChange={(v) =>
              setState((s) => ({ ...s, tableFilter: v }))
            }
            valueFilter={state.valueFilter || ''}
            onValueFilterChange={(v) =>
              setState((s) => ({ ...s, valueFilter: v }))
            }
            selectedTypes={state.selectedTypes}
            onSelectedTypesChange={(types) =>
              setState((s) => ({ ...s, selectedTypes: types }))
            }
          />
        )}
      </CompareWorkspace>
    </div>
  );
};

export default JsonCompareTab;
