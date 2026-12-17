import React from 'react';
import type { DiffStats } from '../types';

interface CompareHeaderProps {
  total: number;
  stats?: DiffStats;
  workerUnavailable: boolean;
  truncated: boolean;
}

export default function CompareHeader({
  total,
  stats,
  workerUnavailable,
  truncated,
}: CompareHeaderProps) {
  return (
    <>
      <div
        className="compare-counts"
        role="group"
        aria-label="Difference counts"
      >
        <span>
          Total <b>{total}</b>
        </span>
        <span className="count-changed">
          Changed <b>{stats?.changed ?? 0}</b>
        </span>
        <span className="count-removed">
          Removed <b>{stats?.removed ?? 0}</b>
        </span>
        <span className="count-added">
          Added <b>{stats?.added ?? 0}</b>
        </span>
      </div>
      {workerUnavailable && (
        <span
          className="compare-warning"
          title="The background worker is unavailable"
        >
          Inline mode
        </span>
      )}
      {truncated && (
        <span
          className="compare-warning"
          title="Only a prefix of the saved JSON could be restored"
        >
          Restored truncated
        </span>
      )}
    </>
  );
}
