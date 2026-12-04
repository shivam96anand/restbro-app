import {
  ipcMain,
  dialog,
  shell,
  BrowserWindow,
  systemPreferences,
} from 'electron';
import { readFileSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { IPC_CHANNELS } from '../../shared/ipc';
import { storeManager } from './store-manager';
import { buildFolderVars } from './variables';
import { approvedPaths, FILE_ACCESS_DENIED_MESSAGE } from './approved-paths';
import { requestManager } from './request-manager';
import { loadTestEngine } from './loadtest-engine';
import { loadTestExporter } from './loadtest-export';
import { oauthManager } from './oauth';
import { aiEngine } from './ai-engine';
import { mockServerManager } from './mock-server-manager';
import { executeCurl, cancelCurl } from './curl-executor';
import { updateManager } from './update-manager';
import { notepadIpc } from './notepad-ipc';
import { runSpeedTest, cancelSpeedTest } from './network-speed';
import {
  Collection,
  ApiRequest,
  AppState,
  VariableContext,
  LoadTestConfig,
  LoadTestSummary,
  OAuthConfig,
  OAuthOperationOptions,
  CollectionsUIState,
  JsonViewerUIState,
  AiContext,
  AiSendMessageParams,
  MockServerCreateParams,
  MockServerUpdateParams,
  MockRouteCreateParams,
  MockRouteUpdateParams,
  MockRouteDeleteParams,
  MockRouteToggleParams,
  CurlExecuteRequest,
} from '../../shared/types';
import { randomUUID } from 'crypto';
import {
  detectAndParse,
  detectAndParseFolder,
  detectAndParseText,
  generatePreview,
  parseJsonFile,
  ImportPreview,
} from './importers';

class IpcManager {
  initialize(): void {
    ipcMain.handle(IPC_CHANNELS.STORE_GET, (): AppState => {
      return storeManager.getState();
    });

    ipcMain.handle(
      IPC_CHANNELS.STORE_GET_VARIABLE_CONTEXT,
      (_, collectionId?: string): VariableContext => {
        const state = storeManager.getState();
        return {
          activeEnvironment: state.environments.find(
            (env) => env.id === state.activeEnvironmentId
          ),
          globals: state.globals,
          folderVars: buildFolderVars(collectionId, state.collections),
        };
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.STORE_SET,
      (_, updates: Partial<AppState>): void => {
        storeManager.setState(updates);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.REQUEST_SEND,
      async (_, request: ApiRequest) => {
        return await requestManager.sendRequest(request);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.REQUEST_CANCEL,
      async (_, requestId: string) => {
        return requestManager.cancelRequest(requestId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.COLLECTION_CREATE,
      (
        _,
        collection: Omit<Collection, 'id' | 'createdAt' | 'updatedAt'>
      ): Collection => {
        const state = storeManager.getState();

        // Calculate order: find max order among siblings and add 1000
        const siblings = state.collections.filter(
          (c) => c.parentId === collection.parentId
        );
        const maxOrder =
          siblings.length > 0
            ? Math.max(...siblings.map((c) => c.order ?? 0))
            : -1000;
        const newOrder = maxOrder + 1000;

        const newCollection: Collection = {
          ...collection,
          id: randomUUID(),
          order: collection.order ?? newOrder, // Use provided order or calculate new one
          createdAt: new Date(),
          updatedAt: new Date(),
        };

        // If this is a request collection and no request is provided, create a default ApiRequest
        if (collection.type === 'request' && !collection.request) {
          const defaultRequest: ApiRequest = {
            id: randomUUID(),
            name: collection.name,
            method: 'GET',
            url: '',
            params: {},
            headers: {
              'User-Agent': 'Restbro',
            },
          };
          newCollection.request = defaultRequest;
        } else if (collection.type === 'request' && collection.request) {
          // Use the provided request data but ensure it has a unique ID
          newCollection.request = {
            ...collection.request,
            id: randomUUID(),
          };
        }

        const updatedCollections = [...state.collections, newCollection];
        storeManager.setState({ collections: updatedCollections });

        return newCollection;
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.COLLECTION_UPDATE,
      (_, id: string, updates: Partial<Collection>): void => {
        const state = storeManager.getState();
        const updatedCollections = state.collections.map((col) => {
          if (col.id !== id) return col;

          const merged: Collection = {
            ...col,
            ...updates,
            updatedAt: new Date(),
          };

          // For request-type collections, keep request.name in sync with the
          // display name on rename. This stops the request's name (used for tab
          // titles and exports) from drifting away from the sidebar label after
          // a rename or duplicate.
          if (
            merged.type === 'request' &&
            typeof updates.name === 'string' &&
            updates.request === undefined &&
            merged.request
          ) {
            merged.request = { ...merged.request, name: updates.name };
          }

          return merged;
        });
        storeManager.setState({ collections: updatedCollections });
      }
    );

    ipcMain.handle(IPC_CHANNELS.COLLECTION_DELETE, (_, id: string): void => {
      const state = storeManager.getState();

      // Helper to recursively find all descendant IDs
      const getAllDescendantIds = (
        parentId: string,
        collections: Collection[]
      ): string[] => {
        const childIds: string[] = [];
        collections.forEach((col) => {
          if (col.parentId === parentId) {
            childIds.push(col.id);
            // Recursively get descendants of this child
            childIds.push(...getAllDescendantIds(col.id, collections));
          }
        });
        return childIds;
      };

      // Get all IDs to delete (the collection itself + all descendants)
      const idsToDelete = new Set<string>([
        id,
        ...getAllDescendantIds(id, state.collections),
      ]);

      // Filter out all collections with IDs in the deletion set
      const updatedCollections = state.collections.filter(
        (col) => !idsToDelete.has(col.id)
      );
      storeManager.setState({ collections: updatedCollections });
    });

    // Load Testing IPC handlers
    ipcMain.handle(
      IPC_CHANNELS.LOADTEST_START,
      async (_, config: LoadTestConfig) => {
        try {
          return await loadTestEngine.startLoadTest(config);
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
        return await loadTestExporter.exportPdf(runId, summary);
      }
    );

    // Set up load test event forwarding
    loadTestEngine.on('progress', (progress) => {
      // Forward progress events to renderer
      const { BrowserWindow } = require('electron');
      const windows = BrowserWindow.getAllWindows();
      windows.forEach((window: any) => {
        window.webContents.send(IPC_CHANNELS.LOADTEST_PROGRESS, progress);
      });
    });

    loadTestEngine.on('summary', (summary) => {
      // Forward summary events to renderer
      const { BrowserWindow } = require('electron');
      const windows = BrowserWindow.getAllWindows();
      windows.forEach((window: any) => {
        window.webContents.send(IPC_CHANNELS.LOADTEST_SUMMARY, summary);
      });
    });

    // OAuth IPC handlers
    ipcMain.handle(
      IPC_CHANNELS.OAUTH_START_FLOW,
      async (_, config: OAuthConfig, options?: OAuthOperationOptions) => {
        try {
          return await oauthManager.startFlow(config, options);
        } catch (error) {
          throw new Error(
            error instanceof Error
              ? error.message
              : 'Failed to start OAuth flow'
          );
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.OAUTH_REFRESH_TOKEN,
      async (_, config: OAuthConfig, options?: OAuthOperationOptions) => {
        try {
          return await oauthManager.refreshToken(config, options);
        } catch (error) {
          throw new Error(
            error instanceof Error
              ? error.message
              : 'Failed to refresh OAuth token'
          );
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.OAUTH_GET_TOKEN_INFO,
      (_, config: OAuthConfig) => {
        return oauthManager.getTokenInfo(config);
      }
    );

    ipcMain.handle(IPC_CHANNELS.OAUTH_CANCEL_ALL, (_, requestId?: string) => {
      const result = oauthManager.cancelAll(requestId);
      return { ok: true, cancelled: result.cancelled };
    });

    // File operations IPC handlers
    ipcMain.handle(IPC_CHANNELS.FILE_OPEN_DIALOG, async () => {
      try {
        // On macOS we can offer file + directory selection in a single dialog
        // (covers Bruno's folder-based collections without a separate prompt).
        // Windows / Linux only honour one type at a time, so we fall back to
        // file selection there — Bruno users on those platforms can pick the
        // collection's `bruno.json` (or any `.bru`) and we treat its parent
        // folder as the collection root.
        const properties: ('openFile' | 'openDirectory' | 'multiSelections')[] =
          process.platform === 'darwin'
            ? ['openFile', 'openDirectory']
            : ['openFile', 'multiSelections'];
        const result = await dialog.showOpenDialog({
          properties,
          filters: [
            {
              name: 'Collection Files',
              extensions: [
                'json',
                'yaml',
                'yml',
                'har',
                'http',
                'rest',
                'wsdl',
                'xml',
                'curl',
                'sh',
                'txt',
                'bru',
              ],
            },
            { name: 'JSON Files', extensions: ['json'] },
            { name: 'YAML Files', extensions: ['yaml', 'yml'] },
            { name: 'HAR Files', extensions: ['har'] },
            { name: 'REST Client Files', extensions: ['http', 'rest'] },
            { name: 'WSDL / XML', extensions: ['wsdl', 'xml'] },
            { name: 'Bruno Files', extensions: ['bru'] },
            { name: 'cURL / Shell', extensions: ['curl', 'sh', 'txt'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });

        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true, filePaths: [] };
        }

        // Track approved file paths (and parent folders so Bruno
        // collection imports work even when the user picked a single
        // file inside the folder).
        result.filePaths.forEach((fp) => {
          approvedPaths.approveFile(fp);
        });

        return { canceled: false, filePaths: result.filePaths };
      } catch (error) {
        throw new Error(
          error instanceof Error ? error.message : 'Failed to open file dialog'
        );
      }
    });

    ipcMain.handle(
      IPC_CHANNELS.FILE_READ_CONTENT,
      async (_, filePath: string) => {
        if (!approvedPaths.hasFile(filePath)) {
          throw new Error(FILE_ACCESS_DENIED_MESSAGE);
        }
        try {
          const content = readFileSync(filePath, 'utf-8');
          return { success: true, content, filePath };
        } catch (error) {
          throw new Error(
            error instanceof Error ? error.message : 'Failed to read file'
          );
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.FILE_READ_BINARY,
      async (_, filePath: string) => {
        if (!approvedPaths.hasFile(filePath)) {
          throw new Error(FILE_ACCESS_DENIED_MESSAGE);
        }
        try {
          const content = readFileSync(filePath).toString('base64');
          return { success: true, content, filePath };
        } catch (error) {
          throw new Error(
            error instanceof Error ? error.message : 'Failed to read file'
          );
        }
      }
    );

    ipcMain.handle(IPC_CHANNELS.FILE_PICK_FOR_UPLOAD, async () => {
      try {
        const result = await dialog.showOpenDialog({
          properties: ['openFile'],
          filters: [{ name: 'All Files', extensions: ['*'] }],
        });

        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true };
        }

        const filePath = result.filePaths[0];
        // Track approved file paths for subsequent reads
        approvedPaths.approveFile(filePath);

        const fileName = require('path').basename(filePath);
        const ext = require('path').extname(filePath).toLowerCase();
        // Infer MIME type from extension
        const mimeTypes: Record<string, string> = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.gif': 'image/gif',
          '.webp': 'image/webp',
          '.svg': 'image/svg+xml',
          '.pdf': 'application/pdf',
          '.zip': 'application/zip',
          '.gz': 'application/gzip',
          '.tar': 'application/x-tar',
          '.json': 'application/json',
          '.xml': 'application/xml',
          '.csv': 'text/csv',
          '.txt': 'text/plain',
          '.html': 'text/html',
          '.css': 'text/css',
          '.js': 'application/javascript',
          '.ts': 'application/typescript',
          '.doc': 'application/msword',
          '.docx':
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          '.xls': 'application/vnd.ms-excel',
          '.xlsx':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          '.mp3': 'audio/mpeg',
          '.mp4': 'video/mp4',
          '.wav': 'audio/wav',
          '.avi': 'video/x-msvideo',
        };
        const contentType = mimeTypes[ext] || 'application/octet-stream';

        return { canceled: false, filePath, fileName, contentType };
      } catch (error) {
        throw new Error(
          error instanceof Error ? error.message : 'Failed to pick file'
        );
      }
    });

    // Import IPC handlers
    ipcMain.handle(
      IPC_CHANNELS.IMPORT_PARSE_PREVIEW,
      async (_, fileContent: string) => {
        try {
          // Try JSON/YAML first; fall back to text-based importers
          // (REST Client, WSDL, raw cURL command) when parsing fails or
          // the structured detector returns 'unknown'.
          let importResult;
          try {
            const jsonData = parseJsonFile(fileContent);
            importResult = detectAndParse(jsonData);
          } catch {
            importResult = detectAndParseText(fileContent);
          }

          if (importResult.kind === 'unknown') {
            // Last chance: maybe JSON parsed but didn't match anything
            // structured — try the text detectors anyway.
            const textResult = detectAndParseText(fileContent);
            if (textResult.kind !== 'unknown') {
              importResult = textResult;
            } else {
              throw new Error(
                'Unknown or unsupported file format. Supported: Postman, Insomnia, Hoppscotch, Bruno, OpenAPI/Swagger, HAR, Thunder Client, Paw, REST Client (.http), WSDL, cURL.'
              );
            }
          }

          const preview = generatePreview(importResult);
          return { success: true, preview };
        } catch (error) {
          return {
            success: false,
            error:
              error instanceof Error
                ? error.message
                : 'Failed to parse import file',
          };
        }
      }
    );

    // Folder picker for filesystem-based importers (currently Bruno).
    ipcMain.handle(IPC_CHANNELS.IMPORT_PICK_FOLDER, async () => {
      try {
        const result = await dialog.showOpenDialog({
          properties: ['openDirectory'],
          title: 'Select Bruno collection folder',
        });
        if (result.canceled || result.filePaths.length === 0) {
          return { canceled: true };
        }
        const folderPath = result.filePaths[0];
        approvedPaths.approveFolder(folderPath);
        return { canceled: false, folderPath };
      } catch (error) {
        throw new Error(
          error instanceof Error
            ? error.message
            : 'Failed to open folder dialog'
        );
      }
    });

    // Parse a folder-based import (Bruno) into a preview.
    ipcMain.handle(
      IPC_CHANNELS.IMPORT_PARSE_FOLDER_PREVIEW,
      async (_, folderPath: string) => {
        try {
          if (!approvedPaths.hasFolder(folderPath)) {
            throw new Error(
              'Folder access not permitted. Pick the folder using the dialog first.'
            );
          }
          const importResult = await detectAndParseFolder(folderPath);
          if (importResult.kind === 'unknown') {
            throw new Error(
              'Selected folder does not look like a Bruno collection.'
            );
          }
          const preview = generatePreview(importResult);
          return { success: true, preview };
        } catch (error) {
          return {
            success: false,
            error:
              error instanceof Error
                ? error.message
                : 'Failed to parse folder import',
          };
        }
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.IMPORT_COMMIT,
      async (_, preview: ImportPreview) => {
        try {
          const state = storeManager.getState();

          // Helper function to flatten nested collections into a flat array
          const flattenCollection = (collection: Collection): Collection[] => {
            const result: Collection[] = [];

            // Add the current collection without the children array
            const { children, ...collectionWithoutChildren } = collection;
            result.push(collectionWithoutChildren);

            // Recursively flatten children
            if (children && children.length > 0) {
              children.forEach((child) => {
                result.push(...flattenCollection(child));
              });
            }

            return result;
          };

          // Add imported collections to root level
          const updatedCollections = [...state.collections];
          if (preview.rootFolder) {
            const flattened = flattenCollection(preview.rootFolder);
            // Override User-Agent header to "Restbro" for all imported requests
            for (const col of flattened) {
              if (col.type === 'request' && col.request) {
                const headers = col.request.headers;
                if (headers) {
                  if (Array.isArray(headers)) {
                    const uaEntry = headers.find(
                      (h: any) => h.key?.toLowerCase() === 'user-agent'
                    );
                    if (uaEntry) {
                      uaEntry.value = 'Restbro';
                    } else {
                      headers.push({
                        key: 'User-Agent',
                        value: 'Restbro',
                        enabled: true,
                      });
                    }
                  } else {
                    (headers as Record<string, string>)['User-Agent'] =
                      'Restbro';
                  }
                }
              }
            }
            updatedCollections.push(...flattened);
          }

          // Add imported environments
          const updatedEnvironments = [
            ...state.environments,
            ...preview.environments,
          ];

          // Auto-activate first imported environment if no environment is currently active
          let activeEnvironmentId = state.activeEnvironmentId;
          if (!activeEnvironmentId && preview.environments.length > 0) {
            activeEnvironmentId = preview.environments[0].id;
          }

          // Merge imported globals if present
          const updatedGlobals = { ...state.globals };
          if (
            preview.globals?.variables &&
            Object.keys(preview.globals.variables).length > 0
          ) {
            updatedGlobals.variables = {
              ...(updatedGlobals.variables || {}),
              ...preview.globals.variables,
            };
            if (preview.globals.variableDescriptions) {
              updatedGlobals.variableDescriptions = {
                ...(updatedGlobals.variableDescriptions || {}),
                ...preview.globals.variableDescriptions,
              };
            }
          }

          storeManager.setState({
            collections: updatedCollections,
            environments: updatedEnvironments,
            activeEnvironmentId,
            globals: updatedGlobals,
          });

          return { success: true };
        } catch (error) {
          return {
            success: false,
            error:
              error instanceof Error
                ? error.message
                : 'Failed to commit import',
          };
        }
      }
    );

    // Collections UI state IPC handlers
    ipcMain.handle(
      IPC_CHANNELS.COLLECTIONS_STATE_GET,
      (): CollectionsUIState => {
        const state = storeManager.getState();
        return state.collectionsUIState || { expandedFolderIds: [] };
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.COLLECTIONS_STATE_SET,
      (_, uiState: CollectionsUIState): void => {
        storeManager.setState({ collectionsUIState: uiState });
      }
    );

    // JSON Viewer UI state IPC handlers
    ipcMain.handle(IPC_CHANNELS.JSONVIEWER_STATE_GET, (): JsonViewerUIState => {
      const state = storeManager.getState();
      return (
        state.jsonViewerUIState || {
          expandedNodesByRequest: {},
          requestAccessOrder: [],
        }
      );
    });

    ipcMain.handle(
      IPC_CHANNELS.JSONVIEWER_STATE_SET,
      (_, uiState: JsonViewerUIState): void => {
        storeManager.setState({ jsonViewerUIState: uiState });
      }
    );

    // Backup IPC handlers
    ipcMain.handle(
      IPC_CHANNELS.BACKUP_LIST,
      (): Array<{ id: string; filename: string; createdAt: number }> => {
        // Show a generous list so the user can roll back to snapshots
        // taken before bursts of destructive operations, not just the
        // last few automatic ones.
        return storeManager.listBackups(20);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.BACKUP_RESTORE,
      async (_, backupId: string): Promise<void> => {
        await storeManager.restoreBackup(backupId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.BACKUP_DESCRIBE,
      (
        _,
        backupId: string
      ): {
        collections: number;
        requests: number;
        sizeBytes: number;
      } | null => {
        return storeManager.describeBackup(backupId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.OPEN_EXTERNAL,
      async (_, url: string): Promise<void> => {
        if (!url) {
          return;
        }
        try {
          const parsed = new URL(url);
          if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
            return;
          }
        } catch {
          return;
        }
        await shell.openExternal(url);
      }
    );

    // The custom title bar is a `-webkit-app-region: drag` area, so macOS does
    // not apply its own double-click action to all of it. The renderer forwards
    // the gesture here and we honour the user's system preference.
    ipcMain.handle(IPC_CHANNELS.WINDOW_TITLE_DOUBLE_CLICK, (event): void => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return;

      const action =
        process.platform === 'darwin'
          ? systemPreferences.getUserDefault(
              'AppleActionOnDoubleClick',
              'string'
            )
          : 'Maximize';

      if (action === 'None') return;
      if (action === 'Minimize') {
        win.minimize();
        return;
      }
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    });

    // Notepad IPC handlers (registered from a separate module)
    notepadIpc.initialize();

    // AI Chat IPC handlers
    ipcMain.handle(IPC_CHANNELS.AI_GET_SESSIONS, () => {
      return aiEngine.getSessions();
    });

    ipcMain.handle(IPC_CHANNELS.AI_CREATE_SESSION, (_, context?: AiContext) => {
      return aiEngine.createSession(context);
    });

    ipcMain.handle(IPC_CHANNELS.AI_DELETE_SESSION, (_, sessionId: string) => {
      return aiEngine.deleteSession(sessionId);
    });

    ipcMain.handle(
      IPC_CHANNELS.AI_UPDATE_SESSION,
      (
        _,
        sessionId: string,
        updates: { title?: string; context?: AiContext }
      ) => {
        return aiEngine.updateSession(sessionId, updates);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.AI_SEND_MESSAGE,
      async (event, params: AiSendMessageParams) => {
        // Create a unique request ID for streaming
        const requestId = randomUUID();

        // Send streaming messages back to the renderer
        const streamCallback = (chunk: string) => {
          event.sender.send(IPC_CHANNELS.AI_MESSAGE_STREAM, {
            requestId,
            chunk,
          });
        };

        // Start streaming and wait for completion
        const result = await aiEngine.sendMessage(params, streamCallback);

        // Send final result with requestId
        return { ...result, requestId };
      }
    );

    ipcMain.handle(IPC_CHANNELS.AI_CHECK_ENGINE, async () => {
      return await aiEngine.checkEngine();
    });

    // Mock Server IPC handlers
    ipcMain.handle(IPC_CHANNELS.MOCKSERVER_LIST, () => {
      return mockServerManager.list();
    });

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_CREATE_SERVER,
      (_, params: MockServerCreateParams) => {
        return mockServerManager.createServer(params);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_UPDATE_SERVER,
      (_, params: MockServerUpdateParams) => {
        return mockServerManager.updateServer(params);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_DELETE_SERVER,
      (_, serverId: string) => {
        return mockServerManager.deleteServer(serverId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_START_SERVER,
      async (_, serverId: string) => {
        return await mockServerManager.startServer(serverId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_STOP_SERVER,
      async (_, serverId: string) => {
        return await mockServerManager.stopServer(serverId);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_ADD_ROUTE,
      (_, params: MockRouteCreateParams) => {
        return mockServerManager.addRoute(params);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_UPDATE_ROUTE,
      (_, params: MockRouteUpdateParams) => {
        return mockServerManager.updateRoute(params);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_DELETE_ROUTE,
      (_, params: MockRouteDeleteParams) => {
        return mockServerManager.deleteRoute(params);
      }
    );

    ipcMain.handle(
      IPC_CHANNELS.MOCKSERVER_TOGGLE_ROUTE,
      (_, params: MockRouteToggleParams) => {
        return mockServerManager.toggleRoute(params);
      }
    );

    ipcMain.handle(IPC_CHANNELS.MOCKSERVER_PICK_FILE, async () => {
      try {
        const result = await dialog.showOpenDialog({
          properties: ['openFile'],
          filters: [{ name: 'All Files', extensions: ['*'] }],
        });

        if (result.canceled || result.filePaths.length === 0) {
          return { success: true, data: { canceled: true, filePath: null } };
        }

        return {
          success: true,
          data: { canceled: false, filePath: result.filePaths[0] },
        };
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error.message
              : 'Failed to open file dialog',
        };
      }
    });

    // ─── cURL handlers ────────────────────────────────────────────────
    ipcMain.handle(
      IPC_CHANNELS.CURL_EXECUTE,
      async (_, request: CurlExecuteRequest) => {
        return await executeCurl(request);
      }
    );

    ipcMain.handle(IPC_CHANNELS.CURL_CANCEL, (_, requestId: string) => {
      return cancelCurl(requestId);
    });

    // ─── Auto-updater handler ─────────────────────────────────────────
    ipcMain.handle(IPC_CHANNELS.UPDATE_INSTALL, () => {
      updateManager.installAndRestart();
    });

    // ─── Network speed test handlers ──────────────────────────────────
    ipcMain.handle(IPC_CHANNELS.NETWORK_SPEED_TEST_RUN, async (event) => {
      const { BrowserWindow } = require('electron');
      const win = BrowserWindow.fromWebContents(event.sender);
      return await runSpeedTest(win);
    });

    ipcMain.handle(IPC_CHANNELS.NETWORK_SPEED_TEST_CANCEL, () => {
      cancelSpeedTest();
    });
  }
}

export const ipcManager = new IpcManager();
