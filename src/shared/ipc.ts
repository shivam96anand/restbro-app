export const IPC_CHANNELS = {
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
  /** Open a specific path (used by OS file-association handler). */
  NOTEPAD_OPEN_PATH: 'notepad:open-path',
  /** Drain pending OS file requests in arrival order. */
  NOTEPAD_GET_PENDING_FILES: 'notepad:get-pending-files',
  /** Main → renderer push: OS file requests are available to drain. */
  NOTEPAD_FILES_AVAILABLE: 'notepad:files-available',
  /** Main → renderer push: app is about to quit; check for unsaved changes. */
  NOTEPAD_BEFORE_QUIT: 'notepad:before-quit',
  /** Renderer → main reply: ok to quit (or cancel). */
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
  /** Renderer → main: run a one-shot download/upload speed test. */
  NETWORK_SPEED_TEST_RUN: 'network:speed-test-run',
  /** Main → renderer push: live progress while test runs. */
  NETWORK_SPEED_TEST_PROGRESS: 'network:speed-test-progress',
  /** Renderer → main: cancel an in-flight test. */
  NETWORK_SPEED_TEST_CANCEL: 'network:speed-test-cancel',

  // Application menu channel
  /** Main → renderer push: a native menu item was activated. */
  MENU_ACTION: 'menu:action',
} as const;

export type IpcChannelKey = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
