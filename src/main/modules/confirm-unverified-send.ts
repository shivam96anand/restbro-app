import { dialog } from 'electron';

/** Always ask in main using the final, resolved origin. Nothing is remembered. */
export async function confirmUnverifiedSend(target: URL): Promise<boolean> {
  const choice = await dialog.showMessageBox({
    type: 'warning',
    title: 'Development only',
    message: `Send once to ${target.host} without verifying its certificate?`,
    detail:
      'Anyone intercepting this connection could read or change the request, including credentials. Redirects will not be followed. Verification stays on for OAuth, proxies and future requests.',
    buttons: ['Cancel', 'Send once'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return choice.response === 1;
}
