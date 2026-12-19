import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { dialog } from '../../../__mocks__/electron';
import { approvedPaths } from '../approved-paths';
import { readTextFile, diskRevision } from '../notepad-file-read';
import { saveNote } from '../notepad-file-save';

vi.mock('electron', async () => import('../../../__mocks__/electron'));

describe('Notepad file saves', () => {
  let dir: string;
  let filePath: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'restbro-note-save-'));
    filePath = join(dir, 'report.txt');
    approvedPaths.approveFile(filePath);
    await writeFile(filePath, 'first');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it.each([
    ['utf8', Buffer.from('a☃')],
    ['utf8bom', Buffer.from('\ufeffa☃')],
    ['utf16le', Buffer.from('\ufeffa☃', 'utf16le')],
    ['utf16be', Buffer.from('\ufeffa☃', 'utf16le').swap16()],
  ] as const)(
    'preserves %s on Save As and returns the revision of the actual bytes',
    async (encoding, bytes) => {
      await writeFile(filePath, bytes);
      const opened = await readTextFile(filePath, true);
      expect(opened).toMatchObject({ encoding, content: 'a☃' });
      const copy = join(dir, 'copy.txt');
      dialog.showSaveDialog.mockResolvedValueOnce({
        canceled: false,
        filePath: copy,
      });
      const result = await saveNote({
        ...opened,
        originalPath: filePath,
        content: 'a☃',
      });
      expect(result).toMatchObject({
        ok: true,
        encoding,
        diskRevision: diskRevision(bytes),
      });
      expect(await readFile(copy)).toEqual(bytes);
      expect(approvedPaths.hasFile(copy)).toBe(true);
    }
  );

  it.each([
    [0xc3, 0x28],
    [0xfe, 0xff, 0x61],
    [0xff, 0xfe, 0x00, 0xd8],
  ])('refuses corrupt text beginning with %i', async (...bytes) => {
    await writeFile(filePath, Buffer.from(bytes));
    const result = await readTextFile(filePath, true);
    expect(result.error).toBeTruthy();
    expect(result.content).toBeUndefined();
  });

  it('detects a same-length external edit and cleans up the temporary write', async () => {
    const original = await readTextFile(filePath, true);
    await writeFile(filePath, 'other');
    expect(
      await saveNote({ ...original, filePath, content: 'local' })
    ).toMatchObject({ ok: false, code: 'FILE_CHANGED' });
    expect(await readFile(filePath, 'utf8')).toBe('other');
    expect(await readdir(dir)).toEqual(['report.txt']);
  });
  it('does not recreate a file removed by another program', async () => {
    const original = await readTextFile(filePath, true);
    await unlink(filePath);
    expect(
      await saveNote({ ...original, filePath, content: 'local' })
    ).toMatchObject({ code: 'FILE_CHANGED' });
    expect(await readdir(dir)).toEqual([]);
  });
  it('refuses a Save As to a file in another tab', async () => {
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath });
    expect(
      await saveNote({ content: 'local', otherOpenPaths: [filePath] })
    ).toMatchObject({ code: 'ALREADY_OPEN' });
    expect(await readFile(filePath, 'utf8')).toBe('first');
  });
  it.skipIf(process.platform === 'win32')(
    'also protects symlink aliases of an open tab',
    async () => {
      const alias = join(dir, 'alias.txt');
      await symlink(filePath, alias);
      dialog.showSaveDialog.mockResolvedValueOnce({
        canceled: false,
        filePath: alias,
      });
      expect(
        await saveNote({ content: 'local', otherOpenPaths: [filePath] })
      ).toMatchObject({ code: 'ALREADY_OPEN' });
      expect(await readFile(filePath, 'utf8')).toBe('first');
    }
  );
  it('only upgrades a restored legacy tab when its baseline still matches', async () => {
    expect(
      await saveNote({ filePath, content: 'local', originalContent: 'old' })
    ).toMatchObject({ code: 'FILE_CHANGED' });
    const saved = await saveNote({
      filePath,
      content: 'local',
      originalContent: 'first',
    });
    expect(saved).toMatchObject({
      ok: true,
      diskRevision: diskRevision(Buffer.from('local')),
    });
    expect(await readFile(filePath, 'utf8')).toBe('local');
  });
  it.skipIf(process.platform === 'win32')(
    'keeps executable permissions on a saved script',
    async () => {
      await chmod(filePath, 0o750);
      const original = await readTextFile(filePath, true);
      expect(
        await saveNote({ ...original, filePath, content: 'local' })
      ).toMatchObject({ ok: true });
      expect((await stat(filePath)).mode & 0o777).toEqual(0o750);
    }
  );
});
