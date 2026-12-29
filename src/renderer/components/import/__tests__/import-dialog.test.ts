/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Collection, Environment } from '../../../../shared/types';
import { ImportDialog } from '../import-dialog';
import type { ImportPreview } from '../import-selection';

const dates = { createdAt: new Date(0), updatedAt: new Date(0) };

function folder(id: string, children: Collection[]): Collection {
  return { id, name: id, type: 'folder', children, ...dates };
}

function request(id: string): Collection {
  return { id, name: id, type: 'request', ...dates };
}

function env(id: string, parentId?: string): Environment {
  return { id, name: id, variables: { host: id }, parentId };
}

function open(overrides: Partial<ImportPreview> = {}) {
  const onImport = vi.fn(async (_payload: ImportPreview) => true);
  const closed = new ImportDialog(onImport).show({
    name: 'Sample',
    summary: { folders: 3, requests: 3, environments: 2 },
    rootFolder: folder('root', [
      folder('playground', [request('p1'), request('p2')]),
      folder('preprod', [request('q1')]),
      folder('empty', []),
    ]),
    environments: [env('dev'), env('qa')],
    ...overrides,
  });
  return { onImport, closed };
}

function checkbox(name: string): HTMLInputElement {
  const row = [...document.querySelectorAll('.import-dialog label')].find(
    (label) =>
      label.querySelector(
        '.import-dialog__name, .import-dialog__env-name, .import-dialog__pane-title'
      )?.textContent === name
  );
  return row!.querySelector('input')!;
}

const importButton = () =>
  document.querySelector<HTMLButtonElement>('.import-dialog__btn--primary')!;

async function submit({ onImport, closed }: ReturnType<typeof open>) {
  importButton().click();
  await closed;
  return onImport.mock.calls[0][0];
}

describe('ImportDialog selection', () => {
  afterEach(() => document.body.replaceChildren());

  it('imports everything by default, minus folders without requests', async () => {
    const payload = await submit(open());
    expect(payload.summary).toEqual({
      folders: 2,
      requests: 3,
      environments: 2,
    });
    expect(payload.rootFolder!.children!.map((c) => c.id)).toEqual([
      'playground',
      'preprod',
    ]);
  });

  it('imports only the checked requests and environments', async () => {
    const dialog = open();
    checkbox('preprod').click();
    checkbox('p2').click();
    checkbox('qa').click();
    expect(checkbox('playground').indeterminate).toBe(true);
    expect(checkbox('Environments').indeterminate).toBe(true);

    const payload = await submit(dialog);
    expect(payload.environments.map((e) => e.id)).toEqual(['dev']);
    expect(payload.rootFolder!.children).toMatchObject([
      { id: 'playground', children: [{ id: 'p1' }] },
    ]);
    expect(payload.summary).toEqual({
      folders: 1,
      requests: 1,
      environments: 1,
    });
  });

  it('imports environments without creating an empty collection', async () => {
    const dialog = open();
    checkbox('Requests').click();
    const payload = await submit(dialog);
    expect(payload.rootFolder).toBeUndefined();
    expect(payload.environments).toHaveLength(2);
  });

  it('blocks the import only while nothing is selected', () => {
    open();
    checkbox('Requests').click();
    checkbox('Environments').click();
    expect(importButton().disabled).toBe(true);
    checkbox('qa').click();
    expect(importButton().disabled).toBe(false);
  });

  it('never separates an environment from the one it inherits', () => {
    open({ environments: [env('base'), env('child', 'base'), env('other')] });
    checkbox('base').click();
    expect(checkbox('child').checked).toBe(false);
    expect(checkbox('other').checked).toBe(true);
    checkbox('child').click();
    expect(checkbox('base').checked).toBe(true);
  });

  it('still imports a file that offers nothing to choose', async () => {
    const globals = { variables: { region: 'eu' } };
    const payload = await submit(
      open({ rootFolder: folder('root', []), environments: [], globals })
    );
    expect(payload.globals).toEqual(globals);
  });

  it('keeps the dialog usable after a failed import', async () => {
    const { onImport } = open();
    onImport.mockResolvedValueOnce(false);
    importButton().click();
    await vi.waitFor(() => expect(importButton().disabled).toBe(false));
    expect(importButton().textContent).toBe('Import');
  });
});
