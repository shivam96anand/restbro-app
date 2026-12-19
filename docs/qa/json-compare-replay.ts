/**
 * JSON Compare diagnostic. Run from the restbro-app root with
 * node_modules/.bin/vite-node docs/qa/json-compare-replay.ts
 * Add --check to return a failing exit code if any comparison fails.
 *
 * Exercise the real worker and exporter, replacing only the browser transport.
 * No Electron profile, clipboard, database, network or fixture files are used.
 */
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import type {
  WorkerRequest,
  WorkerResponse,
} from '../../src/renderer/tabs/json-compare/types';
import {
  diffRowsToJsonPatch,
  type JsonPatchOp,
} from '../../src/renderer/tabs/json-compare/utils/exportDiff';

let reply: WorkerResponse | undefined;
const transport = {
  onmessage: undefined as
    | ((event: { data: WorkerRequest }) => void)
    | undefined,
  postMessage(message: WorkerResponse): void {
    reply = message;
  },
};
Object.defineProperty(globalThis, 'self', {
  value: transport,
  configurable: true,
});
await import('../../src/renderer/tabs/json-compare/worker/diffWorker');

let requestId = 0;
function compare(
  left: unknown,
  right: unknown,
  ignoreArrayOrder: boolean
): JsonPatchOp[] {
  const id = ++requestId;
  transport.onmessage!({
    data: {
      type: 'diff',
      requestId: id,
      leftJson: JSON.stringify(left),
      rightJson: JSON.stringify(right),
      options: { ignoreArrayOrder },
    },
  });
  if (reply?.requestId !== id || !reply.result || reply.type !== 'diff-result')
    throw new Error(reply?.error ?? 'Worker did not return a matching result');
  return diffRowsToJsonPatch(reply.result.rows);
}

// Independent oracle for the three operations Restbro emits on flat arrays.
// Each path addresses the result of the preceding operation.
function replay(left: number[], ops: JsonPatchOp[]): number[] {
  let items = [...left];
  for (const { op, path, value } of ops) {
    if (path === '' && op !== 'remove' && Array.isArray(value)) {
      items = [...value];
      continue;
    }
    if (path === '/-' && op === 'add' && typeof value === 'number') {
      items.push(value);
      continue;
    }
    if (!/^\/(0|[1-9]\d*)$/.test(path))
      throw new Error('Unsupported path ' + path);
    const i = Number(path.slice(1));
    if (i > items.length || (op !== 'add' && i === items.length))
      throw new RangeError('Index ' + i + ' outside current array');
    if (op === 'remove') items.splice(i, 1);
    else if ((op === 'add' || op === 'replace') && typeof value === 'number')
      items.splice(i, op === 'add' ? 0 : 1, value);
    else throw new Error('Unsupported operation or value');
  }
  return items;
}

const samples: number[][] = [[]];
for (let n = 0; n < 3; n++) {
  for (const row of samples.filter((sample) => sample.length === n))
    for (const value of [0, 1, 2]) samples.push([...row, value]);
}

let invalid = 0;
let incorrect = 0;
let strictMismatch = 0;
let unorderedMismatch = 0;
let unorderedReplayErrors = 0;
for (const left of samples) {
  for (const right of samples) {
    const patch = compare(left, right, false);
    if ((patch.length === 0) !== isDeepStrictEqual(left, right))
      strictMismatch++;
    try {
      const actual = replay(left, patch);
      if (!isDeepStrictEqual(actual, right)) {
        incorrect++;
        if (incorrect === 1)
          console.log(
            'First wrong result',
            JSON.stringify({ left, right, patch, actual })
          );
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      invalid++;
      if (invalid === 1)
        console.log(
          'First invalid index',
          JSON.stringify({ left, right, patch })
        );
    }
    const sameMembers = isDeepStrictEqual([...left].sort(), [...right].sort());
    const unorderedPatch = compare(left, right, true);
    if ((unorderedPatch.length === 0) !== sameMembers) unorderedMismatch++;
    const patched = replay(left, unorderedPatch);
    if (!isDeepStrictEqual(patched.sort(), [...right].sort()))
      unorderedReplayErrors++;
  }
}
// Deterministic nested fixtures exercise object names, array edits and type
// changes together. Check the serialized patch independently of the comparer.
let seed = 889631;
function random(n: number): number {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return Math.floor((seed * n) / 2 ** 32);
}
function generate(depth = 4): unknown {
  const primitive = [
    false,
    true,
    0,
    1,
    2,
    'one',
    'two',
    '2',
    'a/b',
    'a~b',
    null,
    '',
    7,
    'a|b',
    '💡',
  ];
  if (depth === 0 || random(10) < 3) return primitive[random(primitive.length)];
  if (random(10) < 6)
    return Array.from({ length: random(6) }, () => generate(depth - 1));
  const names = [
    'a',
    'b',
    '_t',
    '',
    '/',
    '~',
    'id',
    'description',
    'prototype',
    'constructor',
    '__proto__',
  ];
  return Object.fromEntries(
    Array.from({ length: random(6) }, () => [
      names[random(names.length)],
      generate(depth - 1),
    ])
  );
}
function replayNested(a: unknown, patch: JsonPatchOp[]): unknown {
  let root = structuredClone(a);
  for (const { op, path, value } of patch) {
    if (!path) {
      assert.equal(op, 'replace');
      root = value;
      continue;
    }
    const parts = path
      .slice(1)
      .split('/')
      .map((p) => p.replaceAll('~1', '/').replaceAll('~0', '~'));
    const name = parts.pop()!;
    let target = root as Record<string, unknown>;
    for (const p of parts) {
      assert(Object.hasOwn(target, p));
      target = target[p] as Record<string, unknown>;
    }
    if (op !== 'add') assert(Object.hasOwn(target, name));
    if (Array.isArray(target)) {
      assert(/^(0|[1-9]\d*)$/.test(name) && +name <= target.length);
      target.splice(
        +name,
        op === 'add' ? 0 : 1,
        ...(op === 'remove' ? [] : [value])
      );
    } else if (op === 'remove') delete target[name];
    else
      Object.defineProperty(target, name, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  return root;
}
function canonical(a: unknown): string {
  if (Array.isArray(a)) return '[' + a.map(canonical).sort().join(',') + ']';
  if (a && typeof a === 'object')
    return (
      '{' +
      Object.keys(a)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ':' +
            canonical((a as Record<string, unknown>)[k])
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(a);
}

const nestedPairs = 2500;
let nestedReplayErrors = 0;
for (let i = 0; i < nestedPairs; i++) {
  const left = generate(),
    right = generate();
  for (const ignoreArrayOrder of [true, false]) {
    try {
      const patch = compare(left, right, ignoreArrayOrder);
      const actual = replayNested(left, JSON.parse(JSON.stringify(patch)));
      if (ignoreArrayOrder) assert.equal(canonical(actual), canonical(right));
      else assert.deepEqual(actual, right);
    } catch (error) {
      if (!nestedReplayErrors++)
        console.error('First nested failure', {
          i,
          ignoreArrayOrder,
          left,
          right,
          error,
        });
    }
  }
}

const pairs = samples.length ** 2;
console.table({
  pairs,
  strictPatchesReproducingRight: pairs - invalid - incorrect,
  invalid,
  incorrect,
  strictEqualityErrors: strictMismatch,
  unorderedEqualityErrors: unorderedMismatch,
  unorderedReplayErrors,
  nestedReplays: nestedPairs * 2,
  nestedReplayErrors,
});
if (
  invalid ||
  incorrect ||
  strictMismatch ||
  unorderedMismatch ||
  unorderedReplayErrors ||
  nestedReplayErrors
) {
  console.log('Defects reproduced. All error counts should be zero.');
  if (process.argv.includes('--check')) process.exitCode = 1;
}
