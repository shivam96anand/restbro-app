/** @vitest-environment jsdom */
import { describe, expect, it, vi } from 'vitest';
import { SoapCertsManager } from '../SoapCertsManager';

describe('certificate file read isolation', () => {
  it.each([
    ['jks', true],
    ['pem', true],
    ['jks', false],
    ['pem', false],
  ] as const)('isolates %s reads (switch=%s)', async (mode, switchRequest) => {
    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const update = vi.fn();
    let complete!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      complete = resolve;
    });
    const read = vi.fn(() => pending);
    Object.assign(window, {
      restbro: {
        files: {
          openDialog: vi.fn().mockResolvedValue({
            canceled: false,
            filePaths: ['/dummy/A.jks'],
          }),
          readBinary: read,
          readContent: read,
        },
      },
    });
    const manager = new SoapCertsManager(update);
    manager.render(container, { mode });
    // PEM's PFX picker is visible without choosing Upload File.
    (
      container.querySelector('.soap-certs__browse-btn') as HTMLButtonElement
    ).click();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    if (switchRequest)
      manager.render(container, { mode, passphrase: 'dummy-B' });
    complete({ success: true, content: 'dummy-A-certificate' });
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (switchRequest) {
      expect(update).not.toHaveBeenCalled();
      expect(manager['current']).toEqual({ mode, passphrase: 'dummy-B' });
    } else {
      expect(update).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0][0]).toMatchObject(
        mode === 'jks'
          ? { keystoreJks: 'dummy-A-certificate' }
          : { pfx: { content: 'dummy-A-certificate' } }
      );
    }
  });
});
