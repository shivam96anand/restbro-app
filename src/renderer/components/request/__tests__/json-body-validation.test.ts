import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonBodyValidation } from '../json-body-validation';

describe('body JSON diagnostics', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('checks the latest draft after a pause, including an empty body', () => {
    const report = vi.fn();
    const validation = new JsonBodyValidation(report);
    validation.schedule('{');
    validation.schedule('{"ready":true}');
    expect(report).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(report.mock.calls).toEqual([[{ valid: true, empty: false }]]);
    validation.schedule(' \n\t');
    vi.runAllTimers();
    expect(report).toHaveBeenLastCalledWith({ valid: true, empty: true });
    validation.schedule('invalid');
    validation.dispose();
    vi.runAllTimers();
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('offloads large bodies and ignores old worker replies on edits and disposal', () => {
    const worker = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
      onmessage: vi.fn(),
    };
    vi.stubGlobal(
      'Worker',
      vi.fn(() => worker)
    );
    const report = vi.fn();
    const validation = new JsonBodyValidation(report);
    const text = ' '.repeat(100_000) + '{';
    validation.schedule(text);
    vi.runAllTimers();
    const { revision } = worker.postMessage.mock.calls[0][0];
    expect(worker.postMessage).toHaveBeenCalledWith({ text, revision });
    validation.schedule('{}');
    const result = { valid: false, empty: false, error: 'invalid' };
    const reply = worker.onmessage;
    reply({ data: { result, revision } });
    expect(report).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(report).toHaveBeenLastCalledWith({ valid: true, empty: false });
    validation.dispose();
    expect(worker.terminate).toHaveBeenCalledOnce();
    reply({ data: { result, revision } });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('keeps validating when a local worker cannot start', () => {
    const worker = {
      postMessage: vi.fn(),
      terminate: vi.fn(),
      onerror: vi.fn(),
    };
    vi.stubGlobal(
      'Worker',
      vi.fn(() => worker)
    );
    const report = vi.fn();
    const validation = new JsonBodyValidation(report);
    validation.schedule(' '.repeat(100_000) + '{');
    vi.runAllTimers();
    worker.onerror();
    expect(report).toHaveBeenCalledWith({
      valid: false,
      empty: false,
      error: expect.any(String),
    });
    expect(worker.terminate).toHaveBeenCalledOnce();
    validation.dispose();
  });
});
