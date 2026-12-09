import { createReloadController } from './listReload';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('community list reload', () => {
  it('a poll that finishes during a manual refresh does not clear the spinner or publish', async () => {
    const reloads = createReloadController();
    let loading = false;
    reloads.subscribe(() => {
      loading = reloads.getLoading();
    });
    const poll = deferred<string>();
    const manual = deferred<string>();
    const applied: string[] = [];
    const pollRun = reloads.run(true, () => poll.promise, (v) => applied.push(v), () => applied.push('poll-error'));
    const manualRun = reloads.run(false, () => manual.promise, (v) => applied.push(v), () => applied.push('manual-error'));
    expect(loading).toBe(true);
    poll.resolve('stale');
    await pollRun;
    expect(loading).toBe(true);
    expect(applied).toEqual([]);
    manual.resolve('fresh');
    await manualRun;
    expect(applied).toEqual(['fresh']);
    expect(loading).toBe(false);
  });

  it('a slow manual refresh that finishes after a newer poll does not overwrite that list', async () => {
    const reloads = createReloadController();
    const first = deferred<string>();
    const second = deferred<string>();
    const applied: string[] = [];
    const manual = reloads.run(false, () => first.promise, (v) => applied.push(v), () => {});
    const poll = reloads.run(true, () => second.promise, (v) => applied.push(v), () => {});
    expect(reloads.getLoading()).toBe(true);
    second.resolve('newer');
    await poll;
    first.resolve('older');
    await manual;
    expect(applied).toEqual(['newer']);
    expect(reloads.getLoading()).toBe(false);
  });

  it('a stale manual error does not toast, and only the latest call ends the spinner', async () => {
    const reloads = createReloadController();
    const first = deferred<string>();
    const second = deferred<string>();
    const errors: string[] = [];
    const applied: string[] = [];
    const manual = reloads.run(
      false,
      () => first.promise,
      (v) => applied.push(v),
      () => errors.push('manual'),
    );
    const poll = reloads.run(
      true,
      () => second.promise,
      (v) => applied.push(v),
      () => errors.push('poll'),
    );
    first.reject(new Error('slow'));
    await manual;
    expect(errors).toEqual([]);
    expect(reloads.getLoading()).toBe(true);
    second.resolve('ok');
    await poll;
    expect(applied).toEqual(['ok']);
    expect(errors).toEqual([]);
    expect(reloads.getLoading()).toBe(false);
  });
});
