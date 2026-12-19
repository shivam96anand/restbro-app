# Restbro cURL desktop QA

19 December 2026 · Restbro 1.17.0 · macOS · Electron 45.8.1 · system cURL 8.7.1 · production build of the working tree based on `d0e344f`

## Fix verification

All 25 findings below are addressed in the working tree. The macOS production build passed **all 63 desktop checks on three consecutive runs** using [curl-replay.cjs](./curl-replay.cjs). The six additional checks cover live authentication after redaction, recovering a draft, verifying test data before clearing, reaching the last header in both layouts across six themes, and displaying and copying both large responses.

| Findings | Verified outcome |
| --- | --- |
| C01, C08 | Copy redacted removed both credentials. Query-only auth triggered the warning. The receiver still saw the original key and header. Custom key names, flag aliases, nested JSON, sensitive headers, query parameters and History tooltips have masking coverage. |
| C02, C10, C18 | Reload stopped the scheduled retry after one arrival. A new API handoff kept Cancel available and saved the previous result under its own command. Edited text never displayed the old body. |
| C03, C04 | Both API Send and cURL delivered the multipart text, boundary and empty header. The generated HEAD completed with HTTP 200 and zero body bytes. |
| C05, C12, C17 | A 503 followed by 200 yielded only the final 13 bytes. Partial HTTP 200 transfers were marked failed. A rejected command produced no network call or fabricated GET. |
| C06, C07, C13, C14 | Copy preserved the original large ID, repeated JSON keys, XML entities, CDATA and Latin-1 text. Binary output had an explicit notice. Copy on Headers returned the masked header values. |
| C09 | The hidden tab deferred the editor. Opening each response and reopening History rendered a virtualized JSON document. Copy returned the full original text. The performance table below compares the same local fixture before and after. |
| C11, C19–C21, C25 | Selecting History retained the draft and it could be reopened. Pin matched the edited command and inferred POST. Pins survived 50 newer drafts, the total stayed bounded and rerunning moved the command to the front of its group. |
| C15, C16 | Parsed Breakdown matched the receiver for combined GET query options, a literal path, duplicate header values, explicit empty headers and removal of a default header. |
| C22–C24 | Clearing removed previously displayed request and response markers. Scrolling reached the last of 28 headers at both window sizes. An oversized command produced a size-limit message with zero arrivals. |

## Post-fix timing

The replay measures the largest gap in a 12 ms timer and checks for Chromium UI tasks of at least 50 ms. The 4,609,747-byte fixture is the same for all three scenarios.

| Scenario | Before | After |
| --- | ---: | ---: |
| Receive JSON with Notepad active | 225–258 ms | 13–14 ms |
| Open the large response after returning to cURL | Unmeasured | 17–22 ms |
| Reopen from History | 135–138 ms | 14–18 ms |

These measurements are specific to the test machine. They cover the measured cURL stalls and do not guarantee that unrelated app operations will always be lag-free.

## Product behavior and limits

- **Copy** in Body returns the original decoded text. The formatted viewer never replaces that source. Binary and undecodable responses show a notice and disable body copying. Headers copies the displayed redacted values.
- History holds up to 50 entries in memory. It evicts the oldest unpinned row first. If all rows are pinned, it asks the user to unpin one before saving another. **New** and **Open in cURL** keep a running request cancellable.
- The cURL tab accepts inline multipart text. A request containing an enabled file field directs the user to API Send. Native retry output uses a private temporary file that is removed after completion, failure or cancellation.
- The build passed with seven warnings. Lint reported zero errors and 661 warnings. Vitest passed 2,034 tests in 161 files. The optional standalone renderer type check still reports 34 errors outside the changed files. The desktop replay used synthetic loopback HTTP on macOS and captured clipboard writes in memory. Windows and Linux remain unverified.

## Original audit before fixes

| Priority | Findings | Main impact |
| --- | ---: | --- |
| Release blocker | 2 | Credentials in a shared command, loss of control over network traffic |
| High | 10 | Wrong request or response data, exposed values, stalls, lost work and misleading results |
| Medium | 12 | Decoding, previews, history, cleanup, accessibility and diagnostics |
| Low | 1 | History ordering |

Three consecutive full runs produced **18 passes and 39 failures across 57 checks**. The 39 failures group into 25 findings. IDs below match the failing checks in [curl-replay.cjs](./curl-replay.cjs). Priorities reflect the potential user impact. Some checks express proposed product behavior, such as how to retain pins and what Copy should do in Headers.

### Release blockers

#### C01 · Copy redacted leaves a query API key in the shared command

1. In API, configure API Key authentication in the query with name `api_key` and a disposable value. Add a separate Authorization header.
2. Open the request’s cURL preview and click **Copy redacted**.
3. Repeat with only the query credential.

**Observed.** The first copy replaced the Authorization value with `<REDACTED>` and kept the literal query key value. In the second case, the generated URL contained the key and both the warning and redacted copy action were hidden. The replay captured the clipboard argument in memory.

**Cause and acceptance.** `redact-snippet.ts` detects and rewrites header syntax. The preview in `request-data-manager.ts` uses that result to show the warning. Use the configured authentication location and key name when producing the shareable command. A query-only credential must trigger the warning. Both credentials must be absent from redacted output, with the original request unchanged.

#### C02 · Native retries continue after the renderer reloads

1. Start a local GET with `--retry 1 --retry-delay 3`. Return 503 on the first attempt.
2. After the first response finishes, reload the renderer through Electron and reopen cURL.
3. Check arrivals at the server and the controls in the new renderer.

**Observed.** A second request reached the server 2.45–2.48 seconds after the new screen was ready. Input was empty, History had zero rows and Cancel was unavailable. This requires retry options. Ordinary navigation between tabs is a different path. The replay simulated the reload used after backup restoration, without restoring a backup.

**Cause and acceptance.** The cURL IPC handler in `ipc-manager.ts` discards the sender. `curl-executor.ts` tracks transfers by ID, and `main/index.ts` handles app shutdown. Tie each request to the initiating renderer document. When it reloads, crashes or is destroyed, stop the child and any retries or restore a visible, cancellable transfer. Switching tabs should preserve control.

### High priority

#### C03 · Open in cURL drops multipart data and empty headers

Send a POST from API with the enabled form-data text field `city=Delhi`, an enabled empty `X-Empty` and a populated `X-Control`. Open it in cURL and execute the generated command. Compare the same local receiver.

| Receiver observation | API Send | Open in cURL |
| --- | --- | --- |
| Method | POST | POST |
| Body length | 140 bytes | 0 bytes |
| Multipart boundary and city field | Both present | Both missing |
| Empty header | Present | Absent |
| Control header | `fixture` | `fixture` |

`curl-builder.ts` reads the generic body representation and filters blank header values. The structured fields used by API Send are lost. Generate literal multipart fields with a valid boundary and preserve explicit empty headers. Direct `-H 'X-Empty;'` worked. For unsupported fields, explain the limitation before execution. Only the text-field case was exercised.

#### C04 · Generated HEAD reports a false transfer error

Use Open in cURL for an API HEAD against a server returning HTTP 200, `Content-Length: 12`, no body and a closed connection. The generated `-X HEAD` sent HEAD but produced cURL error 18 alongside 200 OK. The same receiver with `-I` completed successfully. `buildCurlCommand` in `curl-builder.ts` needs native HEAD semantics. A valid HEAD must complete with zero response body bytes and no error.

#### C05 · A retry displays two attempts as one successful response

Run `/retry` with `--retry 1 --retry-delay 1`. The fixture returns 503 with `failure-one` and then 200 with `final-success`. Restbro displayed 200 OK, 24 B and copied `failure-onefinal-success`. Direct system cURL streamed the same combined stdout. `curl-executor.ts` combines that stream and assigns the final HTTP metadata. Keep attempts separate or identify combined output explicitly. Copying the final response should yield only `final-success`.

#### C06 · JSON formatting changes IDs and discards duplicate fields

Send `{"number":9007199254740993,"name":"fixture"}` using `--json` to `/number`. The server recorded the correct literal and replied with the same JSON. Parsed Breakdown and response Copy both changed the ID to `9007199254740992`. For `/duplicate`, `{"key":1,"key":2}` became a single field with value 2.

`CurlToolManager.ts` parses JSON into JavaScript values and serializes them again in `tryFormatJson` and `renderResponseBody`. Copy reads the formatted editor. Preserve the original text and use token-based formatting. Large integer digits and repeated members must remain inspectable and copyable.

#### C07 · XML Copy produces invalid XML and loses CDATA

Open `/xml` and use Copy. The input contains `a="a&amp;b"`, `1 &amp; 2` and `<![CDATA[keep <tag>]]>`. The copy contained bare ampersands in both attribute and text, plus an empty `<y/>`. The browser XML parser rejected it. `prettyPrintXml` reconstructs markup from decoded node values and drops CDATA. Preserve the original response, escape serialized values correctly and verify a parsed round trip.

#### C08 · Sensitive values are visible in summaries and history

| Synthetic input | Observation |
| --- | --- |
| `-F 'client_secret=FORM_SAMPLE'` | Literal value in Parsed Breakdown. Equivalent `--form` was masked. |
| Query keys `key` and `signature` | Literal markers in the parsed URL and History tooltip. `access_token` was masked. |
| `X-Company-Auth` and JSON field `client_secret` | Literal markers in the parsed header and body. Standard Authorization and cookies were masked. |

`curl-display.ts` matches the spelling of flags and checks query names against header rules. `showParsed` renders the body. Normalize option aliases and apply consistent masking to sensitive fields and configured auth names in summaries, tooltips and flags. Preserve the editable source and actual request. These checks concern display surfaces only.

#### C09 · A hidden cURL response stalls the active tab

Warm up the viewer, execute a delayed local JSON response and switch to Notepad before it arrives. Compare a 12 ms renderer timer and Chromium long-task measurements with a control that uses the same native execution and IPC bridge without invoking the response viewer. Reopen the larger response from History after viewing a small result.

| Scenario | Largest timer gap per run | Longest UI task per run |
| --- | --- | --- |
| Idle | 13 / 14 / 13 ms | None recorded |
| Same 4,609,747 bytes through native cURL and IPC alone | 13 / 13 / 13 ms | None recorded |
| Hidden cURL, 1,536,581 bytes | 134 / 133 / 131 ms | 120 / 122 / 116 ms |
| Hidden cURL, 4,609,747 bytes | 225 / 258 / 230 ms | 209 / 241 / 218 ms |
| Reopen larger History entry | 135 / 135 / 138 ms | 117 / 117 / 118 ms |

Monaco mounted while Notepad was active. `CurlToolManager.renderResponseBody` synchronously parses, formats and creates an editor. Selecting History repeats this work. The control isolates the stalls to the display path. These timings measure UI scheduling gaps on this machine. They do not establish a permanent memory leak or explain every instance of lag after closing a tab.

Defer hidden editors until the tab is visible, move large document work off the UI thread and avoid full reformatting when reopening a result. The replay targets a maximum timer gap below 100 ms and no UI task of 50 ms or longer in the two large-response checks.

#### C10 · Open in cURL silently aborts an active request

Start `/handoff` with a one-second response delay. Once the server sees it, switch to API and click **Open in cURL** on another request. The server recorded a disconnect before finishing the response. History showed only a Draft. The original operation may already have reached application code on the server. The `open-in-curl-tool` handler calls `startNewRequest`, which cancels the active transfer. Preserve it or ask before replacing it, and distinguish a cancelled request from an unsent draft.

#### C11 · History navigation loses unsent edits

Run `/alpha`, edit the input to `/beta` and select the original History row. The editor reverted to `/alpha`, with only one row and no recovery prompt. **New** preserved the same draft in the control. The History click handler in `renderHistory` assigns `entry.command` directly. Preserve the unsent text or ask before discarding it.

#### C12 · History reports incomplete transfers as successful

Have `/cut` advertise 100 bytes, send `partial` and close prematurely. The live result showed HTTP 200 plus cURL error 18. The History row showed a green 200 without a failure indicator. `renderHistory` derives the badge from HTTP status alone. Display transfer failure alongside any HTTP status, including when a partial body exists.

### Medium priority

| ID | Reproduction and observation | Acceptance and code area |
| --- | --- | --- |
| C13 | Copy `/latin`, declared ISO-8859-1. `café` became `caf�`. Binary `41 FF FE 42` from `/binary` became `A��B`. | `curl-executor.ts` decodes every body as UTF-8. Honor supported charsets and identify binary data before lossy text conversion. |
| C14 | Open `/control`, select Headers and click **Copy**. The clipboard received `Reply for /control`, the body. | Make `copyResponse` follow the selected panel and retain header masking, or label the action **Copy body** unambiguously. |
| C15 | On `/labels?tag=1` combine `-G --data-urlencode 'q=a b' --url-query 'region=west'`. Parsed Breakdown added `region`, while the receiver and direct cURL saw only `tag` and `q`. With `--path-as-is`, `/docs/../about` reached the server but both summaries showed `/about`. | In `curl/parse.ts` and `curl-display.ts` preserve the actual path and effective query when available. Distinguish inferred previews from observed values where cURL versions vary. |
| C16 | Send `X-Tag` twice with red and blue. Both arrived, only blue appeared. `-H 'Accept:'` removed the header and `-H 'X-Empty;'` sent an empty one. Both appeared blank. | Preserve repeated values and distinguish removal from empty values in `parseCurlCommand`. Its current header map overwrites duplicates. |
| C17 | Submit an unmatched quote. The app correctly blocked it with zero arrivals, then showed a GET breakdown and a GET “Saved command” row. | Remove the default GET placeholder in `curl-executor.ts` for failed parsing. Mark the command as blocked or leave it as a draft. |
| C18 | Run `/alpha`, then `/slow`. The old breakdown remains while waiting. Edit to `/beta` before completion and the slow response appears under the new input with no edit indicator. | In `execute` clear stale request details and associate each response with its submitted command. Mark pending edits or lock the input during execution. |
| C19 | Run `/alpha`, edit to `/beta` and click Pin. Repeat after clearing the input before typing. Both times `/alpha` was pinned. | Reset stale selection on Clear and compare the current text before `pinCurrentCommand` toggles an existing row. |
| C20 | Pin a command with `-H 'X-Test: demo' --json '{}'` before the URL `/pin`. History says GET “Saved command”. Execution sends POST to `/pin`. | Use the execution parser for previews. `parseCommandForHistory` currently guesses from a regular expression. |
| C21 | Pin one entry and create 50 new drafts. The pin disappears. Separately, Pin followed by New for 52 distinct commands produces 52 rows despite the usual 50-row limit. | Use one retention policy for `addToHistory` and `pinCurrentCommand`. Evict unpinned rows first and explicitly handle a full set of pins. |
| C22 | Send a marked header and POST body to `/length`. Clear input and History. Zero rows remain but all three markers, including the response, remain in hidden DOM nodes. | Clear cached text and DOM content when discarded. `hideParsed` and `hideResponse` hide sections. The observation is limited to the live document. |
| C23 | Send 28 headers and expand Parsed Breakdown. The last row extended 293 px beyond the panel at 1250 × 850 and 543 px at 800 × 600. No vertical scroll path was available. | In `_curl-tool.scss` constrain the parsed panel and allow vertical scrolling to the last header at both sizes. |
| C24 | Paste a 1,126,400-byte `--data-raw` value. Zero requests arrived. The UI advised checking the executable and temporary-file permissions. A direct native spawn with the same argument size returned `E2BIG`. | Map argument-size errors to an actionable size message in `curl-executor.ts`. Avoid echoing the command. The native limit varies by platform. |

### Low priority

**C25 · Rerunning a command leaves it below older runs.** Execute `/alpha` then `/beta`, select `/alpha` and execute again. `/beta` stays first. `upsertHistoryEntry` refreshes the timestamp, but `renderHistory` sorts only by pin status. Show the latest execution first within each pin group.

## Replay and verification

From the app root, in a desktop session with dependencies installed, run the following commands.

```sh
npm run build
node docs/qa/curl-replay.cjs --check
```

The replay launches the built app in a disposable Electron profile, seeds synthetic requests, binds an ephemeral HTTP listener on `127.0.0.1` and captures clipboard writes in memory. It compares UI results with receiver-side methods, paths, headers, body data, disconnects and native cURL controls. The profile is removed at the end. Use a separate desktop session from other Restbro instances.

With `--check`, exit 1 means a failed expectation. Omit the flag for report-only output. Harness errors return 2. These checks are separate from the Vitest suite. If the UI is redesigned, update the relevant selectors and assertions to verify the same underlying behavior.

**Controls that passed** included inline POST with an empty header, standard credential and cookie masking, redirect handling, native HEAD, preserving HTTP 429 error bodies, timeout handling, HTML source copy, draft preservation through New, Cancel, keyboard execution and Escape cancellation.

**Repository checks** passed with seven build warnings, zero lint errors and 674 lint warnings. Vitest passed all 2,009 tests in 159 files.

**Scope.** The replay exercised the macOS production build and local HTTP with synthetic data. Windows, Linux, signed installers, remote TLS and proxy behavior, the native clipboard service and long-duration memory behavior were outside this run. The audit preceded the fixes documented above.
