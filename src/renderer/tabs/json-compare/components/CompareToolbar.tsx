import React from 'react';
import Icon from './Icon';
import type { JsonCompareOptions } from '../../../../shared/types';

interface CompareToolbarProps {
  options: JsonCompareOptions;
  onChange: (options: JsonCompareOptions) => void;
  onSwap: () => void;
  onClear: () => void;
  onFormatBoth: () => void;
  onMinifyBoth: () => void;
  onSortKeysToggle: () => void;
  sortKeysActive: boolean;
  onToggleIgnorePaths: () => void;
  ignorePathsOpen: boolean;
  onExportMenu: (e: React.MouseEvent) => void;
  exportDisabled: boolean;
}

const CompareToolbar: React.FC<CompareToolbarProps> = ({
  options,
  onChange,
  onSwap,
  onClear,
  onFormatBoth,
  onMinifyBoth,
  onSortKeysToggle,
  sortKeysActive,
  onToggleIgnorePaths,
  ignorePathsOpen,
  onExportMenu,
  exportDisabled,
}) => {
  return (
    <div
      className="compare-tool-rail"
      role="group"
      aria-label="Comparison actions"
    >
      <div
        className="compare-quick-settings"
        role="group"
        aria-label="Comparison settings"
      >
        <label className="option-toggle">
          <input
            type="checkbox"
            checked={!!options.ignoreArrayOrder}
            onChange={(e) =>
              onChange({ ...options, ignoreArrayOrder: e.target.checked })
            }
          />
          <span>Ignore array order</span>
        </label>
        <label className="option-toggle">
          <input
            type="checkbox"
            checked={!!options.caseInsensitive}
            onChange={(e) =>
              onChange({ ...options, caseInsensitive: e.target.checked })
            }
          />
          <span>Case-insensitive strings</span>
        </label>
        <label className="option-toggle">
          <input
            type="checkbox"
            checked={!!options.ignoreStringWhitespace}
            onChange={(e) =>
              onChange({ ...options, ignoreStringWhitespace: e.target.checked })
            }
          />
          <span>Ignore string whitespace</span>
        </label>
      </div>
      <button
        className={`compare-action-btn compare-paths-btn ${ignorePathsOpen ? 'is-active' : ''}`}
        onClick={onToggleIgnorePaths}
        title="Edit ignored paths"
        aria-expanded={ignorePathsOpen}
        aria-controls="compare-ignored-paths"
      >
        <Icon name="filter" /> Ignore paths
        <Icon
          name={ignorePathsOpen ? 'chevron-up' : 'chevron-down'}
          className="compare-paths-chevron"
        />
      </button>
      <div className="compare-action-list">
        <button
          className="compare-action-btn"
          onClick={onFormatBoth}
          title="Pretty-print both editors (Cmd/Ctrl+Shift+F)"
          aria-label="Format both"
        >
          <Icon name="format" /> Format
        </button>
        <button
          className="compare-action-btn"
          onClick={onMinifyBoth}
          title="Minify both editors"
          aria-label="Minify both"
        >
          <Icon name="minify" /> Minify
        </button>
        <button
          className={`compare-action-btn ${sortKeysActive ? 'is-active' : ''}`}
          onClick={onSortKeysToggle}
          title="List differences in key order. Key order never affects equality."
          aria-pressed={sortKeysActive}
        >
          <Icon name="sort" /> Sort keys
        </button>
        <button
          className="compare-action-btn"
          onClick={onSwap}
          title="Swap sides"
          aria-label="Swap sides"
        >
          <Icon name="swap" /> Swap
        </button>
        <button
          className="compare-action-btn"
          onClick={onClear}
          title="Clear both editors"
          aria-label="Clear both"
        >
          <Icon name="clear" /> Clear
        </button>
        <button
          className="compare-action-btn"
          onClick={onExportMenu}
          disabled={exportDisabled}
          title="Export diff (JSON Patch / Markdown)"
          aria-label="Export diff"
          aria-haspopup="menu"
        >
          <Icon name="download" /> Export
        </button>
      </div>
    </div>
  );
};

export default CompareToolbar;
