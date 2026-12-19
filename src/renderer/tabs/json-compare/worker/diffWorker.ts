import { compareDocuments } from '../utils/compareDocuments';
import type { WorkerRequest, WorkerResponse } from '../types';

self.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  const { type, requestId, leftJson, rightJson, options } = event.data;
  if (type !== 'diff') return;
  let response: WorkerResponse;
  try {
    const result = compareDocuments(leftJson, rightJson, options);
    response = { type: 'diff-result', requestId, result };
  } catch (error) {
    response = { type: 'error', requestId, error: (error as Error).message };
  }
  self.postMessage(response);
};
