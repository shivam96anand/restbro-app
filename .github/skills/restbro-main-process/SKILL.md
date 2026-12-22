---
name: restbro-main-process
description: 'Restbro main-process and IPC architecture — adding whitelisted IPC channels in src/shared/ipc.ts, handlers in ipc-manager.ts, focused service modules under src/main/modules, the preload contextBridge, StoreManager persistence in database.json, and the security rules (approved paths, secret redaction, no renderer file access). Use when a feature needs files, network, native dialogs, child processes, OAuth, mock servers, load tests, or anything that must persist across restarts; when adding window.restbro APIs; when writing or migrating AppState; or when reviewing Electron security. Prevents dynamic IPC channels, path traversal, leaked tokens, data-loss migrations, and god modules.'
---

# Restbro — Main Process, IPC & Persistence

Main is the only trusted process. It owns the filesystem, the network, native
dialogs, and all secrets. The renderer can do nothing except call the explicit
methods on `window.restbro`.

## 1. Channel → handler → bridge

### `src/shared/ipc.ts`

```ts
FEATURE_DO_THING: 'feature:do-thing',
```

Namespace matches the feature; verb is kebab-case. Group under a `//` comment
block with siblings. Push channels (main → renderer) are named for the fact:
`feature:progress`, `feature:status-changed`.

**Never** compute a channel name at runtime. **Never** add a
"call any function" handler.

### `src/main/modules/ipc-manager.ts`

Register the handler; keep it thin and delegate:

```ts
ipcMain.handle(
  IPC_CHANNELS.FEATURE_DO_THING,
  async (_, params: FeatureParams) => featureService.doThing(params)
);
```

- Type the payload with a shared type — never `any` past the boundary.
- Validate anything renderer-supplied *inside main* (ids, paths, limits).
- Return structured results (`{ ok, error? }` or a typed object). Let the
  renderer render the error; do not `throw` raw Node errors across IPC.
- Push events go through the window's `webContents.send(...)`.

### `src/preload/index.ts` — two edits

1. The file keeps an **inlined copy of `IPC_CHANNELS`** (it cannot import from
   `src/shared` under sandbox). Add the constant there too, or you get
   `undefined` channels at runtime.
2. Add the typed method under the matching `restbroAPI.<group>` object, and
   update the exported typings if shared shapes changed.

Preload contains **no logic** — just `ipcRenderer.invoke`/`on` wrappers.
Subscriptions return an unsubscribe function.

## 2. Service modules — `src/main/modules/*.ts`

One concern per file, **≤ 300 lines**, exported as a singleton instance
(`export const featureService = new FeatureService()`), matching
`request-manager.ts`, `oauth.ts`, `mock-server-manager.ts`, `network-speed.ts`.
Bigger subsystems get a folder (`mock-server/`, `importers/`).

Boot order lives in `src/main/index.ts`: store → AI → IPC → window, with
`storeManager.flush()` on quit. Anything with a timer or socket needs an
explicit shutdown path.

Existing behaviour you must not casually change:

- **Networking** — requests run through Node `http`/`https` in
  `request-builder.ts` / `request-manager.ts`, never renderer `fetch`.
  Variable precedence is **request > environment > folder chain (nearest
  ancestor wins) > globals**. Source-qualified references (`{{@env.name}}`, `{{@folder.name}}`, `{{@global.name}}`) select exactly that scope. Main and renderer share `src/shared/template-variables.ts`. Never override a user-supplied
  header; auto-set `Content-Type`/`Content-Length` only when absent.
  Cancellation is keyed by request id. `request-transport.ts` and
  `request-proxy.ts` serve REST, SOAP, OAuth form exchanges and load tests.
  Keep proxy TLS independent from the destination identity. Follow the system
  route unless a manual proxy is configured. Preserve cancellation through CONNECT.
- **Certificates** — `https-agent-cache.ts` combines bundled roots, extra roots,
  optional OS trust and imported CAs. An explicit request truststore wins.
  Client identities match the resolved host and port. Convert PFX to an identity
  before loading it so unrelated certificates cannot change server trust.
  Only a native confirmation permits a single unverified API send. It never
  authorizes redirects, token exchanges, proxy connections or load tests.
- **OAuth** — `oauth.ts` owns shared exchanges and cancellation by request id.
  `oauth-http.ts` handles validation, redaction, credential encoding and the
  deadline including response bodies. `oauth-flows.ts` owns browser and device
  flows. Offer Basic header or request body. New Basic requests use literal
  values. Preserve encoding on existing requests, including missing or
  `headers` credentials that use form encoding. Keep refreshes consistent.
  `oauth-transport.ts` only follows same-origin 307 and 308 redirects.
  `request-oauth.ts` prepares tokens for ordinary requests and
  load tests. Reuse valid tokens, renew expired/expiring tokens, and force one
  renewal on an API 401. Refresh-token rotation and token issue time must survive
  updates; missing expiry stays unknown. Only an invalid/expired refresh grant
  falls back to a new grant. Pass `{ requestId }` through OAuth IPC options and
  `cancelAll(requestId)` to cancel that request's work; omitting the id cancels
  all consumers. Validate `state`, match callback origin/path, and always close
  browser windows. Renderer updates must preserve credential templates and the
  owning request's latest fields.
- **AI** (`ai-engine.ts`) — local LLM at `http://localhost:9999` only. Stream
  chunks over IPC. Enforce `AI_MAX_CONTEXT_CHARS`. Never call a third-party AI service.
- **Load testing** — `loadtest-ipc.ts` provides scoped `loadtest:context` and
  `loadtest:history` reads. `loadtest-target.ts` resolves a single request snapshot.
  `loadtest-engine.ts` owns one cancellable run, including OAuth and pending responses.
  Report real HTTP statuses, latency and completion throughput separately from client
  failures, cancellations and unsent work. Persist up to 50 redacted summaries.
  CSV samples expire in memory after five minutes. PDF uses the retained summary.
- **Mock server** (`mock-server/`) — lifecycle owned by main; the renderer only commands.

## 3. Persistence — `store-manager.ts`

Main owns these files under `app.getPath('userData')`, all mode `0600` and
written atomically (temp file + rename, `atomic-file.ts`):

- `database.json` — the core state (collections, open tabs, environments, …).
- `store/<key>.json` — `SEGMENT_KEYS` in `store-segments.ts` (`history`,
  `notepad`, `jsonCompareUIState`, `jsonViewerUIState`, `mockServers`). These
  grow with user content, so they live in their own files.
- `response-bodies/<uuid>.body` — large captured response bodies
  (`response-body-store.ts`), written once and read on demand.

`setState` marks only the touched files dirty; the debounced (500 ms) write
rewrites just those, segments before the core. `flush()` on quit; rolling
backups (max 5, auto every 24 h) are one combined snapshot plus a `.refs`
sidecar listing the bodies it references. Any main-thread work per save must
stay proportional to what changed: never re-serialize unrelated or large data.
`serializeCore` reuses each collection item's cached JSON, so **main must never
mutate a collection item in place** — replace the item (as the `collection:*`
handlers do) or the cached JSON goes stale.

The main-only `certificateStore` is excluded from generic store IPC.
Use `certificates:*` for summaries, file selection and changes. The native
picker returns an opaque ID and basename. Keep private key material in main
and protect it with OS-backed safe storage before persistence.

To add renderer-visible persisted state:

1. Add the field to `AppState` in `src/shared/types.ts`.
2. Add a `default…` constant and include it in `defaultState`.
3. Extend `mergeLoadedData()` so old databases get the default **merged in**.
4. Read it in `RestbroRenderer.loadInitialState()`, write it in `saveState()`.

Rules:

- **Migrations are additive only.** Merge loaded data into `defaultState`.
  Never delete, rename in place, or reshape a field that existing users have —
  a bad migration destroys real user data.
- The request editor and code previews read variable scopes using
  `store:get-variable-context`. Return the active environment, globals, and
  merged ancestor variables so IPC serialization stays independent of response size.
- Never write files from the renderer. Route small UI state through the
  dedicated channels (`collections-state:*`, `jsonviewer-state:*`) or `store:set`.
- History retains the newest 100 entries with complete captured response bodies,
  without per-response or cumulative body-size caps. Open tabs also preserve
  complete responses, including REST/SOAP stashes. Bodies above
  `INLINE_BODY_LIMIT` (`src/shared/response-body.ts`) are stored once in the
  response body store and persisted as a `bodyRef` with an empty `body`; legacy
  inline bodies move there on load and restore. History is served and changed
  only through `history:*` (`history-store.ts` / `history-ipc.ts`):
  `store:get` never returns it and `store:set` ignores it. The renderer uploads
  bodies with `response-body:put` and loads them with `response-body:get`.
  `historyStore` deletes bodies no longer referenced by history, open tabs or a
  snapshot's `.refs` sidecar after a grace period. Enforce history count in
  `sanitizeUpdatesForPersistence()` on both writes and loads. JSON Compare
  preserves both drafts in full and keeps legacy truncation warnings until
  the affected input is replaced. On first install or upgrade, enable Ignore array
  order and persist `jsonCompareUIState.arrayOrderDefaultApplied`. Once set,
  restore the saved preference and differences pane height.
- Deleting or overwriting collections/requests requires explicit user confirmation.
- `restoreLockUntil` intentionally drops writes during a Time Machine restore —
  don't "simplify" it away.

## 4. Security — non-negotiable

- Keep `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` in
  `window-manager.ts`. Never weaken them, not even temporarily.
- **File paths from the renderer are untrusted.** They are only honoured if
  registered in `approved-paths.ts` (via a native dialog or an OS file-open
  event); otherwise return `FILE_ACCESS_DENIED_MESSAGE`. `approveFile()`
  resolves paths so `../` cannot escape.
- Validate any renderer-supplied id used in a path (see `restoreBackup`'s
  `/[\/\\]|\.\./` guard).
- **Never log or return secrets.** Use `redactHeaders` / `isSensitiveHeader`
  from `src/shared/redact.ts` (and `curl-display.ts` when building shareable commands)
  instead of `JSON.stringify(headers)`. This covers Authorization, cookies,
  tokens, API keys, client secrets, JKS passwords, private keys.
- No telemetry, analytics, crash-reporting SaaS, or remotely loaded code.
- External links go through `system:open-external` (`shell.openExternal`), never
  `window.open` to an untrusted URL.

## 5. Checklist

- [ ] Channel in `src/shared/ipc.ts` **and** the preload inline copy
- [ ] Handler in `ipc-manager.ts` delegating to a ≤ 300-line module
- [ ] Payloads typed from `src/shared/types.ts`; validated in main
- [ ] Structured error results, not thrown Node errors
- [ ] Any path checked against `approvedPaths`
- [ ] Secrets redacted before logging/returning
- [ ] New `AppState` field defaulted **and** merged for old databases
- [ ] Unbounded payloads capped in `sanitizeUpdatesForPersistence`
- [ ] Timers/sockets cleaned up on quit

## Maintaining this skill

Update this file in the same PR when you change `src/shared/ipc.ts`,
`src/preload/index.ts`, `ipc-manager.ts`, `store-manager.ts` (defaults,
migrations, sanitizers, backup retention), `approved-paths.ts`,
`src/shared/redact.ts`, or `window-manager.ts` security flags. If a rule here
no longer matches the code, the code wins — fix the skill.

### Notepad files and quit

Keep the All Files picker and file associations for scripts and unknown
extensions. The isolated preload obtains file paths from trusted drop events
via `webUtils.getPathForFile`. Only the main frame can approve them on
`notepad:drop`. Never expose the approval method to page code.

`src/shared/notepad.d.ts` carries encoding and disk revision metadata.
`notepad-file-read.ts` checks text encoding, binary input and size.
`notepad-file-save.ts` checks approval, open destinations and disk revisions
before replacing a file. Retain those checks on Save As and restored sessions.

Register the quit listener before lazy initialization. An outstanding
`notepad:quit-pending` decision waits for the user's choice. Both window
close and app quit require the renderer's approval and a successful final
session flush. Keep the database writes serialized.


### cURL tab exception to the Node transport

`curl-executor.ts` launches the fixed system cURL binary with `shell: false`.
Keep `src/shared/curl/options.ts` an explicit allowlist: HTTP(S), one URL, inline data only.
Do not allow local file/config/output flags or replace the allowlist with native
pass-through. Keep `--disable` first to suppress curlrc, enforce HTTP(S) redirect
protocols, cap captured output, sanitize native diagnostics, and remove private
temporary headers after every outcome. `cancelAllCurl()` waits for process and
temporary-file cleanup during app shutdown. Ordinary API requests keep the Node
transport. Adding a supported option requires checking its file/network side
effects and extending the native parity and boundary tests.

The cURL bridge uses the contract in `src/shared/curl.d.ts`. Keep command
validation in main even though Pin shares the parser. Route execution and
cancellation through `curl/owner.ts` to scope native transfers to the initiating
document. Clean up the private seekable response file used for retries along
with the temporary headers. Maintain the original decoded text independently
of the formatted display and expose a notice for binary responses.

### Environment persistence and protection

`environment-ipc.ts` registers `store:import-dotenv`, `store:export-dotenv` and
`store:import-vault` through the shared IPC constants and preload store bridge.
Use native pickers for files. Vault reads require interactive consent and
fixed CLI arguments. Never persist vault sessions or include CLI output in
errors. A read imports a snapshot into the selected scope.

`Environment` can carry `color`, `parentId`, `defaultFor` and `protection`.
Environment and global scopes support `variableDisabled` and `variableSecrets`.
Keep `sealedVariables` confined to disk. Use `protectScopes` for database and
backup writes and `unlockScopes` for startup and restore. Keychain failures
must preserve the database and block plaintext fallback. Set
`environmentBackupsProtected` only after legacy snapshots migrate successfully.
Use blank secret placeholders for shareable exports.

Resolve explicit environment choices before folder defaults. Apply the
strictest protection in the parent chain. Check the resolved origin in main
before API writes and once per load run. Keep redirects disabled for protected
targets and never log resolved credentials.
