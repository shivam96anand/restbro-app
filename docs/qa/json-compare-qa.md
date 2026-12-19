# Restbro JSON Compare — QA findings

19 December 2026 · Restbro 1.17.0 · macOS · Electron 45.8.1 · local working tree based on `d0e344f`

## Retest after fixes

**JC-01 through JC-16 passed their regression checks on macOS.** The detailed findings below describe the original build. Verification used the local production build, synthetic data in a disposable Electron profile, automated tests and the [array replay](json-compare-replay.ts).

| Findings | Retest outcome |
| --- | --- |
| JC-01, JC-05, JC-06, JC-14 | Adjacent 64-bit IDs survived editor input, response import, formatting and patch copy. Normalized string comparisons kept original values in exports. Changes to `_t` were visible. Duplicate names blocked comparison and remained intact after Minify. |
| JC-02, JC-03 | All 1,600 ordered patches produced the right array, recovering all 609 failures. All 1,600 unordered patches reproduced the expected members and duplicate counts. Both modes had zero equality errors. ID 2 highlighted B and C with pointers `/1/n → /0/n`. The patch replaced `/1/n`. |
| JC-04 | Export was unavailable immediately after Swap and remained disabled after Clear or invalid input during a large comparison. Automated tests delivered late worker replies after cancellation. |
| JC-07 | In the final 9,200-field run, the tab switched to Notepad at 300 ms. Results arrived at 407 ms including debounce. The renderer recorded zero tasks at or above 50 ms from load through the following 1.8 seconds. This is one local observation. |
| JC-08 | After a full Electron restart, the 341,792- and 341,721-character drafts exactly matched the originals. The sole change remained at `/2699/description`. Tests also covered previously truncated saves. Affected users need the original input to recover missing bytes. |
| JC-09, JC-10 | Wildcards ignored the anonymous record timestamp and the added audit parent. Cmd+Shift+F in Notepad left the comparison minified. |
| JC-11, JC-12 | Dropped filenames replaced both previous response labels. Markdown with pipes, backticks and line breaks rendered into four columns with the installed Markdown parser. |
| JC-13, JC-15 | Details followed keyboard selection, closed when filtered out and left 72 px of list height at 800 × 600 and 127 px at 1,350 × 900. Repeated Option+Down and Option+Up in Monaco navigated without moving lines of JSON. |
| JC-16 | Root changes highlighted both editors and displayed `(root)`. A property with an empty name displayed `/`. |

The replay also passed 5,000 serialized patches from 2,500 deterministic nested pairs checked in both modes. Fixtures included nested arrays, type changes, escaped pointers, duplicate values and unusual property names.

The retest also verified Undo clear by button and shortcut, and key-order independence for objects in arrays. All 1,991 automated tests passed across 157 files. Lint reported zero errors and the production build completed with seven warnings. A separate renderer type check still reported 61 errors outside JSON Compare. Windows, Linux and native save dialogs remain untested.

## Original findings before fixes

**Original recommendation — hold enterprise sign-off.** The original build could report different documents as identical, export a patch for the wrong data and block unrelated tabs.

## How the tests ran

I used an isolated Electron profile with synthetic data. The UI checks exercised Monaco input, simulated JSON file drops, the response comparison event, options, export actions, keyboard navigation and restarts. I captured Copy output inside the test renderer before it reached the system clipboard. The tests did not use customer data, modify original files, exercise native save dialogs or cover Windows and Linux.

The companion [array replay diagnostic](json-compare-replay.ts) runs Restbro's actual diff worker and JSON Patch exporter in Node with an in-process message transport. It independently applies the generated operations in sequence. Run it from the repository root with installed dependencies.

```sh
node_modules/.bin/vite-node docs/qa/json-compare-replay.ts --check
```

The command exits with code 1 if it reproduces errors. The fixed build exits with code 0. Omit `--check` for a report-only run. For each mode it compares all 40 arrays of length zero through three over the values 0, 1 and 2 against each other, including duplicates and identical pairs. These are deliberately small edge cases. The counts do not estimate how frequently real users encounter errors.

| Result | Cases |
| --- | ---: |
| Ordered pairs tested per mode | 1,600 |
| Strict patches producing the exact right array | 991 |
| Strict patches producing a different array | 510 |
| Strict patches referencing an invalid index | 99 |
| Incorrect identical/different decisions on this sample, order checked | 0 |
| Incorrect identical/different decisions on this sample, order ignored | 0 |

The 609 failures concern patch replay with **Ignore array order off**. The equality checks passed on this sample. The original worker unit tests mocked the differ and row builder, and the export tests checked individual operations. They missed the interaction between an operation and the indices of later operations.

## High priority

### JC-01 — Formatting changes large integer IDs

Enter `{"id":9007199254740992}` and `{"id":9007199254740993}` directly in the two editors. Copy confirms the inputs differ. The result says both are identical. Format changes the second ID to the first. Loading the same pair via the response comparison event changes it before the comparison even starts.

Preserve number tokens during formatting and compare their exact numeric values. Verify both editor text and results after Format, Minify and response import. Check `JsonCompareTab.tsx`, `worker/diffWorker.ts` and the inline path in `hooks/useJsonDiff.ts`, which use JavaScript number parsing.

### JC-02 — Ordered array patches can damage the target document

Turn off **Ignore array order**. Compare `[1,2]` with `[2,1]` and choose **Export → Copy as JSON Patch**. The app inserts 2 at index 0, then removes index 1. Applying these steps produces `[2,2]`. Comparing `[1,2]` with `[]` removes index 0 and then tries to remove the now nonexistent index 1.

Generate the patch from the underlying edit sequence. The displayed rows use both original and final indices. They cannot safely be replayed in display order. Inspect `utils/diffMap.ts` and `utils/exportDiff.ts`. Require all 1,600 ordered pairs to round-trip.

### JC-03 — A moved and edited record targets the wrong ID

Leave **Ignore array order** on. Compare the following inputs.

```json
[{"id":1,"n":"A"},{"id":2,"n":"B"}]
```

```json
[{"id":2,"n":"C"},{"id":1,"n":"A"}]
```

The table reports B → C at `/0/n`. The left editor highlights A. The exported patch replaces `/0/n` on the left and changes ID 1 instead of ID 2. With order ignored, an acceptable result keeps the original order and updates only ID 2.

Keep each side's pointer when matching records. Use the left pointer for left navigation and preserve identity when exporting. Check how `buildDiffRows` discards move tuples and how `computeDecorations` uses a single path for both editors.

### JC-04 — Clear and invalid input allow stale exports

Start comparing two objects with 6,400 changed numeric fields. Click **Clear** roughly 530 ms after loading the pair, while the worker is busy. The total drops to zero. After the previous job finishes, both editors remain empty but the total jumps to 6,400 and Export copies 6,400 operations. This also reproduced with 6,100 changes. Invalidating one editor while 5,800 changes were processing left an error and an enabled Export button together.

A smaller race also exists. Swap `{"n":1}` and `{"n":2}`, then immediately export. At 65 ms the patch still wrote 2. Once the comparison settled it wrote 1.

Invalidate pending results on every text or option change, including empty and invalid input. Gate Export on a successful result for the current input revision. Check `requestIdRef`, the early returns and the debounce interval in `hooks/useJsonDiff.ts`, and `exportDisabled` in `JsonCompareTab.tsx`.

### JC-05 — Comparison options rewrite values in the export

Enable **Case-insensitive strings** and **Ignore string whitespace**. Compare `{"name":"Attn  Shivam"}` with `{"name":"Hello  WORLD"}`. The table and patch use `"hello world"`, losing the right side's original case and spacing.

Use normalized values to decide whether a change exists. For an actual change, show and export the original values. The worker and inline implementation both build rows directly from normalized data.

### JC-06 — A property named `_t` disappears

Compare `{"_t":"old"}` with `{"_t":"new"}`. The UI reports identical documents with zero changes. Expect one changed row and a replacement at `/_t`. In `utils/diffMap.ts`, `buildDiffRows` skips this key on every object. Skip only array metadata.

### JC-07 — Slow comparisons block unrelated tabs

Use a fresh app process for each timeout test. Create two flat objects where every field differs. Use the following fixture in a local JavaScript scratch environment and load the two resulting strings as a comparison.

```js
const make = (count, offset, prefix = 'sku_') =>
  JSON.stringify(Object.fromEntries(
    Array.from({ length: count }, (_, i) => [prefix + i, i + offset])
  ))
const left = make(8800, 0)
const right = make(8800, 1)
```

| Changed fields | Time until results | Longest observed renderer task of 50 ms or more |
| ---: | ---: | ---: |
| 1,500 | 406 ms | None |
| 3,500 | 701 ms | None |
| 5,500 | 1,201 ms | None |
| 7,500 | 1,918 ms | None |
| 8,800 | 4,512 ms | 2,173 ms |
| 1,600 after the timeout | 448 ms | 129 ms |

For the cross-tab case, use 9,200 fields and prefix `price_`, then switch to Notepad after about 600 ms. A renderer task lasted **2,559 ms** while Notepad was active. These are single-run measurements on the test machine, including the normal comparison delay.

In `hooks/useJsonDiff.ts`, a two-second timeout terminates the worker, repeats the job on the renderer and keeps subsequent comparisons in inline mode. In `utils/diffMap.ts`, each changed row scans for a matching pointer and rescans text from the beginning. Index positions and line boundaries once. Keep expensive work in a cancellable worker and test responsiveness during background comparisons.

### JC-08 — Restart silently truncates both saved editors

Compare arrays with 2,700 entries of the form `{id: i, description: 'demo '.repeat(16)}`. On the right change only the final description to `different`. Wait for persistence, then restart the app and reopen Compare.

Before restart the editors held 341,792 and 341,721 characters and showed one change. Each restored editor contained 262,144 characters, stopped inside a string and reported invalid JSON. The UI omitted the truncation warning. The original imported files remain intact.

The store caps each side at 256 × 1,024 characters and records truncation. On reload, `mergeLoadedData` runs the sanitizer again. The already shortened string no longer exceeds the cap, so it loses its flag. Preserve the full draft or tell the user before data is discarded. Retain the truncation flags until complete input replaces the affected side.

## Medium priority

### JC-09 — Ignore paths depend on the presence of an ID

Ignore `/users/*/createdAt`. Compare `{"users":[{"name":"Bob","createdAt":1}]}` against the same input with `createdAt` set to 2. A change still appears at `/users/0`. Add the same `id` to each object and the ignored difference disappears correctly.

Without an ID, `utils/objectHash.ts` uses the whole object for identity. Filtering rows afterward cannot remove the ignored field from a parent replacement. Account for excluded fields during matching. Also cover `/audit/**` with `{}` versus `{"audit":{"id":2}}`. The parent addition escapes the glob even though the matcher documents zero or more segments.

### JC-10 — A shortcut in Notepad rewrites Compare

Minify both sides, switch to Notepad, and press Cmd+Shift+F. Reopen Compare. Both documents have been formatted in the background. This reproduced twice on macOS. Restrict the window listener in `hooks/useCompareShortcuts.ts` to the active comparison tab and verify that other tabs retain their shortcuts.

### JC-11 — Dropped files inherit previous response labels

Load a pair labeled Current response and Previous through the comparison event. Drop two unrelated JSON files onto the editors. The old source labels remain on screen and in the copied Markdown header. Update the corresponding label on file drop in `JsonCompareTab.tsx`. Use the file name or a neutral side label.

### JC-12 — Markdown exports shift data into the wrong column

Compare a name containing `A|x` with `B`. Copy as Markdown and render with the project's installed `marked` parser. The pipe splits the left value across the last two columns, and the actual right value disappears. Escape cell delimiters in paths, values and labels. Cover inline backticks and line breaks in `utils/exportDiff.ts` as well.

### JC-13 — Expanded details and keyboard selection disagree

Compare `{"alpha":1,"beta":3}` with `{"alpha":2,"beta":4}`. Expand the first row and press Option+Down on macOS. The selected row moves to `/beta` and the editor receives focus, while the details still show `/alpha`. Conversely, filtering to `beta` silently replaces the expanded record at the same row index. Track selection by stable identity in `components/DiffTable.tsx`. Follow the selected difference or close the old details.

### JC-14 — Duplicate keys are silently discarded

Drop `{"n":1,"n":2}` and `{"n":2}`. The UI reports identical documents. Minify deletes the first occurrence from the left editor. Duplicate names are ambiguous for consumers. Warn before applying a lossy transformation and preserve the source text when users cancel. Include duplicate-key detection in formatting and response import tests.

## Lower priority

### JC-15 — Expanding one large value hides all other rows

Compare objects with several changes, including a property changing from `{}` to an array containing 0 through 35. Expand that row with the default split. At 800 × 600 the list viewport shrinks from 191.5 px to 0 px. At 1,350 × 900 it shrinks from 313.5 px to 1 px. Closing details restores the list. Limit details to available space in `components/DiffTable.css`, allow internal scrolling and reserve space for at least one result.

### JC-16 — Root replacements lack highlights and share a path label with an empty key

Compare `42` with `43`. The single changed row displays `/` and neither editor highlights a value. Compare `{"":1}` with `{"":2}` and the same label appears, this time with highlights. The patch paths correctly differ between the empty string and `/`. Show an explicit root label in `components/DiffTable.tsx` and include the whole document when computing decorations in `utils/diffMap.ts`.

## Further observations and controls

- Clear emptied both manually entered documents in one click. Cmd+Z in the left editor did not restore its contents. Consider an undo action for destructive edits.
- Two objects inside arrays with identical properties in different key order produced a change until Sort keys was selected. Make this behavior explicit in the option description.
- Basic add, remove and value changes, escaped pointer segments, ordinary typing, invalid JSON recovery, value and type filters, short document persistence and path-filter restoration worked in the tested examples.
- The production build completed with warnings. Lint reported zero errors. All 1,966 existing tests passed across 154 files. The separate replay diagnostic returned exit code 1 with `--check`, consistent with JC-02.

## Original retest order

1. Protect exports first. Replay ordered patches, verify the intended record after moves, preserve original values and reject stale results.
2. Verify exact input fidelity for large integers, duplicate names and `_t`. Check both manually entered text and response imports.
3. Repeat the timeout and restart cases. Switch to Notepad during the comparison, clear the inputs while work is pending and reopen the same saved profile.
4. Recheck ignore paths, labels, keyboard isolation, details, Markdown and root navigation at both window sizes. Repeat on Windows and Linux before granting cross-platform sign-off.
