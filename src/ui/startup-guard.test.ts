import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeError, guardStartup } from './startup-guard';

describe('describeError', () => {
  it('names the error type and message', () => {
    expect(describeError(new TypeError('boom'))).toBe('TypeError: boom');
  });
  it('accepts strings and odd values', () => {
    expect(describeError('plain')).toBe('plain');
    expect(describeError({ a: 1 })).toBe('{"a":1}');
    expect(describeError(undefined)).toBe('Error desconocido');
  });
  it('keeps it short', () => {
    expect(describeError(new Error('x'.repeat(1000))).length).toBeLessThanOrEqual(300);
  });
});

describe('guardStartup', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stays silent when start finishes in time', async () => {
    const onFail = vi.fn();
    guardStartup(async () => {}, onFail, 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('reports a crash with the real error', async () => {
    const onFail = vi.fn();
    guardStartup(async () => { throw new Error('store missing'); }, onFail, 1000);
    await vi.advanceTimersByTimeAsync(0);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail).toHaveBeenCalledWith('Error: store missing');
  });

  it('reports a hang after the timeout', async () => {
    const onFail = vi.fn();
    guardStartup(() => new Promise<void>(() => {}), onFail, 8000);
    await vi.advanceTimersByTimeAsync(7999);
    expect(onFail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail.mock.calls[0]![0]).toContain('8 segundos');
  });

  it('reports only once even if a hang later rejects', async () => {
    const onFail = vi.fn();
    let rejectLater: (e: unknown) => void = () => {};
    guardStartup(() => new Promise<void>((_, rej) => { rejectLater = rej; }), onFail, 1000);
    await vi.advanceTimersByTimeAsync(1500);
    rejectLater(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onFail).toHaveBeenCalledTimes(1);
  });
});
