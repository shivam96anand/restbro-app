import { ipcMain, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  LoadTestConfig,
  LoadTestSummary,
  LoadTestProgressTick,
} from '../../shared/types';
import { targetLabel } from '../../shared/loadtest-report';
import { storeManager } from './store-manager';
import { loadTestEngine } from './loadtest-engine';
import { loadTestExporter } from './loadtest-export';

export function registerLoadTestHandlers(): void {
  // Keep open response bodies and the ordinary request history out of these IPC reads.
  ipcMain.handle(IPC_CHANNELS.LOADTEST_CONTEXT, () => {
    const { collections, environments, activeEnvironmentId, globals } =
      storeManager.getState();
    return { collections, environments, activeEnvironmentId, globals };
  });
  ipcMain.handle(
    IPC_CHANNELS.LOADTEST_HISTORY,
    () => storeManager.getState().loadTestHistory ?? []
  );

  ipcMain.handle(
    IPC_CHANNELS.LOADTEST_START,
    async ({ sender }, config: LoadTestConfig) => {
      try {
        const result = await loadTestEngine.startLoadTest(config);
        if (sender) {
          // Reload, renderer failure and closing the owning window all remove Cancel.
          const stop = (): void => {
            void loadTestEngine.cancelLoadTest(result.runId);
          };
          sender.once('destroyed', stop);
          sender.once('render-process-gone', stop);
          sender.once('did-start-loading', stop);
          loadTestEngine.once('summary', () => {
            sender.removeListener('destroyed', stop);
            sender.removeListener('render-process-gone', stop);
            sender.removeListener('did-start-loading', stop);
          });
        }
        return result;
      } catch (error) {
        throw new Error(
          error instanceof Error ? error.message : 'Failed to start load test'
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LOADTEST_CANCEL,
    async (_, { runId }: { runId: string }) => {
      return await loadTestEngine.cancelLoadTest(runId);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LOADTEST_EXPORT_CSV,
    async (_, { runId }: { runId: string }) => {
      return await loadTestExporter.exportCsv(runId);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.LOADTEST_EXPORT_PDF,
    async (
      _,
      { runId, summary }: { runId: string; summary: LoadTestSummary }
    ) => {
      const entry = storeManager
        .getState()
        .loadTestHistory?.find((item) => item.id === runId);
      if (entry && !entry.summary.report)
        return loadTestExporter.exportPdf(runId, entry.summary, entry);
      return loadTestExporter.exportPdf(runId, entry?.summary ?? summary);
    }
  );

  // Set up load test event forwarding
  loadTestEngine.on('progress', (progress: LoadTestProgressTick) => {
    // Forward progress events to renderer
    const windows = BrowserWindow.getAllWindows();
    windows.forEach((window) => {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return;
      window.webContents.send(IPC_CHANNELS.LOADTEST_PROGRESS, progress);
    });
  });

  loadTestEngine.on('summary', (summary: LoadTestSummary) => {
    const { report, runId: id, startedAt, finishedAt } = summary;
    if (report) {
      const { environmentName, kind: targetKind, rpm, durationSec } = report;
      const entry = {
        id,
        startedAt,
        finishedAt,
        environmentName,
        targetKind,
        rpm,
        durationSec,
        targetLabel: targetLabel(report),
        summary,
      };
      const history = storeManager.getState().loadTestHistory ?? [];
      storeManager.setState({
        loadTestHistory: [entry, ...history].slice(0, 50),
      });
    }
    // Forward summary events to renderer
    const windows = BrowserWindow.getAllWindows();
    windows.forEach((window) => {
      if (window.isDestroyed() || window.webContents.isDestroyed()) return;
      window.webContents.send(IPC_CHANNELS.LOADTEST_SUMMARY, summary);
    });
  });
}
