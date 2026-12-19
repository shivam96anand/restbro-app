# Restbro Architecture

## Process Model

Restbro is an Electron app with three isolated process layers. The renderer never has direct access to Node.js or the file system — all privileged operations go through IPC.

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Electron Application                         │
│                                                                     │
│  ┌──────────────┐    ┌──────────────┐    ┌───────────────────────┐  │
│  │              │    │              │    │                       │  │
│  │  Main Process│◄──►│   Preload    │◄──►│   Renderer Process    │  │
│  │  (Node.js)   │IPC │  (Bridge)    │API │   (Browser)           │  │
│  │              │    │              │    │                       │  │
│  └──────┬───────┘    └──────────────┘    └───────────┬───────────┘  │
│         │                                            │              │
│         ▼                                            ▼              │
│  ┌──────────────┐                         ┌───────────────────────┐ │
│  │ File System  │                         │  DOM / UI             │ │
│  │ Network      │                         │  (Vanilla TS +        │ │
│  │ database.json│                         │   React islands)      │ │
│  │ OS APIs      │                         │                       │ │
│  └──────────────┘                         └───────────────────────┘ │
└─────────────────────────────────────────────────────────────────────┘
```

## Data Flow

```
  Renderer                    Preload                     Main
  ────────                    ───────                     ────

  User clicks "Send"
        │
        ▼
  window.restbro              contextBridge
  .request.send(req) ──────►  ipcRenderer.invoke() ──────► ipc-manager.ts
                                                                 │
                                                                 ▼
                                                          request-builder.ts
                                                          (resolve variables,
                                                           build headers)
                                                                 │
                                                                 ▼
                                                          request-engine.ts
                                                          (Node http/https)
                                                                 │
                                                                 ▼
                                                          Format response
                                                                 │
                              contextBridge                      │
  Update response UI ◄──────  returns result  ◄─────────────────┘
```

## Security Model

```
  Renderer (sandboxed)          Preload                   Main (trusted)
  ────────────────────          ───────                   ──────────────
  ✗ No Node.js APIs             Whitelisted               ✓ Full Node.js
  ✗ No require/import           IPC channels              ✓ File system
  ✗ No file system              only                      ✓ Network requests
  ✗ No localStorage                                       ✓ database.json
    for persistence                                       ✓ OS integration
        │                                                       ▲
        └───── window.restbro.* (typed API) ────────────────────┘
                    Only entry point
```

Settings enforced:
- `nodeIntegration: false`
- `contextIsolation: true`
- `sandbox: true`

## Directory Structure

```
src/
├── main/                    # Main process (Node.js)
│   ├── index.ts             # App boot, window creation, lifecycle
│   └── modules/             # One module per concern (≤300 lines each)
│       ├── ipc-manager.ts       # IPC handler registration
│       ├── store-manager.ts     # Persistence (database.json, debounced writes)
│       ├── request-builder.ts   # Request assembly + variable resolution
│       ├── request-transport.ts # shared HTTP execution and redirect policy
│       ├── request-proxy.ts     # system and manual HTTP(S) proxies
│       ├── certificate-ipc.ts   # opaque file selections and settings
│       ├── certificate-store.ts # private identities and CA imports
│       ├── https-agent-cache.ts # verified TLS and per-identity pools
│       ├── request-manager.ts   # Request lifecycle orchestration
│       ├── variables.ts         # Variable resolution (req > env > folder > global)
│       ├── oauth.ts             # Shared OAuth exchanges and scoped cancellation
│       ├── oauth-http.ts        # OAuth deadlines and response validation
│       ├── oauth-transport.ts   # token POSTs over the shared request engine
│       ├── oauth-flows.ts       # PKCE/browser and device authorization
│       ├── request-oauth.ts     # Token preparation for requests and load tests
│       ├── ai-engine.ts         # LLM integration
│       ├── curl-executor.ts     # Native cURL process lifecycle and cancellation
│       ├── curl/                # Renderer ownership, body decoding and response metadata
│       ├── loadtest-ipc.ts      # Load test lifecycle, context and history
│       ├── loadtest-target.ts   # Resolve an edited request and redact report metadata
│       ├── loadtest-engine.ts   # Scheduling, OAuth, cancellation and sample retention
│       ├── loadtest-summary.ts  # HTTP metrics and delivery outcomes
│       ├── loadtest-export.ts   # CSV/PDF export
│       ├── jks-parser.ts        # SSL/TLS certificate parsing
│       ├── update-manager.ts    # Auto-update
│       ├── window-manager.ts    # Window lifecycle
│       ├── mock-server/         # Mock server subsystem
│       └── importers/           # Postman/Insomnia/API Courier import
│
├── preload/                 # Preload scripts (bridge layer)
│   └── index.ts             # contextBridge → window.restbro.* API (~50 methods)
│
├── renderer/                # Renderer process (browser context)
│   ├── index.ts             # Manager initialization and orchestration
│   ├── event-listeners.ts   # Central event hub for DOM events
│   ├── components/          # UI components organized by feature
│   │   ├── app-manager.ts       # App shell
│   │   ├── tabs-manager.ts      # Tab management
│   │   ├── collections/         # Collection tree UI
│   │   ├── request/             # Request editor, auth, body, variables
│   │   │   └── editors/         # Header/Params/Form editors
│   │   ├── response-viewer/     # Response display + search
│   │   ├── environments/        # Environment variable management
│   │   ├── loadtest/            # Load testing UI
│   │   ├── mock-server/         # Mock server UI
│   │   ├── ask-ai/              # AI chat UI
│   │   ├── json-viewer/         # JSON formatting/parsing/search
│   │   ├── notepad/             # Notepad feature
│   │   ├── import/              # Import dialogs
│   │   └── tabs/                # Tab state + rendering
│   ├── utils/               # Shared utilities (theme, modals, icons)
│   ├── types/               # Renderer-specific type definitions
│   └── styles/              # SCSS stylesheets
│
├── shared/                  # Shared between main and renderer
│   ├── types.ts             # Core domain types (Collection, ApiRequest, ApiResponse)
│   ├── ipc.ts               # IPC channel constants (single source of truth)
│   └── system-variables.ts  # System variable helpers ({{timestamp}}, etc.)
│
└── features/                # Standalone feature modules
    └── json-compare/        # JSON diff tool (React + Web Workers)
```

## State Management

Restbro uses an IPC-based state model — no Redux, Zustand, or other state library.

```
  Renderer                           Main Process
  ────────                           ────────────
  Manager classes                    StoreManager
  (in-memory UI state)               │
        │                            ├── database.json (persistent state)
        │                            ├── Debounced writes
        ▼                            ├── flush() on shutdown
  window.restbro.store.get() ──────► │
  window.restbro.store.set() ──────► │
```

- **Persistent state** (collections, requests, environments, settings) → `StoreManager` in main process → `database.json`
- The request editor and code previews call `store:get-variable-context` for the active environment, globals, and merged folder variables. Main resolves folder ancestry before returning these fields across IPC.
- **Response retention** → history keeps the latest 100 entries across all requests with complete captured response bodies, regardless of body size. Open tabs also retain complete responses and REST/SOAP response stashes across restarts. The history count limit applies in memory, on save, and on load; no response-body size budget is applied during persistence.
- **Transient UI state** (open panels, scroll positions) → vanilla TS manager classes in renderer
- **No localStorage** for persistence — all goes through IPC to main

## Adding a New Feature

1. Define types in `src/shared/types.ts`
2. Add IPC channel constants in `src/shared/ipc.ts`
3. Implement the handler in `src/main/modules/ipc-manager.ts`
4. Expose the typed API in `src/preload/index.ts` under `window.restbro.*`
5. Build the renderer UI in `src/renderer/components/<feature>/`


### cURL tab execution

The cURL tab uses the system cURL executable (`/usr/bin/curl` on macOS/Linux,
`%SystemRoot%\System32\curl.exe` on Windows). Ordinary API requests still use
Node HTTP/HTTPS. The cURL IPC launches a fixed executable with an argument array
and `shell: false`; it never runs a shell command. An allowlist accepts a single
HTTP(S) transfer and inline request data. `src/shared/curl/options.ts` rejects file reads,
file output, config/netrc loading, shell expansion and multiple transfers rather
than ignoring them. Shell-style quoting, combined flags, `--name=value` and
copied prompt prefixes are handled by `src/shared/curl/tokenize.ts`. The main process validates each command independently. The Pin preview uses the same parser.

Native cURL owns redirects, credential forwarding rules, compression, proxying,
HTTP versions, retries and timeouts. Availability of newer flags depends on the
installed cURL version. User curlrc files are disabled; inherited proxy and trust
environment settings remain effective. No shell variables are expanded.

The initiating renderer document owns each native request. Reload, destruction
or renderer failure cancels its transfers, including retries. Switching tabs
or opening another command preserves the current transfer. Its original command
and response stay paired in the session history. The 50-entry limit applies to
drafts, pins and results together. The oldest unpinned entry is evicted first.

Responses normally stream into memory. With retries enabled, cURL writes to a
private seekable file so it can truncate the previous attempt before retrying.
The display limit is 50 MB for bodies and 1 MB for headers. Temporary files are
removed on completion or cancellation. Shutdown awaits process and file cleanup.
Only sanitized metadata leaves native diagnostics. HTTP status and cURL exit
status are separate, including for `--fail-with-body`.

`src/renderer/components/curl/` owns the view, history and result panels.
Copy uses the original decoded body or the redacted headers, depending on the
active panel. Large JSON uses the response text worker and a virtualized editor.
Leaving the tab disposes the editor and worker. A hidden response waits for the
tab to become visible. Request previews mask credential fields before shell
escaping in the shareable copy. The original command remains executable.

Tests in `curl-native-integration.test.ts` compare local captured requests with
the system cURL executable, and require permission to bind loopback ports. They
never call external services. File uploads/downloads and shell pipelines remain
terminal operations; inline forms are supported in this tab.
