import { BodyValidationResult, validateBody } from './json-error-position';

/** Only the most recent draft may update the body's validation indicator. */
export class JsonBodyValidation {
  private timer?: ReturnType<typeof setTimeout>;
  private worker: Worker | null = null;
  private workerUnavailable = false;
  private revision = 0;

  constructor(
    private readonly report: (result: BodyValidationResult) => void
  ) {}

  schedule(text: string): void {
    clearTimeout(this.timer);
    const revision = ++this.revision;
    this.timer = setTimeout(() => {
      // Avoid worker startup for small drafts. A local worker handles larger
      // payloads, including models above Monaco's language-service limit.
      if (text.length >= 64 * 1024 && !this.workerUnavailable) {
        try {
          this.worker ??= new Worker(
            new URL('./json-validation.worker.ts', import.meta.url)
          );
          this.worker.onmessage = (
            e: MessageEvent<{ revision: number; result: BodyValidationResult }>
          ): void => {
            if (e.data.revision === revision && this.worker) {
              // Release the submitted text held for error recovery, including
              // when the next draft has shrunk below the worker threshold.
              this.worker.onmessage = null;
              this.worker.onerror = null;
            }
            if (e.data.revision === this.revision) this.report(e.data.result);
          };
          this.worker.onerror = (): void => {
            this.disableWorker();
            if (revision === this.revision) this.report(validateBody(text));
          };
          this.worker.postMessage({ revision, text });
          return;
        } catch {
          this.disableWorker();
        }
      }
      this.report(validateBody(text));
    }, 250);
  }

  private disableWorker(): void {
    this.workerUnavailable = true;
    this.worker?.terminate();
    this.worker = null;
  }

  dispose(): void {
    ++this.revision;
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
  }
}
