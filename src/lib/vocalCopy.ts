/**
 * German copy for the AI Vocals flow. One brand word: AI (the product name), never KI.
 * The verbs and the voice label are the same everywhere this flow speaks.
 */
export const VOCAL = {
  title: 'AI Vocals',
  generate: 'Erzeugen',
  /** Persistent progress while a take is being made. */
  generating: 'Erzeugt …',
  cancel: 'Abbrechen',
  again: 'Nochmal',
  undo: 'Rückgängig',
  voice: 'Stimme',
  /** The built-in voice, as opposed to a cloned or stock one. */
  voiceAi: 'AI-Stimme',
  fitIn: 'In Takte einpassen',
  fxChops: 'Vocal-FX + Chops',
  /** One or two lines under the voice knobs. */
  voiceHint: 'Die Stimme spricht den Text und singt nicht. Regler: Tempo, Ausdruck, Ähnlichkeit, Ruhe.',
  generateFailed: 'Erzeugen fehlgeschlagen',
} as const;

export const chopsSet = (n: number): string => `${n} Chops gesetzt (${VOCAL.undo}).`;

/** Where the new take landed. `voice` is set when a cloned or stock voice spoke it. */
export const vocalPlaced = (name: string, track: string, bar: number, voice?: string): string =>
  voice ? `${VOCAL.voice} „${voice}“: „${name}“ liegt auf „${track}“, Takt ${bar}.` : `„${name}“ liegt auf „${track}“, Takt ${bar}.`;
