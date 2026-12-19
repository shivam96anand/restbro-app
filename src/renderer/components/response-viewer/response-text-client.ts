import {
  ResponseTextDocument,
  runTextCommand,
  TextCommand,
  TextResult,
} from './response-text';

export const BACKGROUND_TEXT_THRESHOLD = 128 * 1024;

type Command = Exclude<TextCommand, { type: 'init' }>;
type Pending = {
  command: Command;
  resolve: (value: TextResult | undefined) => void;
};

/** A worker owns a single captured body. Clearing or switching responses
 * terminates its outstanding work, including an expensive in-progress parse. */
export class ResponseTextClient {
  private local: ResponseTextDocument;
  private worker?: Worker;
  private pending = new Map<number, Pending>();
  private id = 0;
  private disposed = false;
  private completedQuery?: Extract<Command, { type: 'search' }>;

  constructor(text: string) {
    this.local = new ResponseTextDocument(text);
    if (
      text.length >= BACKGROUND_TEXT_THRESHOLD &&
      typeof Worker !== 'undefined'
    ) {
      try {
        this.worker = new Worker(
          new URL('./response-text.worker.ts', import.meta.url)
        );
        this.worker.onmessage = (
          e: MessageEvent<{ id: number; result: TextResult }>
        ) => {
          const { id, result } = e.data;
          const pending = this.pending.get(id);
          if (pending?.command.type === 'search')
            this.completedQuery = pending.command;
          pending?.resolve(result);
          this.pending.delete(id);
        };
        this.worker.onerror = () => this.useLocalFallback();
        this.worker.postMessage({ command: { type: 'init', text } });
      } catch {
        this.useLocalFallback();
      }
    }
  }

  run<C extends Command>(
    command: C
  ): Promise<ReturnType<ResponseTextDocument[C['type']]> | undefined> {
    type Result = ReturnType<ResponseTextDocument[C['type']]>;
    if (this.disposed) return Promise.resolve(undefined);
    if (!this.worker)
      return Promise.resolve(runTextCommand(this.local, command) as Result);
    return new Promise((resolve) => {
      const id = ++this.id;
      this.pending.set(id, {
        command,
        resolve: (v) => resolve(v as Result | undefined),
      });
      try {
        this.worker!.postMessage({ id, command });
      } catch {
        this.useLocalFallback();
      }
    });
  }

  private useLocalFallback(): void {
    this.worker?.terminate();
    this.worker = undefined;
    if (this.completedQuery) runTextCommand(this.local, this.completedQuery);
    this.completedQuery = undefined;
    for (const { command, resolve } of this.pending.values()) {
      resolve(runTextCommand(this.local, command));
    }
    this.pending.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = undefined;
    for (const { resolve } of this.pending.values()) resolve(undefined);
    this.pending.clear();
  }
}
