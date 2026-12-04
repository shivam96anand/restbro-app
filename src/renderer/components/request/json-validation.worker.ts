import { validateBody } from './json-error-position';

self.onmessage = (event: MessageEvent<{ revision: number; text: string }>) => {
  const { revision, text } = event.data;
  self.postMessage({ revision, result: validateBody(text) });
};
