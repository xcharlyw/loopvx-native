// One arranger run at a time. "Abbrechen" sets the flag and aborts the plan request; the builder checks the flag between steps
// and stops before the next one, so a cancel never leaves a half-written vocal or mix on top of an unfinished plan.

export class ArrangeCancelled extends Error {
  constructor() {
    super('Abgebrochen');
    this.name = 'ArrangeCancelled';
  }
}

export type ArrangeStep = 'plan' | 'clips' | 'vocal' | 'mix';

export const ARRANGE_STEPS: ArrangeStep[] = ['plan', 'clips', 'vocal', 'mix'];

export const STEP_LABEL: Record<ArrangeStep, string> = { plan: 'Plan', clips: 'Clips', vocal: 'Vocal', mix: 'Mix' };

let cancelled = false;
let controller: AbortController | null = null;

/** Starts a run. A new run forgets the previous cancel. */
export function beginArrangeRun(): AbortSignal {
  cancelled = false;
  controller?.abort();
  controller = new AbortController();
  return controller.signal;
}

/** Stops the run between steps and aborts the plan request if it is still in flight. */
export function cancelArrangeRun(): void {
  cancelled = true;
  controller?.abort();
}

/** The run is over, cancelled or not. The next "Anderes Ergebnis" is not still cancelled. */
export function finishArrangeRun(): void {
  cancelled = false;
  controller = null;
}

export const arrangeCancelled = (): boolean => cancelled;

export function throwIfCancelled(): void {
  if (cancelled) throw new ArrangeCancelled();
}

export const isArrangeCancelled = (e: unknown): boolean =>
  e instanceof ArrangeCancelled || (!!e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError');
