# Restbro Notepad desktop QA

19 December 2026 · macOS · Restbro 1.17.0 · Electron 45.8.1 · production build

## Results after repair

All 29 findings below were fixed. The production desktop replay passed 59 of 59 checks, including the original 50 checks and nine additional regression checks.

| Area | Verified behavior |
| --- | --- |
| Closing and recovery | Immediate close captures the latest keystroke. Bulk actions wait for all decisions. Cancel keeps the group open. Window close and app quit keep unsaved notes as drafts for the next session without asking. With **Ask before quitting with unsaved notes** enabled, both prompt and respect Cancel. |
| Saving | A save acknowledges only the text written to disk. Repeated clicks share one operation. A canceled picker leaves the editor unchanged. External modifications and destinations in another tab are blocked. Save As to another name keeps local edits. |
| File fidelity | The editor retains the source of opened files until the user chooses formatting or enables it on save. JSON formatting changes whitespace while keeping numeric spelling and repeated keys. XML formatting protects mixed text and rejects malformed input. BOMs, UTF-16 byte order and CRLF survive the tested file round trips. |
| Editor and preview | Undo follows the note across tab switches. Rename uses an in-app dialog. Drops use Electron’s trusted file information. Each pane owns its preview, and old previews and editor models are released when closed. |
| Layout | The tab menu and toolbar fit the minimum window size in all six themes and both layout modes. Two visible OpenAPI previews render side by side. |

The 1,517,781-byte JSON handoff used 28,000 synthetic records. A 12 ms interval sampled the renderer for 1.15 seconds. The longest observed interval fell from 158–160 ms before repair to 75–83 ms during verification, with 76 ms on the final run. The replay requires the new document to open and the maximum interval to stay below 100 ms. This measures responsiveness on the test machine. It does not establish a universal latency guarantee.

The production build passed with seven warnings. The full suite passed 2,058 tests in 162 files. Lint finished with zero errors and 653 warnings. The separate renderer TypeScript check reported 33 errors in unrelated areas, including collections, the request manager and existing test fixtures. None was in the Notepad changes.

### Scope and limitations

The run used macOS and the installed Electron runtime with isolated session data. Real picker UI and Windows and Linux behavior remain unverified. The replay redirects picker responses and checks real filesystem output. On macOS it also cancels application quit and closes the temporary window immediately after typing, then checks the saved session on disk.

## Original audit before fixes

The baseline had 40 failed checks grouped into 29 findings and 10 passing controls. The desktop replay drives the real Monaco editor, shortcuts, context menus, split panes, app events, file IPC and session restore. It intercepts file pickers and supplies synthetic targets in a disposable profile. A delayed Save As reply creates a deterministic window for typing while a save is pending. File assertions inspect the resulting bytes. Quit checks exercise the app's decision handshake without quitting the user's session.

### Data loss and recovery

| ID | Reproduction | Observed before repair |
| --- | --- | --- |
| N03 | Type and close within the 300 ms editor debounce | The note disappeared without an unsaved-changes prompt. |
| N08 | Send a nonempty response to Notepad | The new note reported Saved without ever having a file. |
| N09 | Send or open JSON containing 9007199254740993 and two tag members, then Save As | The formatter rounded the ID to 9007199254740992 and lost the first tag. |
| N10 | Format mixed-content XML or XML with mismatched case in closing tags | Text spacing changed, and the malformed document was rewritten. |
| N11 | Open and Save As UTF-8 BOM, UTF-16 LE or UTF-16 BE | The output became UTF-8 without the original markers. |
| N12 | Open invalid UTF-8 or an odd-length UTF-16 file | The reader silently replaced or lost bytes. |
| N13 | Edit an open file externally before saving local changes | Save overwrote the external edit. |
| N14 | Save As to a path already open in a second tab | The second file was overwritten and two tabs pointed to it. |
| N15 | Edit while the save picker is pending, then save again | The newer buffer was marked clean even though the first snapshot was on disk. The next Save did nothing. |
| N16 | Click Save twice with the first picker still open | Two dialogs were requested. |
| N17 | Enable trimming and final newline, then cancel Save As | The live editor changed even though nothing was saved. |
| N18 | Trim and insert a final newline on a CRLF file | The output switched to LF. |
| N24 | Trigger the quit decision with dirty notes and askBeforeQuit enabled | The renderer always allowed quit. |
| N25 | Close Others, Close to the Left or Close to the Right with dirty tabs | All three bypassed unsaved-edit protection. |
| N26 | Cancel a save prompt during Close All | Later tabs were still closed. |
| N28 | Open compact JSON and Save As without editing | Automatic formatting changed the file even with format-on-save off. |

### Editor, preview and performance

| ID | Reproduction | Observed before repair |
| --- | --- | --- |
| N01 | Request quit before opening the lazy Notepad tab | No renderer replied. A shortened 550 ms test timeout expired. The app default was ten seconds. |
| N02 | Create two notes | Both were named Untitled and reported Saved. |
| N04 | Trigger an unsaved prompt and press the New shortcut | The dialog omitted the affected note and a new tab opened behind it. |
| N05 | Type a short word, switch tabs, return and undo | Switching reset the Monaco undo stack. |
| N06 | Double-click a title or choose Rename | The browser prompt used by the implementation is unsupported in Electron. |
| N07 | Open a tab context menu at the window edge, then press Escape | Actions extended beyond the viewport and Escape left the menu open. |
| N19 | Save a plain text file with a Python extension | The picker still showed plain text. |
| N20 | Leave a Markdown preview open, switch to API and press Escape | The hidden Notepad preview closed. |
| N21 | Change Markdown to JSON while previewing | The preview remained open with its toggle disabled. |
| N22 | Edit a Markdown file and immediately open a second one | A delayed callback put the old text in the new preview. |
| N23 | Drop a local file on the editor | The overlay accepted the drop but the file did not open. |
| N27 | Switch away from previewed content | Hidden containers retained old text and frames. |
| N29 | Open a 1,517,781-byte synthetic JSON response | Two baseline runs produced 158–160 ms renderer timer gaps. |

### Reproduction

After building the desktop app, run `node docs/qa/notepad-replay.cjs --check` from the app root. The script requires a GUI session and local loopback for Swagger previews. The optional `--check` flag makes a failed expectation exit 1. Harness failures exit 2.
