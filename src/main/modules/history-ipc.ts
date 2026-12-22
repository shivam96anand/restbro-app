import { ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { HistoryItem, HistoryRequestPatch } from '../../shared/types';
import { historyStore } from './history-store';
import { responseBodyStore } from './response-body-store';

export function registerHistoryHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.HISTORY_LIST, () => historyStore.list());
  ipcMain.handle(IPC_CHANNELS.HISTORY_ADD, (_, entry: HistoryItem) =>
    historyStore.add(entry)
  );
  ipcMain.handle(IPC_CHANNELS.HISTORY_CLEAR, () => historyStore.clear());
  ipcMain.handle(
    IPC_CHANNELS.HISTORY_UPDATE_REQUESTS,
    (_, patches: HistoryRequestPatch[]) => historyStore.updateRequests(patches)
  );

  ipcMain.handle(IPC_CHANNELS.RESPONSE_BODY_PUT, async (_, data: unknown) => {
    if (!(data instanceof Uint8Array))
      throw new Error('Response body must be sent as bytes');
    try {
      return await responseBodyStore.put(data);
    } catch {
      throw new Error('Could not store the response body');
    }
  });
  ipcMain.handle(IPC_CHANNELS.RESPONSE_BODY_GET, async (_, ref: unknown) => {
    try {
      return await responseBodyStore.get(ref);
    } catch {
      throw new Error('Could not read the stored response body');
    }
  });
}
