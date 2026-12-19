# Restbro Load Testing QA

## Fix verification

All 20 findings in the original audit have fixes in the working tree. The macOS Electron replay passed 33 checks using synthetic data and an isolated loopback server. The production build passed with seven warnings. Lint reported zero errors and 674 warnings. The complete automated suite passed 2,009 tests across 159 files. The separate renderer type check still reports 34 errors outside Load Testing.

| Findings | Verified behavior |
| --- | --- |
| LT-01, LT-04, LT-11, LT-12 | Replacement cleared previous credentials and body even after deleting the last rows. The server received the edited saved POST, unsaved API edits, repeated tags, an empty flag, XML with its media type, and multipart text plus a temporary file. |
| LT-02, LT-14, LT-15 | All six requests stayed on east after an environment change. A templated origin resolved with west selected. Exponential number input worked, and fractional settings and FTP were rejected. |
| LT-03, LT-05 | A second handoff kept Cancel available. A double Start during OAuth produced one summary and two planned calls. Cancelling during OAuth produced zero target calls. Reloading the owner stopped an active test and retained its cancelled result. |
| LT-06, LT-20 | The recorded request kept its synthetic access token. The report, database, CSV and PDF used the redacted resolved URL. CSV and extracted PDF text identified the method, environment and extra query parameter. |
| LT-07, LT-08, LT-17 | The engine distinguished a client timeout, a disconnected socket and a real HTTP 408. Missing variables stopped the run before dispatch. The UI showed the pending request and kept Cancel available. Elapsed time included the last response. |
| LT-09, LT-10 | The saturated plan reported 32 sent and 28 unsent out of 60. The fast control delivered all 333 planned requests at 10,000 RPM over two seconds. Cancelled samples contributed no HTTP errors or latency. |
| LT-13, LT-16, LT-19 | View and Back kept the unsent draft. None suppressed the JSON payload and switching back restored it. Fifty variable edits left zero additional resize and click listeners. |
| LT-18 | Reopening a saved result allowed PDF export. A renderer reload disabled unavailable CSV samples. Automated clock tests verified sample removal and the CSV button at five minutes. The PDF exporter also passed a test with no in-memory run. |

One active run is allowed. Edits to a collection target affect the run only. Multipart fields are previewed in Load Testing and edited in API. CSV samples stay in memory for five minutes. The latest 50 summaries are retained for History and PDF export.

The replay redirects the native save dialog to temporary files. It uses a synthetic file path for multipart testing and PDFKit on macOS for text extraction. Native file pickers, third-party identity providers, day-long tests and Windows or Linux desktop builds remain outside this verification.

## Original audit before fixes

19 December 2026 · macOS · Restbro 1.17.0 · Electron 45.8.1 · local production build from the working tree based on `d0e344f`

| Severity | Count | Scope |
| --- | ---: | --- |
| Release blocker | 4 | Request isolation, environment changes, control of live traffic and target fidelity |
| High | 9 | Duplicate starts, sensitive data retention, misleading metrics and lost inputs |
| Medium | 7 | Validation, progress, export availability, listener cleanup and traceability |

## Method and independent checks

I drove the built Electron UI using a separate profile and synthetic requests. A loopback HTTP server independently recorded arrivals, response completion, disconnects, method, query, selected fixture fields and the presence of authorization. I compared these records with the live UI, summary events, persisted history and exported files. I used a second disposable Electron profile for the built engine and exporter. Only the save location was substituted so that CSV and PDF files went to a temporary directory. I checked the CSV rows and extracted the PDF text with PDFKit.

All target traffic stayed on the local machine. The tests used no real credentials or customer requests. They did not cover Windows, Linux, the native file chooser, day-long runs or real identity providers. Numbers below are observations on this machine. They are not performance guarantees.

### Repeat the automated checks

From the app root, run the following with the project's installed dependencies.

```sh
npm run build
node docs/qa/load-testing-replay.cjs --check
```

The [replay](load-testing-replay.cjs) creates a disposable profile and a private loopback server, launches the production build, exercises the tab and cleans up. Exit code 1 means one or more regression checks failed. Omit `--check` for report-only mode. The table below records the original 11 checks before the fixes. The replay now includes additional cases.

| Replay case | Finding | Observed result |
| --- | --- | --- |
| Genuine HTTP failure | Control | One HTTP 429 recorded correctly |
| Previous request data | LT-01 | Old authorization, header and body reached the next target |
| Active environment switch | LT-02 | Two calls to east and four to west in one run |
| Prefill while running | LT-03 | Five additional calls after Cancel disappeared |
| Edited saved target | LT-04 | Original GET dispatched after editing to POST |
| Repeated Start | LT-05 | Four requests and two summaries for a two-request plan |
| Local validation failure | LT-07 | Two HTTP 400 entries, zero arrivals |
| Elapsed time | LT-08 | 1,000 ms reported, 1,806 ms observed |
| Cancellation | LT-10 | Three cancelled requests counted as service errors |
| Parameter fidelity | LT-11 | Only the last tag survived |
| Unsaved draft | LT-13 | Previous URL and 300 RPM restored over a new 720 RPM draft |

The independent UI runs below used different fixtures where stated. They also covered the actual API menu, keyboard and mouse interaction, persistence after restart, file output and timing while other tabs were active.

## Release blockers

### LT-01 — The next target can receive the previous request's authorization and body

1. In Load Testing, configure an ad-hoc POST with dummy Bearer auth, a marker header and a raw body. Delete the only Params row using its × button.
2. In API, create a separate POST with one enabled query parameter, no authentication and no body. Choose **More send options → Load test…**.
3. Inspect the new target and run one request against a local receiver.

**Observed.** The URL changed to `/from-api`, but the server received the old authorization header, marker header and `first-body`. The new parameter was missing. The API handoff contained no authentication or body. I confirmed this through the menu and through a separate event-level replay.

**Cause and acceptance.** `TargetAdHocPrefill.prefillKeyValuePairs` reads `rows[0]` after all rows were deleted. It throws after the URL changes and before the remaining fields reset. Create missing rows and replace the form as a unit. A failed prefill must leave Start disabled or leave the complete old form intact. Repeat for the last Headers row.

### LT-02 — An active run can switch environments and combine the results

1. Give two local environments a variable named `region` with values `east` and `west`.
2. With east active, start an ad-hoc test of `/envswitch/{{region}}` at 180 RPM for three seconds. Change the application's environment to west after about 1.2 seconds.
3. Compare the server paths with the summary and history.

**Observed.** Three requests reached `/envswitch/east`, then six reached `/envswitch/west`. The tab showed one nine-request run with 100% success. History displayed a dash for the environment. Separately, after choosing west under From Collections and switching to Ad-hoc, the variable tooltip displayed west while the server received `/preview/east`.

**Cause and acceptance.** `LoadTestForm.buildConfig` omits the environment for ad-hoc requests. `RequestManager.sendRequest` reads the active environment for each dispatch. Capture the selected environment and resolved target context once, keep them stable during the run, and use the same context for preview, execution and history.

### LT-03 — A second handoff hides Cancel while the first run keeps sending

1. Start A at 180 RPM for five seconds. While it runs, open request B from the API tab with **Load test…**.
2. Start B at 60 RPM for one second. Inspect the server log and match both summary IDs to History.

**Observed.** B's form replaced A's progress and Cancel button. A sent all 15 requests, including requests after B completed. Both summaries arrived over IPC. Only B's run ID appeared in History.

**Cause and acceptance.** `LoadTestPage.setupPrefillListener` renders a new form mid-run. A single `currentRunId` and `currentConfig` then track B. Keep A visible and cancellable until it stops, or provide independent controls and history for every run. Opening the next target must never silently strand a job.

### LT-04 — Editable saved-request fields disagree with the request sent

1. Select a saved GET from Collections. Change the visible method to POST, replace the URL with `/edited`, and add a marker header.
2. Run one request. Also try changing the saved request's URL in API, then use **Load test…** without reopening the Load Testing page.

**Observed.** The first run sent the stored GET to `/saved/west` without the marker. In the second case the menu passed the new URL, the picker displayed the earlier URL, and the server received the new URL.

**Cause and acceptance.** The visible editor uses a cached collection preview. `buildConfig` sends only the saved request ID and the engine resolves it again. Either make the preview read-only and refresh it before confirmation, or run the exact edited snapshot. Show the actual method and destination on the progress screen.

## High severity

### LT-05 — Multiple starts during OAuth silently multiply traffic

Configure a local client-credentials endpoint with a 1.2-second delay. Start a two-second, 120 RPM run. Press Start again about 290 ms later. The button was still enabled and no Cancel button was available. The server received **eight** target requests for a plan of four. Two summaries reported four each, and only one ID survived in History.

`LoadTestPage.startLoadTest` awaits the IPC reply before entering the running state. `LoadTestEngine.startLoadTest` waits for OAuth before registering the run. Reserve a run immediately, disable duplicate starts and support cancellation during preparation. Verify the same protection with repeated keyboard activation.

### LT-06 — Literal access-token values in URLs persist and appear in reports

Run an ad-hoc URL containing a synthetic `access_token` query marker. Inspect History, restart, then inspect a CSV and PDF produced with the same marker. The literal value appeared in the history row and persisted database, survived restart, and appeared in both file formats.

`LoadTestPage.saveToHistory` and `LoadTestExporter` reuse the input URL. Redact sensitive query values and URL credentials before display, persistence and export. Keep the transport input separate. Verify with synthetic markers in every output. No actual credential disclosure was tested.

### LT-07 — Local failures appear as HTTP responses from the target

| Fixture | Independent observation | Restbro result |
| --- | --- | --- |
| Unresolved path variable, 120 RPM, one second | Zero arrivals | Two completed, two HTTP 400s, 2.0 RPS |
| Local timeout of 1,000 ms with delayed response | Server saw the connection close without sending a response | HTTP 408, blank CSV error, 367 bytes |
| Real server HTTP 408 | Server sent HTTP 408 | Same status and blank CSV error |
| Socket closed by fixture | No HTTP response | Response status code 0 |
| Unsupported FTP scheme on loopback | No HTTP request | HTTP 500 |

The unresolved-variable CSV even reported 604 bytes from a locally generated diagnostic. `RequestManager` returns synthetic error responses and `LoadTestEngine.dispatchRequest` counts them as HTTP samples. Separate local validation, client timeout, cancellation, network failures and actual HTTP statuses. Only real traffic belongs in server response counts and transferred bytes.

### LT-08 — Duration, finish time and throughput exclude outstanding responses

At 60 RPM for one second with a 1,800 ms response delay, the server first saw the request **two milliseconds after the reported finish time**. The summary arrived 2,804 ms after the start. It reported 1,000 ms of wall time, 1,803 ms latency and 1.0 RPS. The measured end-to-end completion rate was approximately 0.36 RPS.

`LoadTestEngine.generateSummary` caps the elapsed time at the scheduling duration. Keep the configured send window and actual completion time separately. The reported finish time must include the last response. Label send rate and completed throughput independently.

### LT-09 — A run can miss almost half the requested load and still look successful

Use 3,600 RPM for one second with all responses delayed 1,250 ms. Restbro planned 60 requests. Exactly 32 reached the server and succeeded. The summary showed 60 planned, 32 completed, **100% success and zero errors**, without explaining the 28 unsent requests.

The 32-request concurrency cap is a valid safety limit. At the deadline, `scheduleRequests` discards the remaining work without recording the shortfall. Show actual sent, missed and completed counts and flag an under-delivered test. Keep response success separate from achieving the requested load.

### LT-10 — User cancellation is recorded as a completed run with service failures

At 300 RPM for four seconds, delay every response by 2,450 ms and cancel after about 810 ms. All four active connections closed and no additional requests arrived. The UI displayed **Load Test Complete**, four errors and latency statistics including the aborts. History showed the planned four seconds. Cancelling before the first dispatch also produced a normal completion screen.

`cancelLoadTest` stops the transports, but `finishIfIdle` loses the termination reason and `dispatchRequest` records aborted samples as failures. Preserve a Cancelled result with actual elapsed time and separate cancelled and unsent counts. Exclude user aborts from service error rates and latency percentiles.

### LT-11 — Repeated parameters and empty values disappear

Enter checked rows `tag=red`, `tag=blue` and `flag=`. Add an empty checked `X-Mark` header and a nonempty control header. The server received only `?tag=blue` and the nonempty header. Back also restored only the last tag.

`TargetAdHocDataExtractor.getKeyValuePairs` filters empty values and reduces rows to an object. `LoadTestForm.requestToTarget` has the same limitation. Keep enabled pairs in order, including empty values. Compare the recorded request with the API tab's normal Send behavior.

### LT-12 — API handoff drops multipart content and raw-body media types

Using the API handoff event, supply a multipart POST with one text field. The target editor retained the previously selected Raw mode and sent an empty body. A raw XML request with explicit `application/xml` reached the server with its text intact and no Content-Type. URL-encoded and JSON controls arrived intact.

`TargetAdHocTemplates` has no multipart option. The prefill and extraction path drops structured fields, format and content type. Preserve the original payload and metadata, or block unsupported transfers with an explanation. Exercise real file selection separately. This test used only an in-memory text field.

### LT-13 — Viewing History destroys the unsaved form

After one run, prepare a new POST with a different URL, 700 RPM, a 60-second duration and a raw draft body. Open a historical result and press Back. Restbro restored the previous GET at 60 RPM for one second with an empty body. The draft was gone.

`goBackToForm` restores `currentConfig`, the last launched configuration. Snapshot the editable draft before leaving the form and restore it on Back, including disabled rows, body mode, environment and editor content.

## Medium severity

| ID | Reproduction and observed behavior | Acceptance criterion |
| --- | --- | --- |
| LT-14 | Set a valid environment variable `origin` to the loopback base URL. An ad-hoc `{{origin}}/preview/{{region}}` fails with “Invalid URL format”. A literal origin with a templated path works. | Resolve the chosen context before URL validation. Permit supported HTTP(S) targets and reject unsupported schemes before starting. |
| LT-15 | Enter 119.9 RPM for 1.9 seconds. The app runs 119 RPM for one second. Enter `6e1` RPM and it validates as 6 instead of 60. | Read complete numeric values in `LoadTestForm.buildConfig`. Validate whole numbers and reject invalid input explicitly. |
| LT-16 | With a JSON body containing `{"draft":42}`, select None and then JSON. The editor restores an empty object. | Preserve the draft while changing body modes. None should suppress sending without erasing the text. |
| LT-17 | Repeat LT-08. At 1.7 seconds the server had an active request while the UI was stuck at 80%, zero sent, zero in flight and ETA 0s. | Keep progress events running while outstanding requests finish. Show a waiting state and permit cancellation. |
| LT-18 | Call both export actions 302 seconds after the original result. Both return “Run not found or expired”. History has no export controls, including for PDF. | Explain sample expiry before it happens, update button availability and allow summary export from retained history. |
| LT-19 | Alternate the URL between plain text and a variable 50 times. Window resize listeners grew from 13 to 63 and document click listeners from 15 to 65. After View, Back and forced garbage collection the counts were 64 and 66. | Dispose global listeners when removing a variable overlay, replacing a form or leaving the page. Verify stable counts across repeated edits. This establishes listener retention, not a measured cross-tab freeze. |
| LT-20 | Export a saved GET. CSV recorded method `N/A` and URL `Collection Request`. PDF contained only the request ID. An ad-hoc export retained `{{region}}` and omitted a separate `color=blue` parameter. | Store a redacted snapshot of the actual method, resolved destination and environment with each run. Verify both exports identify what was tested. |

## Checks that passed

- At 360 RPM for one second, the server returned one each of 200, 201, 400, 429, 500 and 503. The summary counted two successes, four errors and all six codes correctly.
- At 10,000 RPM for two seconds against the fast local endpoint, 333 requests were planned, received and completed. Switching to Notepad and back produced no observed renderer task of 50 ms or longer in that short run.
- The form rejected zero-request plans, 10,001 RPM, 86,401 seconds and timeouts of 999 ms and 300,001 ms.
- JSON containing `9007199254740993` and a form URL-encoded body both reached the server intact.
- All 26 history entries survived a restart, and the most recent summary reopened. Cancellation stopped new traffic and closed the measured in-flight requests.
- Five CSV and five PDF files were generated successfully. The findings concern their content and availability.
- The build completed with seven warnings. Lint reported zero errors. All 1,991 existing tests passed across 157 files. The separate Electron replay is intentionally outside those tests.

## Retest sequence for future releases

1. Verify target isolation with alternating authenticated and anonymous requests. Change environments mid-run and confirm a single destination. Confirm preview, dispatch and history agree.
2. Repeat delayed OAuth, rapid Start, active handoff and cancellation. Reconcile every run ID and independently count received and aborted requests.
3. Reconcile planned, sent, outstanding, cancelled and completed counts. Use actual elapsed time and compare real HTTP failures against local rejections.
4. Inspect redacted exports, restart, repeat draft and listener tests, then verify long-running behavior and native dialogs on supported desktop platforms.
