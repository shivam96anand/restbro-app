import React from 'react';
import type { JsonCompareOptions } from '../../../../shared/types';

interface CompareOptionsPanelProps {
  options: JsonCompareOptions;
  onChange: (next: JsonCompareOptions) => void;
}

const CompareOptionsPanel: React.FC<CompareOptionsPanelProps> = ({
  options,
  onChange,
}) => {
  const ignorePathsText = (options.ignorePaths || []).join('\n');

  return (
    <div
      id="compare-ignored-paths"
      className="compare-options-panel"
      role="region"
      aria-label="Ignore paths"
    >
      <div className="options-row options-row--ignore-paths">
        <label className="ignore-paths-label" htmlFor="ignore-paths-textarea">
          Ignore paths (one per line, supports <code>*</code> and{' '}
          <code>**</code>)
        </label>
        <textarea
          autoFocus
          id="ignore-paths-textarea"
          className="ignore-paths-textarea"
          value={ignorePathsText}
          onChange={(e) =>
            onChange({ ...options, ignorePaths: e.target.value.split('\n') })
          }
          placeholder={'/audit/**\n/users/*/createdAt\n/*/etag'}
          spellCheck={false}
          rows={3}
        />
      </div>
    </div>
  );
};

export default CompareOptionsPanel;
