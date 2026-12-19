import { randomUUID } from 'crypto';
import { basename, dirname, join, resolve } from 'path';
import {
  access,
  chmod,
  open,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
} from 'fs/promises';
import { constants } from 'fs';
import { dialog } from 'electron';
import type {
  NotepadFileResult,
  NotepadSaveRequest,
  NotepadEncoding,
} from '../../shared/notepad';
import { approvedPaths, FILE_ACCESS_DENIED_MESSAGE } from './approved-paths';
import {
  diskRevision,
  MAX_READ_BYTES,
  readTextFile,
} from './notepad-file-read';

const writing = new Set<string>();

export function encodeNote(
  content: string,
  encoding: NotepadEncoding = 'utf8'
): Buffer {
  if (encoding === 'utf8') return Buffer.from(content);
  if (encoding === 'utf8bom') return Buffer.from('\ufeff' + content);
  const data = Buffer.from('\ufeff' + content, 'utf16le');
  return encoding === 'utf16be' ? data.swap16() : data;
}

function failure(code: string, error: string): NotepadFileResult {
  return { ok: false, canceled: false, code, error };
}
const conflict = (): NotepadFileResult =>
  failure(
    'FILE_CHANGED',
    'This file changed on disk or was removed. Use Save As to keep your edits in a separate file.'
  );

async function inspect(
  file: string
): Promise<Awaited<ReturnType<typeof stat>> | undefined> {
  try {
    return await stat(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

async function saveAt(
  target: string,
  args: NotepadSaveRequest,
  bytes: Buffer
): Promise<NotepadFileResult> {
  const info = await inspect(target);
  const destination = info ? await realpath(target) : resolve(target);
  const original = args.filePath || args.originalPath;
  const same =
    original &&
    (resolve(original) === resolve(target) ||
      (info &&
        approvedPaths.hasFile(original) &&
        (await realpath(original).catch(() => undefined)) === destination));
  if (writing.has(destination))
    return failure('BUSY', 'A save to this file is already in progress.');
  writing.add(destination);
  let temporary: string | undefined;
  try {
    for (const other of args.otherOpenPaths ?? []) {
      if (
        resolve(other) === resolve(target) ||
        (info &&
          approvedPaths.hasFile(other) &&
          (await realpath(other).catch(() => undefined)) === destination)
      ) {
        return failure(
          'ALREADY_OPEN',
          'This file is already open in another Notepad tab. Choose a different name.'
        );
      }
    }
    if (same && (!info || !args.diskRevision)) return conflict();
    if (info) {
      if (!info.isFile())
        return failure('INVALID_TARGET', 'Choose a regular file.');
      await access(destination, constants.W_OK);
    }
    // A failed write never truncates the original. Keep the scratch file on
    // the same volume and check the original immediately before replacing it.
    const scratch = join(
      dirname(destination),
      '.restbro-' + randomUUID() + '.tmp'
    );
    const handle = await open(scratch, 'wx', 0o600);
    temporary = scratch;
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (info) await chmod(scratch, Number(info.mode) & 0o777);
    const latest = await inspect(destination);
    if (
      latest?.ino !== info?.ino ||
      latest?.mtimeMs !== info?.mtimeMs ||
      latest?.size !== info?.size
    )
      return conflict();
    if (
      same &&
      (!latest ||
        latest.size > MAX_READ_BYTES ||
        diskRevision(await readFile(destination)) !== args.diskRevision)
    )
      return conflict();
    await rename(scratch, destination);
    temporary = undefined;
    approvedPaths.approveFile(target);
    return {
      ok: true,
      canceled: false,
      filePath: target,
      diskRevision: diskRevision(bytes),
      encoding: args.encoding ?? 'utf8',
    };
  } finally {
    writing.delete(destination);
    if (temporary) await unlink(temporary).catch(() => undefined);
  }
}

export async function saveNote(
  args: NotepadSaveRequest
): Promise<NotepadFileResult> {
  if (
    !args ||
    typeof args.content !== 'string' ||
    (args.filePath !== undefined && typeof args.filePath !== 'string') ||
    (args.originalPath !== undefined &&
      typeof args.originalPath !== 'string') ||
    (args.otherOpenPaths !== undefined &&
      (!Array.isArray(args.otherOpenPaths) ||
        args.otherOpenPaths.some((item) => typeof item !== 'string'))) ||
    (args.encoding !== undefined &&
      !['utf8', 'utf8bom', 'utf16be', 'utf16le'].includes(args.encoding))
  )
    return failure('INVALID_ARGS', 'Invalid save request.');
  if (args.filePath && !approvedPaths.hasFile(args.filePath))
    return failure('ACCESS_DENIED', FILE_ACCESS_DENIED_MESSAGE);
  if (args.content.length > MAX_READ_BYTES)
    return failure('TOO_LARGE', 'File exceeds 50 MB limit.');
  // Legacy tabs have no byte fingerprint. Upgrade only when the decoded
  // file still equals their saved baseline. Never trust an unapproved path.
  const previous = args.filePath || args.originalPath;
  if (
    previous &&
    !args.diskRevision &&
    approvedPaths.hasFile(previous) &&
    typeof args.originalContent === 'string'
  ) {
    const prior = await readTextFile(previous, true).catch(() => undefined);
    if (prior?.content === args.originalContent)
      args = {
        ...args,
        diskRevision: prior.diskRevision,
        encoding: prior.encoding,
      };
  }
  const data = encodeNote(args.content, args.encoding);
  if (data.length > MAX_READ_BYTES)
    return failure('TOO_LARGE', 'File exceeds 50 MB limit.');
  try {
    let target = args.filePath;
    if (!target) {
      const defaultPath =
        typeof args.defaultName === 'string'
          ? basename(args.defaultName).trim()
          : '';
      const choice = await dialog.showSaveDialog({
        defaultPath: defaultPath || 'Untitled.txt',
        filters: [{ name: 'All Files', extensions: ['*'] }],
      });
      if (choice.canceled || !choice.filePath)
        return { ok: false, canceled: true };
      target = choice.filePath;
    }
    return await saveAt(target, args, data);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM')
      return failure(
        'PERMISSION_DENIED',
        'Permission denied. Choose a writable file.'
      );
    if (code === 'ENOSPC')
      return failure(
        'DISK_FULL',
        'Disk full. Free space or choose a different drive.'
      );
    if (code === 'EROFS')
      return failure(
        'READ_ONLY_FS',
        'This drive is read-only. Choose a writable drive.'
      );
    return failure(
      'SAVE_FAILED',
      'The file could not be saved. Check the destination or use Save As.'
    );
  }
}
