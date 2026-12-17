import React, { useEffect, useRef, useState } from 'react';
import {
  clampDifferencesPercent,
  MAX_DIFFERENCES_PERCENT,
  MIN_DIFFERENCES_PERCENT,
} from '../../../../shared/json-compare-state';

import { resizeManager } from '../../../utils/resize-manager';

interface WorkspaceProps {
  percent: number;
  onResize: (percent: number) => void;
  editors: React.ReactNode;
  children: React.ReactNode;
}

export default function CompareWorkspace({
  percent,
  onResize,
  editors,
  children,
}: WorkspaceProps) {
  const body = useRef<HTMLDivElement>(null);
  const separator = useRef<HTMLDivElement>(null);
  const [dragPercent, setDragPercent] = useState<number | null>(null);
  const size = dragPercent ?? percent;

  useEffect(() => {
    if (!body.current || !separator.current) return;
    return resizeManager.bindHorizontalSplit(
      separator.current,
      body.current,
      (value) =>
        setDragPercent(value === null ? null : clampDifferencesPercent(value)),
      (value) => onResize(clampDifferencesPercent(value))
    );
  }, [onResize]);

  return (
    <div
      ref={body}
      className="json-compare-body"
      style={{
        gridTemplateRows: `minmax(0, ${100 - size}fr) 14px minmax(0, ${size}fr)`,
      }}
    >
      <div className="editors-container">{editors}</div>
      <div
        ref={separator}
        className="compare-splitter"
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-controls="compare-differences"
        aria-label="Resize differences table"
        title="Resize differences table (Up or Down arrow)"
        aria-valuemin={MIN_DIFFERENCES_PERCENT}
        aria-valuemax={MAX_DIFFERENCES_PERCENT}
        aria-valuenow={size}
        aria-valuetext={`${size}% for differences`}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          let next = size;
          switch (event.key) {
            case 'ArrowUp':
              next += 5;
              break;
            case 'ArrowDown':
              next -= 5;
              break;
            case 'Home':
              next = MIN_DIFFERENCES_PERCENT;
              break;
            case 'End':
              next = MAX_DIFFERENCES_PERCENT;
              break;
            default:
              return;
          }
          event.preventDefault();
          onResize(clampDifferencesPercent(next));
        }}
      />
      <div id="compare-differences" className="diff-table-container">
        {children}
      </div>
    </div>
  );
}
