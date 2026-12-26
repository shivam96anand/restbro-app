import type { CurlExecuteRequest, CurlExecuteResponse } from '../shared/curl';
import type {
  NotepadFileInfo,
  NotepadFileResult,
  NotepadSaveRequest,
} from '../shared/notepad';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  LoadTestConfig,
  LoadTestSummary,
  LoadTestProgressTick,
  LoadTestReport,
  LoadTestHistoryEntry,
} from '../shared/loadtest';
import type {
  VariableContext,
  VaultImport,
  EnvironmentResult,
  DotenvImport,
  Environment,
  Globals,
} from '../shared/variable-context';

import type {
  CertificateFileKind,
  CertificateSelection,
  CertificateImport,
  ClientCertificateImport,
  CertificateResult,
} from '../shared/certificates';
import type {
  ApiRequest as CapturedRequest,
  ApiResponse as CapturedResponse,
} from '../shared/http';

/** A history entry; large response bodies are fetched with `responseBodies.get`. */
interface HistoryEntry {
  id: string;
  request: CapturedRequest;
  response: CapturedResponse;
  timestamp: Date;
}

interface HistoryRequestPatch {
  id: string;
  request: CapturedRequest;
}

// Inline IPC channels to avoid module resolution issues in sandbox
const IPC_CHANNELS = {
  CERTIFICATES_GET: 'certificates:get',
  CERTIFICATES_PICK_FILE: 'certificates:pick-file',
  CERTIFICATES_SYSTEM_TRUST: 'certificates:system-trust',
  CERTIFICATES_IMPORT_CA: 'certificates:import-ca',
  CERTIFICATES_ADD_CLIENT: 'certificates:add-client',
  CERTIFICATES_REMOVE: 'certificates:remove',
  STORE_IMPORT_DOTENV: 'store:import-dotenv',
  STORE_EXPORT_DOTENV: 'store:export-dotenv',
  STORE_IMPORT_VAULT: 'store:import-vault',
  STORE_GET: 'store:get',
  STORE_GET_VARIABLE_CONTEXT: 'store:get-variable-context',
  STORE_SET: 'store:set',
  REQUEST_SEND: 'request:send',
  REQUEST_CANCEL: 'request:cancel',
  COLLECTION_CREATE: 'collection:create',
  COLLECTION_UPDATE: 'collection:update',
  COLLECTION_DELETE: 'collection:delete',

  // Load Testing channels
  LOADTEST_CONTEXT: 'loadtest:context',
  LOADTEST_HISTORY: 'loadtest:history',
  LOADTEST_START: 'loadtest:start',
  LOADTEST_PROGRESS: 'loadtest:progress',
  LOADTEST_SUMMARY: 'loadtest:summary',
  LOADTEST_CANCEL: 'loadtest:cancel',
  LOADTEST_EXPORT_CSV: 'loadtest:export-csv',
  LOADTEST_EXPORT_PDF: 'loadtest:export-pdf',

  // OAuth channels
  OAUTH_START_FLOW: 'oauth:start-flow',
  OAUTH_REFRESH_TOKEN: 'oauth:refresh-token',
  OAUTH_GET_TOKEN_INFO: 'oauth:get-token-info',
  OAUTH_CANCEL_ALL: 'oauth:cancel-all',

  // File operations channels
  FILE_OPEN_DIALOG: 'file:open-dialog',
  FILE_READ_CONTENT: 'file:read-content',
  FILE_READ_BINARY: 'file:read-binary',
  FILE_PICK_FOR_UPLOAD: 'file:pick-for-upload',

  // Import channels
  IMPORT_PARSE_PREVIEW: 'import:parse-preview',
  IMPORT_PARSE_FOLDER_PREVIEW: 'import:parse-folder-preview',
  IMPORT_PICK_FOLDER: 'import:pick-folder',
  IMPORT_COMMIT: 'import:commit',

  // Collections UI state channels
  COLLECTIONS_STATE_GET: 'collections-state:get',
  COLLECTIONS_STATE_SET: 'collections-state:set',

  // JSON Viewer UI state channels
  JSONVIEWER_STATE_GET: 'jsonviewer-state:get',
  JSONVIEWER_STATE_SET: 'jsonviewer-state:set',

  // Backup channels
  BACKUP_LIST: 'backup:list',
  BACKUP_RESTORE: 'backup:restore',
  BACKUP_DESCRIBE: 'backup:describe',

  // Request history and stored response bodies
  HISTORY_LIST: 'history:list',
  HISTORY_ADD: 'history:add',
  HISTORY_CLEAR: 'history:clear',
  HISTORY_UPDATE_REQUESTS: 'history:update-requests',
  RESPONSE_BODY_PUT: 'response-body:put',
  RESPONSE_BODY_GET: 'response-body:get',

  // System helpers
  OPEN_EXTERNAL: 'system:open-external',
  WINDOW_TITLE_DOUBLE_CLICK: 'window:title-double-click',

  // AI Chat channels
  AI_GET_SESSIONS: 'ai:get-sessions',
  AI_CREATE_SESSION: 'ai:create-session',
  AI_DELETE_SESSION: 'ai:delete-session',
  AI_SEND_MESSAGE: 'ai:send-message',
  AI_MESSAGE_STREAM: 'ai:message-stream',
  AI_CHECK_ENGINE: 'ai:check-engine',
  AI_UPDATE_SESSION: 'ai:update-session',

  // Notepad channels
  NOTEPAD_DROP: 'notepad:drop',
  NOTEPAD_QUIT_PENDING: 'notepad:quit-pending',
  NOTEPAD_SAVE_FILE: 'notepad:save-file',
  NOTEPAD_OPEN_FILE: 'notepad:open-file',
  NOTEPAD_READ_FILE: 'notepad:read-file',
  NOTEPAD_PREPARE_SWAGGER_PREVIEW: 'notepad:prepare-swagger-preview',
  NOTEPAD_REVEAL: 'notepad:reveal',
  NOTEPAD_OPEN_PATH: 'notepad:open-path',
  NOTEPAD_GET_PENDING_FILES: 'notepad:get-pending-files',
  NOTEPAD_FILES_AVAILABLE: 'notepad:files-available',
  NOTEPAD_BEFORE_QUIT: 'notepad:before-quit',
  NOTEPAD_QUIT_DECISION: 'notepad:quit-decision',
  NOTEPAD_COPY_PATH: 'notepad:copy-path',

  // Mock Server channels
  MOCKSERVER_LIST: 'mockserver:list',
  MOCKSERVER_CREATE_SERVER: 'mockserver:create-server',
  MOCKSERVER_UPDATE_SERVER: 'mockserver:update-server',
  MOCKSERVER_DELETE_SERVER: 'mockserver:delete-server',
  MOCKSERVER_START_SERVER: 'mockserver:start-server',
  MOCKSERVER_STOP_SERVER: 'mockserver:stop-server',
  MOCKSERVER_ADD_ROUTE: 'mockserver:add-route',
  MOCKSERVER_UPDATE_ROUTE: 'mockserver:update-route',
  MOCKSERVER_DELETE_ROUTE: 'mockserver:delete-route',
  MOCKSERVER_TOGGLE_ROUTE: 'mockserver:toggle-route',
  MOCKSERVER_PICK_FILE: 'mockserver:pick-file',
  MOCKSERVER_STATUS_CHANGED: 'mockserver:status-changed',

  // cURL channels
  CURL_EXECUTE: 'curl:execute',
  CURL_CANCEL: 'curl:cancel',

  // Auto-updater channels
  UPDATE_INSTALL: 'update:install',
  UPDATE_DOWNLOADED: 'update:downloaded',
  UPDATE_JUST_UPDATED: 'update:just-updated',

  // Network speed test channels
  NETWORK_SPEED_TEST_RUN: 'network:speed-test-run',
  NETWORK_SPEED_TEST_PROGRESS: 'network:speed-test-progress',
  NETWORK_SPEED_TEST_CANCEL: 'network:speed-test-cancel',

  // Application menu channel
  MENU_ACTION: 'menu:action',
} as const;

// Define types inline to avoid import issues
interface FormDataField {
  key: string;
  value: string;
  type: 'text' | 'file';
  enabled: boolean;
  fileName?: string;
  contentType?: string;
}

interface ApiRequest {
  id: string;
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  url: string;
  allowInsecureTls?: boolean;
  headers:
    | Record<string, string>
    | { key: string; value: string; enabled: boolean }[];
  body?: {
    type: 'none' | 'json' | 'raw' | 'form-data' | 'form-urlencoded';
    content: string;
    formDataFields?: FormDataField[];
  };
  auth?: {
    type: 'none' | 'basic' | 'bearer' | 'api-key' | 'oauth2';
    config: Record<string, string>;
  };
}

interface Collection {
  id: string;
  name: string;
  type: 'folder' | 'request';
  order?: number;
  variables?: Record<string, string>;
  parentId?: string;
  children?: Collection[];
  request?: ApiRequest;
  createdAt: Date;
  updatedAt: Date;
}

interface AppTheme {
  name: string;
  primaryColor: string;
  accentColor: string;
}

interface NotepadTab extends NotepadFileInfo {
  id: string;
  title: string;
  content: string;
  savedContent?: string;
  filePath?: string;
  isDirty: boolean;
  language?: string;
  viewState?: unknown;
  previewMode?: boolean;
  createdAt: number;
  updatedAt: number;
}

interface NotepadSettings {
  fontSize: number;
  wordWrap: 'on' | 'off';
  tabSize: number;
  formatOnSave: boolean;
  trimTrailingWhitespace: boolean;
  insertFinalNewline: boolean;
  askBeforeQuit: boolean;
}

interface NotepadState {
  tabs: NotepadTab[];
  activeTabId?: string;
  untitledCounter: number;
  settings?: NotepadSettings;
}

interface AppState {
  environments: Environment[];
  activeEnvironmentId?: string;
  globals?: Globals;
  loadTestHistory?: LoadTestHistoryEntry[];
  editorSettings?: { bodyFontSize: number };
  collections: Collection[];
  openTabs: any[];
  activeTabId?: string;
  selectedCollectionId?: string;
  theme: AppTheme;
  navOrder: string[];
  notepad?: NotepadState;
  hasCompletedThemeOnboarding?: boolean;
}

interface BackupInfo {
  id: string;
  filename: string;
  createdAt: number;
}

// OAuth 2.0 Types
interface OAuthConfig {
  grantType: 'authorization_code' | 'client_credentials' | 'device_code';
  clientId: string;
  clientSecret?: string;
  authUrl: string;
  tokenUrl: string;
  scope?: string;
  redirectUri: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: string;
  issuedAt?: string;
  credentials?: 'basic' | 'headers' | 'body';
  resource?: string;
  audience?: string;
}

interface OAuthOperationOptions {
  requestId?: string;
  timeoutMs?: number;
}

interface OAuthTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  issuedAt?: string;
  tokenType: string;
  scope?: string;
}

interface OAuthResult {
  success: boolean;
  data?: OAuthTokenResponse;
  error?: string;
}

interface CollectionsUIState {
  expandedFolderIds: string[];
}

interface JsonViewerUIState {
  expandedNodesByRequest: Record<string, string[]>;
  requestAccessOrder: string[];
}

// AI Chat Types
interface AiMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}

interface AiContext {
  request?: ApiRequest;
  response?: ApiResponse;
  fileContent?: string;
  fileName?: string;
}

interface AiSession {
  id: string;
  title: string;
  messages: AiMessage[];
  context?: AiContext;
  createdAt: number;
  updatedAt: number;
}

interface AiSessionsState {
  sessions: AiSession[];
  activeSessionId?: string;
}

interface AiSendMessageParams {
  sessionId: string;
  message: string;
  context?: AiContext;
}

interface AiSendMessageResult {
  success: boolean;
  message?: AiMessage;
  error?: string;
  tokenLimitExceeded?: boolean;
}

interface ApiResponse {
  certificateError?: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  time: number;
  size: number;
  timestamp: number;
}

// Mock Server Types
type MockResponseType = 'json' | 'text' | 'binary' | 'file';
type MockHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type MockPathMatchType = 'exact' | 'prefix' | 'wildcard' | 'regex';

interface MockRouteHeader {
  key: string;
  value: string;
  enabled: boolean;
}

interface MockRoute {
  id: string;
  enabled: boolean;
  method: MockHttpMethod;
  path: string;
  pathMatchType?: MockPathMatchType;
  statusCode: number;
  headers: MockRouteHeader[];
  delayMs?: number;
  responseType: MockResponseType;
  body: string;
  contentType?: string;
}

interface MockServerDefinition {
  id: string;
  name: string;
  host: string;
  port: number | null;
  routes: MockRoute[];
  createdAt: number;
  updatedAt: number;
}

interface MockServerRuntimeStatus {
  serverId: string;
  isRunning: boolean;
  error?: string;
}

interface MockServerIpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  details?: unknown;
}

interface MockServerListResponse {
  servers: MockServerDefinition[];
  runtimeStatus: MockServerRuntimeStatus[];
}

interface MockServerCreateParams {
  name: string;
  host?: string;
  port?: number | null;
}

interface MockServerUpdateParams {
  serverId: string;
  name?: string;
  host?: string;
  port?: number | null;
}

interface MockRouteCreateParams {
  serverId: string;
  route: Omit<MockRoute, 'id'>;
}

interface MockRouteUpdateParams {
  serverId: string;
  routeId: string;
  updates: Partial<Omit<MockRoute, 'id'>>;
}

interface MockRouteDeleteParams {
  serverId: string;
  routeId: string;
}

interface MockRouteToggleParams {
  serverId: string;
  routeId: string;
  enabled: boolean;
}

interface MockServerStatusChangedEvent {
  serverId: string;
  isRunning: boolean;
  error?: string;
}

interface MenuActionMessage {
  action: string;
  theme?: string;
  view?: string;
}

const restbroAPI = {
  certificates: {
    get: (): Promise<CertificateResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_GET),
    pickFile: (
      kind: CertificateFileKind
    ): Promise<CertificateSelection | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_PICK_FILE, kind),
    setSystemTrust: (enabled: boolean): Promise<CertificateResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_SYSTEM_TRUST, enabled),
    importCA: (input: CertificateImport): Promise<CertificateResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_IMPORT_CA, input),
    addClient: (input: ClientCertificateImport): Promise<CertificateResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_ADD_CLIENT, input),
    remove: (id: string): Promise<CertificateResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.CERTIFICATES_REMOVE, id),
  },
  store: {
    importDotenv: (): Promise<DotenvImport> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_IMPORT_DOTENV),
    exportDotenv: (scope: Globals): Promise<EnvironmentResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_EXPORT_DOTENV, scope),
    importVault: (request: VaultImport): Promise<EnvironmentResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_IMPORT_VAULT, request),
    get: (): Promise<AppState> => ipcRenderer.invoke(IPC_CHANNELS.STORE_GET),
    getVariableContext: (collectionId?: string): Promise<VariableContext> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_GET_VARIABLE_CONTEXT, collectionId),
    set: (updates: Partial<AppState>): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.STORE_SET, updates),
  },

  request: {
    send: (request: ApiRequest) =>
      ipcRenderer.invoke(IPC_CHANNELS.REQUEST_SEND, request),
    cancel: (requestId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.REQUEST_CANCEL, requestId),
  },

  collection: {
    create: (
      collection: Omit<Collection, 'id' | 'createdAt' | 'updatedAt'>
    ): Promise<Collection> =>
      ipcRenderer.invoke(IPC_CHANNELS.COLLECTION_CREATE, collection),
    update: (id: string, updates: Partial<Collection>): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.COLLECTION_UPDATE, id, updates),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.COLLECTION_DELETE, id),
  },

  loadtest: {
    context: (): Promise<
      Pick<
        AppState,
        'collections' | 'environments' | 'activeEnvironmentId' | 'globals'
      >
    > => ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_CONTEXT),
    history: (): Promise<LoadTestHistoryEntry[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_HISTORY),
    start: (
      config: LoadTestConfig
    ): Promise<{ runId: string; report: LoadTestReport }> =>
      ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_START, config),
    cancel: (runId: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_CANCEL, { runId }),
    exportCsv: (runId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_EXPORT_CSV, { runId }),
    exportPdf: (
      runId: string,
      summary: LoadTestSummary
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.LOADTEST_EXPORT_PDF, { runId, summary }),
    onProgress: (
      callback: (progress: LoadTestProgressTick) => void
    ): (() => void) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: LoadTestProgressTick
      ): void => callback(data);
      ipcRenderer.on(IPC_CHANNELS.LOADTEST_PROGRESS, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.LOADTEST_PROGRESS, listener);
    },
    onSummary: (callback: (summary: LoadTestSummary) => void): (() => void) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        data: LoadTestSummary
      ): void => callback(data);
      ipcRenderer.on(IPC_CHANNELS.LOADTEST_SUMMARY, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.LOADTEST_SUMMARY, listener);
    },
  },

  oauth: {
    startFlow: (
      config: OAuthConfig,
      options?: OAuthOperationOptions
    ): Promise<OAuthResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.OAUTH_START_FLOW, config, options),
    refreshToken: (
      config: OAuthConfig,
      options?: OAuthOperationOptions
    ): Promise<OAuthResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.OAUTH_REFRESH_TOKEN, config, options),
    getTokenInfo: (
      config: OAuthConfig
    ): Promise<{ isValid: boolean; expiresIn?: number }> =>
      ipcRenderer.invoke(IPC_CHANNELS.OAUTH_GET_TOKEN_INFO, config),
    cancelAll: (
      requestId?: string
    ): Promise<{ ok: boolean; cancelled: boolean }> =>
      ipcRenderer.invoke(IPC_CHANNELS.OAUTH_CANCEL_ALL, requestId),
  },

  files: {
    openDialog: (): Promise<{ canceled: boolean; filePaths: string[] }> =>
      ipcRenderer.invoke(IPC_CHANNELS.FILE_OPEN_DIALOG),
    readContent: (
      filePath: string
    ): Promise<{ success: boolean; content: string; filePath: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.FILE_READ_CONTENT, filePath),
    readBinary: (
      filePath: string
    ): Promise<{ success: boolean; content: string; filePath: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.FILE_READ_BINARY, filePath),
    pickForUpload: (): Promise<{
      canceled: boolean;
      filePath?: string;
      fileName?: string;
      contentType?: string;
    }> => ipcRenderer.invoke(IPC_CHANNELS.FILE_PICK_FOR_UPLOAD),
  },

  import: {
    parsePreview: (
      fileContent: string
    ): Promise<{ success: boolean; preview?: any; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORT_PARSE_PREVIEW, fileContent),
    pickFolder: (): Promise<{ canceled: boolean; folderPath?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORT_PICK_FOLDER),
    parseFolderPreview: (
      folderPath: string
    ): Promise<{ success: boolean; preview?: any; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORT_PARSE_FOLDER_PREVIEW, folderPath),
    commit: (preview: any): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.IMPORT_COMMIT, preview),
  },

  collectionsState: {
    get: (): Promise<CollectionsUIState> =>
      ipcRenderer.invoke(IPC_CHANNELS.COLLECTIONS_STATE_GET),
    set: (uiState: CollectionsUIState): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.COLLECTIONS_STATE_SET, uiState),
  },

  jsonViewerState: {
    get: (): Promise<JsonViewerUIState> =>
      ipcRenderer.invoke(IPC_CHANNELS.JSONVIEWER_STATE_GET),
    set: (uiState: JsonViewerUIState): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.JSONVIEWER_STATE_SET, uiState),
  },

  backups: {
    list: (): Promise<BackupInfo[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.BACKUP_LIST),
    restore: (backupId: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.BACKUP_RESTORE, backupId),
    describe: (
      backupId: string
    ): Promise<{
      collections: number;
      requests: number;
      sizeBytes: number;
    } | null> => ipcRenderer.invoke(IPC_CHANNELS.BACKUP_DESCRIBE, backupId),
  },

  history: {
    list: (): Promise<HistoryEntry[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.HISTORY_LIST),
    add: (entry: HistoryEntry): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.HISTORY_ADD, entry),
    clear: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_CLEAR),
    updateRequests: (patches: HistoryRequestPatch[]): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.HISTORY_UPDATE_REQUESTS, patches),
  },

  responseBodies: {
    /** Store UTF-8 bytes once; resolves to the body reference. */
    put: (data: Uint8Array): Promise<string> =>
      ipcRenderer.invoke(IPC_CHANNELS.RESPONSE_BODY_PUT, data),
    get: (bodyRef: string): Promise<Uint8Array | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.RESPONSE_BODY_GET, bodyRef),
  },

  system: {
    openExternal: (url: string): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.OPEN_EXTERNAL, url),
  },

  window: {
    /** Apply the OS double-click-on-title-bar action (zoom / minimise). */
    titleDoubleClick: (): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TITLE_DOUBLE_CLICK),
  },

  menu: {
    /** Subscribe to native application-menu commands. Returns a disposer. */
    onAction: (callback: (action: MenuActionMessage) => void): (() => void) => {
      const handler = (_: unknown, action: MenuActionMessage): void =>
        callback(action);
      ipcRenderer.on(IPC_CHANNELS.MENU_ACTION, handler);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.MENU_ACTION, handler);
    },
  },

  notepad: {
    saveFile: (args: NotepadSaveRequest): Promise<NotepadFileResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_SAVE_FILE, args),
    openFile: (): Promise<NotepadFileResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_OPEN_FILE),
    readFile: (filePath: string): Promise<NotepadFileResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_READ_FILE, filePath),
    // The isolated preload obtains paths only from a real OS drop. The page
    // cannot supply paths to the approval channel.
    onFileDrop: (
      callback: (paneId: number, paths: string[]) => void
    ): (() => void) => {
      const receive = (event: DragEvent): void => {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const pane = event.target.closest('#notepad-tab.active .notepad-pane');
        if (!pane || !event.target.closest('.notepad-editor-area')) return;
        const paths = Array.from(event.dataTransfer?.files ?? [], (file) =>
          webUtils.getPathForFile(file)
        ).filter(Boolean);
        if (!paths.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const paneId = pane.getAttribute('data-pane-root') === '1' ? 1 : 0;
        void ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_DROP, paths).then(
          (accepted: string[]) => callback(paneId, accepted),
          () => callback(paneId, [])
        );
      };
      window.addEventListener('drop', receive, true);
      return () => window.removeEventListener('drop', receive, true);
    },
    prepareSwaggerPreview: (
      content: string
    ): Promise<{
      ok?: boolean;
      canceled?: boolean;
      error?: string;
      code?: string;
      previewId?: string;
      previewUrl?: string;
    }> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_PREPARE_SWAGGER_PREVIEW, content),
    openPath: (filePath: string): Promise<NotepadFileResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_OPEN_PATH, filePath),
    getPendingFiles: (): Promise<string[]> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_GET_PENDING_FILES),
    revealInFolder: (filePath: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_REVEAL, filePath),
    copyPath: (filePath: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC_CHANNELS.NOTEPAD_COPY_PATH, filePath),
    onFilesAvailable: (callback: () => void): (() => void) => {
      const handler = () => callback();
      ipcRenderer.on(IPC_CHANNELS.NOTEPAD_FILES_AVAILABLE, handler);
      return () =>
        ipcRenderer.removeListener(
          IPC_CHANNELS.NOTEPAD_FILES_AVAILABLE,
          handler
        );
    },
    quitPending: (id: string): void =>
      ipcRenderer.send(IPC_CHANNELS.NOTEPAD_QUIT_PENDING, id),
    onBeforeQuit: (callback: (requestId: string) => void): (() => void) => {
      const handler = (_: unknown, requestId: string) => callback(requestId);
      ipcRenderer.on(IPC_CHANNELS.NOTEPAD_BEFORE_QUIT, handler);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.NOTEPAD_BEFORE_QUIT, handler);
    },
    sendQuitDecision: (requestId: string, canQuit: boolean): void => {
      ipcRenderer.send(IPC_CHANNELS.NOTEPAD_QUIT_DECISION, requestId, canQuit);
    },
  },

  ai: {
    getSessions: (): Promise<AiSessionsState> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_GET_SESSIONS),
    createSession: (context?: AiContext): Promise<AiSession> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_CREATE_SESSION, context),
    deleteSession: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_DELETE_SESSION, sessionId),
    updateSession: (
      sessionId: string,
      updates: { title?: string; context?: AiContext }
    ): Promise<AiSession | null> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_UPDATE_SESSION, sessionId, updates),
    sendMessage: (params: AiSendMessageParams): Promise<AiSendMessageResult> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_SEND_MESSAGE, params),
    onMessageStream: (
      callback: (data: { requestId: string; chunk: string }) => void
    ): (() => void) => {
      ipcRenderer.on(IPC_CHANNELS.AI_MESSAGE_STREAM, (_, data) =>
        callback(data)
      );
      return () =>
        ipcRenderer.removeAllListeners(IPC_CHANNELS.AI_MESSAGE_STREAM);
    },
    checkEngine: (): Promise<{ available: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC_CHANNELS.AI_CHECK_ENGINE),
  },

  mockServer: {
    list: (): Promise<MockServerIpcResponse<MockServerListResponse>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_LIST),
    createServer: (
      params: MockServerCreateParams
    ): Promise<MockServerIpcResponse<MockServerDefinition>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_CREATE_SERVER, params),
    updateServer: (
      params: MockServerUpdateParams
    ): Promise<MockServerIpcResponse<MockServerDefinition>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_UPDATE_SERVER, params),
    deleteServer: (serverId: string): Promise<MockServerIpcResponse<void>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_DELETE_SERVER, serverId),
    startServer: (serverId: string): Promise<MockServerIpcResponse<void>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_START_SERVER, serverId),
    stopServer: (serverId: string): Promise<MockServerIpcResponse<void>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_STOP_SERVER, serverId),
    addRoute: (
      params: MockRouteCreateParams
    ): Promise<MockServerIpcResponse<MockRoute>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_ADD_ROUTE, params),
    updateRoute: (
      params: MockRouteUpdateParams
    ): Promise<MockServerIpcResponse<MockRoute>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_UPDATE_ROUTE, params),
    deleteRoute: (
      params: MockRouteDeleteParams
    ): Promise<MockServerIpcResponse<void>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_DELETE_ROUTE, params),
    toggleRoute: (
      params: MockRouteToggleParams
    ): Promise<MockServerIpcResponse<MockRoute>> =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_TOGGLE_ROUTE, params),
    pickFile: (): Promise<
      MockServerIpcResponse<{ canceled: boolean; filePath: string | null }>
    > => ipcRenderer.invoke(IPC_CHANNELS.MOCKSERVER_PICK_FILE),
    onStatusChanged: (
      callback: (event: MockServerStatusChangedEvent) => void
    ): (() => void) => {
      ipcRenderer.on(IPC_CHANNELS.MOCKSERVER_STATUS_CHANGED, (_, event) =>
        callback(event)
      );
      return () =>
        ipcRenderer.removeAllListeners(IPC_CHANNELS.MOCKSERVER_STATUS_CHANGED);
    },
  },

  curl: {
    execute: (request: CurlExecuteRequest): Promise<CurlExecuteResponse> =>
      ipcRenderer.invoke(IPC_CHANNELS.CURL_EXECUTE, request),
    cancel: (requestId: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC_CHANNELS.CURL_CANCEL, requestId),
  },

  update: {
    install: (): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.UPDATE_INSTALL),
    onDownloaded: (
      callback: (data: { version: string }) => void
    ): (() => void) => {
      ipcRenderer.on(IPC_CHANNELS.UPDATE_DOWNLOADED, (_, data) =>
        callback(data)
      );
      return () =>
        ipcRenderer.removeAllListeners(IPC_CHANNELS.UPDATE_DOWNLOADED);
    },
    onJustUpdated: (
      callback: (data: { version: string }) => void
    ): (() => void) => {
      ipcRenderer.on(IPC_CHANNELS.UPDATE_JUST_UPDATED, (_, data) =>
        callback(data)
      );
      return () =>
        ipcRenderer.removeAllListeners(IPC_CHANNELS.UPDATE_JUST_UPDATED);
    },
  },

  network: {
    runSpeedTest: (): Promise<{
      ok: boolean;
      downloadMbps: number;
      uploadMbps: number;
      pingMs: number;
      error?: string;
    }> => ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SPEED_TEST_RUN),
    cancelSpeedTest: (): Promise<void> =>
      ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SPEED_TEST_CANCEL),
    onSpeedTestProgress: (
      callback: (data: {
        phase: 'starting' | 'download' | 'upload' | 'done' | 'error';
        mbps: number;
        ratio: number;
      }) => void
    ): (() => void) => {
      const handler = (_: unknown, data: unknown): void =>
        callback(data as Parameters<typeof callback>[0]);
      ipcRenderer.on(IPC_CHANNELS.NETWORK_SPEED_TEST_PROGRESS, handler);
      return () =>
        ipcRenderer.removeListener(
          IPC_CHANNELS.NETWORK_SPEED_TEST_PROGRESS,
          handler
        );
    },
  },
};

contextBridge.exposeInMainWorld('restbro', restbroAPI);
contextBridge.exposeInMainWorld('electronAPI', restbroAPI);

export type RestbroAPI = typeof restbroAPI;
