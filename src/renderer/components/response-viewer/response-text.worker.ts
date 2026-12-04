import {
  ResponseTextDocument,
  runTextCommand,
  TextCommand,
} from './response-text';

let doc: ResponseTextDocument;
self.onmessage = (e: MessageEvent<{ id: number; command: TextCommand }>) => {
  const { id, command } = e.data;
  if (command.type === 'init') {
    doc = new ResponseTextDocument(command.text);
  } else {
    self.postMessage({ id, result: runTextCommand(doc, command) });
  }
};
