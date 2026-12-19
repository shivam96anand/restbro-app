/**
 * Notepad IPC handlers — file open/save/read/reveal + OS file-association support.
 *
 * Security:
 * - Uses the approved file list for reads and the dedicated save handler for writes.
 * - Returns structured `{ ok, code, error }` results so the renderer can show
 *   actionable toasts instead of the generic "save failed".
 */
import { ipcMain, dialog, shell, clipboard } from 'electron';
import { saveNote } from './notepad-file-save';
import type {
  NotepadSaveRequest,
  NotepadFileResult,
} from '../../shared/notepad';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { IPC_CHANNELS } from '../../shared/ipc';
import { prepareSwaggerPreview } from './notepad-swagger-preview';
import { readTextFile } from './notepad-file-read';
import { windowManager } from './window-manager';
import { storeManager } from './store-manager';
import { approvedPaths, FILE_ACCESS_DENIED_MESSAGE } from './approved-paths';

/** Hard cap on a single file payload (50 MB). */
const MAX_CONTENT_BYTES = 50 * 1024 * 1024;

// A text editor must not grey out scripts, extensionless files, or unknown types.
const FILE_FILTERS = [{ name: 'All Files', extensions: ['*'] }];

function err(code: string, message: string): NotepadFileResult {
  return { ok: false, canceled: false, code, error: message } as const;
}

/** OS file requests stay queued until Notepad asks for them. */
const pendingFiles: string[] = [];

/** Track outstanding "before-quit" requests so renderer can answer. */
const quitDecisionResolvers = new Map<
  string,
  { resolve: (ok: boolean) => void; pending: () => void }
>();

export const notepadIpc = {
  /**
   * Queue a file path to be opened as soon as the renderer is ready.
   * Used by macOS `app.on('open-file')` and `second-instance` handlers.
   */
  queueOpenFile(filePath: string): void {
    if (!filePath || typeof filePath !== 'string') return;
    // The OS handed us this path (file association / "Open With"), which is
    // an explicit user action, so the renderer may read it back.
    approvedPaths.approveFile(filePath);
    pendingFiles.push(filePath);
    const win = windowManager.getMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.NOTEPAD_FILES_AVAILABLE);
      if (win.isMinimized()) win.restore();
      if (!win.webContents.isLoadingMainFrame()) {
        win.show();
        win.focus();
      }
    }
  },

  /**
   * Ask the renderer (over IPC) whether it's safe to quit.
   * A timeout must never grant permission to discard edits. Once a dialog is open the user decides when to finish.
   */
  requestQuitDecision(timeoutMs = 10_000): Promise<boolean> {
    const win = windowManager.getMainWindow();
    if (!win || win.isDestroyed()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const id = randomUUID();
      const sender = win.webContents;
      const lost = (): void => finish(false);
      const navigation = (
        event: Electron.WebContentsDidStartNavigationEventParams
      ): void => {
        if (event.isMainFrame && !event.isSameDocument) lost();
      };
      const timer = setTimeout(lost, timeoutMs);
      const finish = (canQuit: boolean): void => {
        clearTimeout(timer);
        sender.removeListener('destroyed', lost);
        sender.removeListener('render-process-gone', lost);
        sender.removeListener('did-start-navigation', navigation);
        quitDecisionResolvers.delete(id);
        resolve(canQuit);
      };
      sender.once('destroyed', lost);
      sender.once('render-process-gone', lost);
      sender.on('did-start-navigation', navigation);
      quitDecisionResolvers.set(id, {
        resolve: finish,
        pending: () => clearTimeout(timer),
      });
      win.webContents.send(IPC_CHANNELS.NOTEPAD_BEFORE_QUIT, id);
    });
  },

  /**
   * Re-approve files that open notepad tabs already point at. Those paths were
   * chosen through a dialog in an earlier session, and without this a restored
   * tab could no longer be saved. Read from disk at boot, before the renderer
   * can influence state.
   */
  approvePersistedTabPaths(): void {
    try {
      const tabs = storeManager.getState()?.notepad?.tabs;
      if (!Array.isArray(tabs)) return;
      tabs.forEach((tab) => {
        if (tab?.filePath) approvedPaths.approveFile(tab.filePath);
      });
    } catch (error) {
      console.warn(
        'Could not re-approve persisted notepad paths:',
        error instanceof Error ? error.message : error
      );
    }
  },

  initialize(): void {
    this.approvePersistedTabPaths();

    ipcMain.handle(
      IPC_CHANNELS.NOTEPAD_SAVE_FILE,
      (_, args: NotepadSaveRequest) => saveNote(args)
    );
    // This channel is used exclusively by the isolated preload's trusted drop listener.
    ipcMain.handle(IPC_CHANNELS.NOTEPAD_DROP, (event, paths: unknown) => {
      if (
        event.sender !== windowManager.getMainWindow()?.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        !Array.isArray(paths)
      )
        return [];
      const approved = paths.filter(
        (value): value is string =>
          typeof value === 'string' && path.isAbsolute(value)
      );
      approved.forEach((file) => approvedPaths.approveFile(file));
      return approved;
    });
    ipcMain.on(IPC_CHANNELS.NOTEPAD_QUIT_PENDING, (_, id: string) =>
      quitDecisionResolvers.get(id)?.pending()
    );

    ipcMain.handle(IPC_CHANNELS.NOTEPAD_OPEN_FILE, async () => {
      try {
        const result = await dialog.showOpenDialog({
          properties: ['openFile'],
          filters: FILE_FILTERS,
        });
        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true };
        }
        const filePath = result.filePaths[0];
        approvedPaths.approveFile(filePath);
        const read = await readTextFile(filePath, true);
        if (read.error) return { canceled: false, error: read.error };
        return { canceled: false, filePath, ...read };
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Failed to open file';
        return { canceled: false, error: message };
      }
    });

    ipcMain.handle(
      IPC_CHANNELS.NOTEPAD_READ_FILE,
      async (_, filePath: string) => {
        if (typeof filePath !== 'string' || !filePath) {
          return { canceled: false, error: 'Invalid path' };
        }
        if (!approvedPaths.hasFile(filePath)) {
          return { canceled: false, error: FILE_ACCESS_DENIED_MESSAGE };
        }
        try {
          const read = await readTextFile(filePath, true);
          if (read.error) return { canceled: false, error: read.error };
          return { canceled: false, ...read, filePath };
        } catch (e) {
          const message =
            e instanceof Error ? e.message : 'Failed to read file';
          return { canceled: false, error: message };
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.NOTEPAD_PREPARE_SWAGGER_PREVIEW,
      async (_, content: string) => {
        if (typeof content !== 'string') {
          return err('INVALID_ARGS', 'Preview content must be a string');
        }
        if (Buffer.byteLength(content, 'utf-8') > MAX_CONTENT_BYTES) {
          return err(
            'TOO_LARGE',
            `File exceeds ${Math.round(MAX_CONTENT_BYTES / (1024 * 1024))} MB limit`
          );
        }

        try {
          const preview = await prepareSwaggerPreview(content);
          return { ok: true, canceled: false, ...preview } as const;
        } catch (e) {
          const message =
            e instanceof Error
              ? e.message
              : 'Failed to prepare Swagger preview';
          return err('PREVIEW_FAILED', message);
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.NOTEPAD_OPEN_PATH,
      async (_, filePath: string) => {
        if (typeof filePath !== 'string' || !filePath) {
          return { error: 'Invalid path' };
        }
        if (!approvedPaths.hasFile(filePath)) {
          return { error: FILE_ACCESS_DENIED_MESSAGE };
        }
        try {
          const read = await readTextFile(filePath, true);
          if (read.error) return { error: read.error };
          return { ...read, filePath };
        } catch (e) {
          const message =
            e instanceof Error ? e.message : 'Failed to open file';
          return { error: message };
        }
      }
    );

    ipcMain.handle(IPC_CHANNELS.NOTEPAD_REVEAL, async (_, filePath: string) => {
      if (!filePath || typeof filePath !== 'string') return false;
      if (!approvedPaths.hasFile(filePath)) return false;
      try {
        shell.showItemInFolder(filePath);
        return true;
      } catch {
        return false;
      }
    });

    ipcMain.handle(IPC_CHANNELS.NOTEPAD_COPY_PATH, (_, filePath: string) => {
      if (!filePath || typeof filePath !== 'string') return false;
      clipboard.writeText(filePath);
      return true;
    });

    ipcMain.handle(IPC_CHANNELS.NOTEPAD_GET_PENDING_FILES, () => {
      const drained = pendingFiles.splice(0, pendingFiles.length);
      return drained;
    });

    ipcMain.on(
      IPC_CHANNELS.NOTEPAD_QUIT_DECISION,
      (_, requestId: string, canQuit: boolean) => {
        const resolver = quitDecisionResolvers.get(requestId);
        resolver?.resolve(Boolean(canQuit));
      }
    );
  },
};
