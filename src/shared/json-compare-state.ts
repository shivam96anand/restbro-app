import type { JsonCompareUIState } from './types';

export const MIN_DIFFERENCES_PERCENT = 30;
export const MAX_DIFFERENCES_PERCENT = 80;

export function clampDifferencesPercent(percent: number): number {
  return Math.max(
    MIN_DIFFERENCES_PERCENT,
    Math.min(MAX_DIFFERENCES_PERCENT, percent)
  );
}

export function restoreJsonCompareDefaults(
  state?: Partial<JsonCompareUIState>
): JsonCompareUIState {
  return {
    leftJson: '',
    rightJson: '',
    tableFilter: '',
    valueFilter: '',
    selectedTypes: ['added', 'removed', 'changed'],
    leftLabel: 'Left',
    rightLabel: 'Right',
    ...state,
    differencesPercent:
      typeof state?.differencesPercent === 'number' &&
      Number.isFinite(state.differencesPercent)
        ? clampDifferencesPercent(state.differencesPercent)
        : 50,
    arrayOrderDefaultApplied: true,
    options: {
      sortKeys: false,
      caseInsensitive: false,
      ignoreStringWhitespace: false,
      ignorePaths: [],
      ...state?.options,
      ignoreArrayOrder: state?.arrayOrderDefaultApplied
        ? (state.options?.ignoreArrayOrder ?? true)
        : true,
    },
  };
}
