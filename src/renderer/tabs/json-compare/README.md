# JSON Compare

Restbro compares valid inputs after a 300 ms pause. The tab uses Monaco for both editors, a cancellable worker for comparisons and a virtualized results list. New input immediately invalidates previous results and disables export.

## Comparison rules

- Object key order never affects equality. **Sort keys** orders the differences by key.
- **Ignore array order** is on by default. Matching reserves equal values first, then pairs edited records by `id`, `_id`, `uuid` or `guid`. Duplicate counts matter. A changed record can have two pointers, shown as left → right.
- Disable **Ignore array order** for an ordered patch. With no exclusions or normalization, applying it to the left input produces the right document. With order ignored, the patch updates the matched records in the left document and preserves their order.
- String options affect equality. The table and exported edits keep original values. **Ignore paths** uses JSON Pointer segments, with `*` for one segment and `**` for zero or more.
- Numbers compare by exact decimal value. Formatting preserves number tokens. Resolve duplicate keys before comparing. Ambiguous or invalid input stays intact.
- A root replacement displays `(root)` and has the empty JSON Pointer. A property with an empty name has the pointer `/`.
- Export uses all changes from the current comparison. Table filters only change the displayed rows.

## Controls and drafts

| Shortcut | Action |
| --- | --- |
| Cmd/Ctrl+Enter | Compare now or retry |
| Cmd/Ctrl+Shift+F | Format both editors |
| Alt+Down / Alt+Up | Navigate differences |
| Cmd/Ctrl+Z after Clear | Restore both inputs, labels and warnings before entering new data |

File drops replace the corresponding source label. The main-process store saves both full drafts and preferences. Older versions may have truncated drafts. If a warning appears, replace the affected input with its original source.

## Verification

Run from the app root.

```sh
npm test -- run src/renderer/tabs/json-compare src/main/modules/__tests__/store-manager.test.ts
node_modules/.bin/vite-node docs/qa/json-compare-replay.ts --check
```

The replay uses the real worker and export code. It checks ordered equality and patch results, then checks unordered equality and membership after replay, including duplicate elements.
