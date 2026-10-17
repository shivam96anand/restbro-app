import { HistoryItem } from './types';

export const HISTORY_ITEM_LIMIT = 100;

/**
 * History is newest-first. Retain the latest 100 entries with their complete
 * response bodies, both in memory and on disk. Retention is based on count,
 * never response size.
 */
export function sanitizeHistoryForPersistence(
  history: HistoryItem[]
): HistoryItem[] {
  return history.slice(0, HISTORY_ITEM_LIMIT);
}
