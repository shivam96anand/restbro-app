/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnvironmentDialogs } from '../environment-dialogs';

const envs = [
  { id: 'dev', name: 'Development', variables: {} },
  { id: 'prod', name: 'Production', variables: {} },
];
const escape = () =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  );

beforeEach(() => {
  document.body.replaceChildren();
  Object.assign(window, {
    restbro: { store: { get: vi.fn().mockResolvedValue({}) } },
  });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('environment dialog', () => {
  it('groups the selected environment actions before Close', async () => {
    const result = new EnvironmentDialogs(vi.fn()).showManageDialog(envs);
    const button = (label: string) =>
      Array.from(document.querySelectorAll('button')).find(
        (item) => item.textContent === label
      );
    await vi.waitFor(() => expect(button('Delete Environment')).toBeDefined());
    const actions = button('Delete Environment')!.parentElement!;
    expect(
      Array.from(actions.querySelectorAll('button'), (item) => item.textContent)
    ).toEqual(['Set Active', 'Duplicate', 'Delete Environment', 'Close']);
    button('Set Active')!.click();
    expect(button('Set Active')).toBeUndefined();
    button('Duplicate')!.click();
    expect(
      document.querySelector<HTMLInputElement>(
        'input[placeholder="Environment name"]'
      )?.value
    ).toBe('Development Copy');
    button('Globals')!.click();
    for (const label of ['Set Active', 'Duplicate', 'Delete Environment']) {
      expect(button(label)).toBeUndefined();
    }
    button('Close')!.click();
    await expect(result).resolves.toMatchObject({ activeEnvironmentId: 'dev' });
  });

  it.each([
    ['prod', 'Production'],
    [undefined, 'Development'],
    ['missing', 'Development'],
  ])('opens with active ID %s showing %s', async (activeId, expectedName) => {
    const result = new EnvironmentDialogs(vi.fn()).showManageDialog(
      envs,
      activeId
    );
    await vi.waitFor(() => {
      const selectedRow = document
        .querySelector('input[type="radio"]:checked')
        ?.closest<HTMLElement>('[data-environment-name]');
      expect(selectedRow?.dataset.environmentName).toBe(expectedName);
      expect(
        document.querySelector<HTMLInputElement>(
          'input[placeholder="Environment name"]'
        )?.value
      ).toBe(expectedName);
    });
    escape();
    await expect(result).resolves.toBeNull();
  });

  it('closes on Escape from initial focus', async () => {
    const result = new EnvironmentDialogs(vi.fn()).showManageDialog(envs);
    await vi.waitFor(() =>
      expect(document.querySelector('.environment-list-search')).not.toBeNull()
    );
    escape();
    await expect(result).resolves.toBeNull();
    expect(document.querySelector('.environment-list-search')).toBeNull();
  });

  it('returns pending edits when Escape closes the dialog', async () => {
    vi.useFakeTimers();
    const result = new EnvironmentDialogs(vi.fn()).showManageDialog(envs);
    await vi.waitFor(() =>
      expect(
        document.querySelector('input[placeholder="Environment name"]')
      ).not.toBeNull()
    );
    const name = document.querySelector<HTMLInputElement>(
      'input[placeholder="Environment name"]'
    )!;
    name.value = 'Edited';
    name.dispatchEvent(new Event('input'));
    name.focus();
    escape();
    await expect(result).resolves.toMatchObject({
      environments: [
        expect.objectContaining({ name: 'Edited' }),
        expect.anything(),
      ],
    });
  });

  it('returns focus after a nested prompt closes so Escape can close the manager', async () => {
    const dialogs = new EnvironmentDialogs(vi.fn());
    const result = dialogs.showManageDialog(envs);
    await vi.waitFor(() =>
      expect(document.querySelector('.environment-list-search')).not.toBeNull()
    );
    const add = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === '+ New Environment'
    )!;
    add.click();
    expect(document.querySelector('.modal-overlay')).not.toBeNull();
    escape();
    await vi.waitFor(() =>
      expect(document.activeElement).not.toBe(document.body)
    );
    expect(document.querySelector('.environment-list-search')).not.toBeNull();
    escape();
    await expect(result).resolves.toBeNull();
  });

  it('filters names without changing the active environment and preserves search after selection', async () => {
    const result = new EnvironmentDialogs(vi.fn()).showManageDialog(
      envs,
      'dev'
    );
    await vi.waitFor(() =>
      expect(document.querySelector('.environment-list-search')).not.toBeNull()
    );
    const search = document.querySelector<HTMLInputElement>(
      '.environment-list-search'
    )!;
    search.value = 'PROD';
    search.dispatchEvent(new Event('input'));
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-environment-name]')
    );
    expect(
      rows
        .filter((row) => row.style.display !== 'none')
        .map((row) => row.dataset.environmentName)
    ).toEqual(['Production']);
    rows[1].click();
    expect(
      document.querySelector<HTMLInputElement>('.environment-list-search')!
        .value
    ).toBe('PROD');
    expect(
      document.querySelector<HTMLInputElement>(
        'input[placeholder="Environment name"]'
      )!.value
    ).toBe('Production');
    document
      .querySelector<HTMLInputElement>('.environment-list-search')!
      .focus();
    escape();
    await expect(result).resolves.toBeNull();
  });
});
