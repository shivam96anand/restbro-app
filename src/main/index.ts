import { app, BrowserWindow, dialog } from 'electron';
import { windowManager } from './modules/window-manager';
import { LockedVariables } from './modules/environment-storage';
import { storeManager } from './modules/store-manager';
import { historyStore } from './modules/history-store';
import { ipcManager } from './modules/ipc-manager';
import { cancelAllCurl } from './modules/curl-executor';
import { aiEngine } from './modules/ai-engine';
import { mockServerManager } from './modules/mock-server-manager';
import { disposeSwaggerPreviewServer } from './modules/notepad-swagger-preview';
import { updateManager } from './modules/update-manager';
import { menuManager } from './modules/menu-manager';
import { notepadIpc } from './modules/notepad-ipc';
import * as path from 'path';

if (process.env.NODE_ENV !== 'development') {
  console.log = () => {};
  console.debug = () => {};
  console.info = () => {};
}

/**
 * Extract a file path from process.argv. The launcher's own executable path is
 * ignored; we only forward arguments that look like real file paths and are not
 * Electron/Chromium switches.
 */
function pickFilesFromArgv(argv: string[]): string[] {
  return argv.slice(1).filter((a) => {
    if (!a || typeof a !== 'string') return false;
    if (a.startsWith('-')) return false; // skip --switches
    return path.isAbsolute(a);
  });
}

class RestbroApp {
  private isQuitting = false;
  private checkingExit = false;

  async initialize(): Promise<void> {
    // Enforce single-instance so file-association double-clicks reuse the
    // existing window instead of spawning a second app process.
    const gotLock = app.requestSingleInstanceLock();
    if (!gotLock) {
      app.quit();
      return;
    }

    let startupComplete = false;
    // macOS: queue file paths the OS hands us via 'open-file' (fires before ready).
    app.on('open-file', (event, filePath) => {
      event.preventDefault();
      notepadIpc.queueOpenFile(filePath);
      if (startupComplete && !windowManager.getMainWindow())
        this.createWindow();
    });

    // Windows/Linux: another launch was attempted (e.g. user double-clicked a
    // .md file). Receive its argv and surface the file in our existing window.
    app.on('second-instance', (_event, argv) => {
      for (const file of pickFilesFromArgv(argv)) {
        notepadIpc.queueOpenFile(file);
      }
      const win = windowManager.getMainWindow();
      if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
    });

    await app.whenReady();

    // Parallelize independent I/O: store + AI sessions can load concurrently
    await Promise.all([storeManager.initialize(), aiEngine.initialize()]);

    storeManager.startAutoBackup();
    historyStore.startMaintenance();
    ipcManager.initialize();
    updateManager.initialize();
    menuManager.build();
    this.createWindow();
    updateManager.notifyIfJustUpdated();
    this.setupEventHandlers();
    startupComplete = true;

    // Initial argv on Windows/Linux (macOS uses 'open-file' instead).
    for (const file of pickFilesFromArgv(process.argv)) {
      notepadIpc.queueOpenFile(file);
    }
  }

  private async confirmExit(): Promise<boolean> {
    if (!(await notepadIpc.requestQuitDecision())) return false;
    try {
      await storeManager.flush(true);
      return true;
    } catch {
      dialog.showErrorBox(
        'Restbro could not save the session',
        'Your notes are still open. Check disk space and permissions or save them to separate files before quitting.'
      );
      return false;
    }
  }

  private createWindow(): void {
    const win = windowManager.createMainWindow();
    let allowClose = false;
    win.on('close', (event) => {
      if (allowClose || this.isQuitting || win.webContents.isCrashed()) return;
      event.preventDefault();
      if (this.checkingExit) return;
      this.checkingExit = true;
      void this.confirmExit()
        .then((ok) => {
          if (!ok || win.isDestroyed()) return;
          allowClose = true;
          if (!win.isDestroyed()) win.close();
        })
        .finally(() => {
          this.checkingExit = false;
        });
    });
  }

  private setupEventHandlers(): void {
    app.on('window-all-closed', async () => {
      await cancelAllCurl();
      if (process.platform !== 'darwin') {
        await this.quit();
      } else {
        // On macOS, flush when all windows close (app stays running)
        await storeManager.flush();
      }
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        this.createWindow();
      }
    });

    app.on('before-quit', async (event) => {
      if (this.isQuitting) return;
      event.preventDefault();
      if (this.checkingExit) return;
      this.checkingExit = true;
      try {
        const win = windowManager.getMainWindow();
        if (win && !win.webContents.isCrashed() && !(await this.confirmExit()))
          return;
        this.isQuitting = true;
        await this.gracefulShutdown();
        app.quit();
      } catch (error) {
        this.isQuitting = false;
        console.error('Error during graceful shutdown:', error);
      } finally {
        this.checkingExit = false;
      }
    });
  }

  private async gracefulShutdown(): Promise<void> {
    console.log('Graceful shutdown: flushing database...');
    await cancelAllCurl();
    await mockServerManager.stopAllServers();
    await disposeSwaggerPreviewServer();
    await storeManager.flush();
    storeManager.stopAutoBackup();
    historyStore.stopMaintenance();
    await aiEngine.flush();
    // If an update was downloaded, install it on quit so next launch is updated
    if (updateManager.isUpdateReady()) {
      updateManager.installOnQuitIfReady();
    }
    updateManager.destroy();
    console.log('Database flushed successfully');
  }

  private async quit(): Promise<void> {
    this.isQuitting = true;
    await disposeSwaggerPreviewServer();
    await storeManager.flush();
    storeManager.stopAutoBackup();
    historyStore.stopMaintenance();
    await aiEngine.flush();
    updateManager.destroy();
    app.quit();
  }
}

const restbroApp = new RestbroApp();

// Electron can load the compiled entry through its module loader without
// assigning require.main. Only bootstrap inside an Electron main process.
if (process.type === 'browser') {
  restbroApp.initialize().catch((error) => {
    dialog.showErrorBox(
      'Restbro could not start',
      error instanceof LockedVariables
        ? error.message
        : 'Check workspace access and reopen Restbro.'
    );
    app.exit(1);
  });
}
