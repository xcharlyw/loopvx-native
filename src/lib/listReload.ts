// A list that reloads on its own (the community samples tab polls every 30 s) and also when the user asks.
// Only the latest call may publish its result or clear the spinner: a poll that finishes during a manual
// refresh must not end that spinner, and a slow answer must not overwrite a newer list.

export interface ReloadController {
  getLoading: () => boolean;
  subscribe: (listener: () => void) => () => void;
  run: <T>(quiet: boolean, task: () => Promise<T>, apply: (value: T) => void, fail: (error: unknown) => void) => Promise<void>;
}

export function createReloadController(): ReloadController {
  let seq = 0;
  let loading = false;
  const listeners = new Set<() => void>();
  const setLoading = (next: boolean) => {
    if (loading === next) return;
    loading = next;
    listeners.forEach((l) => l());
  };
  return {
    getLoading: () => loading,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    run(quiet, task, apply, fail) {
      const ticket = ++seq;
      if (!quiet) setLoading(true);
      return task()
        .then((value) => {
          if (ticket === seq) apply(value);
        })
        .catch((error: unknown) => {
          if (ticket === seq && !quiet) fail(error);
        })
        .finally(() => {
          if (ticket === seq) setLoading(false);
        });
    },
  };
}
