/**
 * Core type definitions for JSON Compare feature
 */

import type {
  JsonCompareUIState,
  JsonCompareOptions,
  JsonCompareChangeType,
} from '../../../shared/types';

export type DiffChangeType = JsonCompareChangeType;

/** @deprecated kept for backward compat with existing tests; prefer JsonCompareUIState */
export type CompareState = JsonCompareUIState;
export type CompareOptions = JsonCompareOptions;

export interface DiffRow {
  /** RFC 6902 target in the left document. */
  path: string;
  /** Original right-side pointer if an unordered array matched at another index. */
  rightPath?: string;
  /** Original JSON for values whose number tokens cannot round-trip through JS. */
  leftSource?: string;
  rightSource?: string;
  type: DiffChangeType;
  leftValue?: unknown;
  rightValue?: unknown;
}

export interface DiffDecoration {
  path: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  type: DiffChangeType;
}

export interface DiffStats {
  added: number;
  removed: number;
  changed: number;
  totalTime: number;
}

export interface DiffResult {
  rows: DiffRow[];
  leftDecorations: DiffDecoration[];
  rightDecorations: DiffDecoration[];
  stats: DiffStats;
}

export interface WorkerRequest {
  type: 'diff';
  /** Monotonically increasing id used to discard stale responses. */
  requestId: number;
  leftJson: string;
  rightJson: string;
  options?: JsonCompareOptions;
}

export interface WorkerResponse {
  type: 'diff-result' | 'error';
  /** Echoes the requestId from the matching request. */
  requestId: number;
  result?: DiffResult;
  error?: string;
}
