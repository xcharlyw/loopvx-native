import { createContext, useContext } from 'react';
import { C } from '../../constants/theme';

// The plugin skin of the instruments, after Serum 2 (Karl's favourite synth): blue-grey panels with lighter header strips, metal knobs with a
// light-blue value arc, recessed dark displays, and the wavetables in green (here the SAMPLEVX lime). A `Panel` provides its colour through
// `Tint`; the knobs, scopes and switches inside it pick it up, so a panel needs no colour props on every control.

export const SERUM = {
  /** behind the panels */
  bg: '#1b1f24',
  panel: '#272c32',
  panelLow: '#23282d',
  head: '#353d45',
  headHigh: '#424b54',
  edge: '#3a424a',
  /** displays and number boxes */
  inset: '#12161a',
  insetEdge: '#0b0e11',
  text: '#dde5ec',
  label: '#8e99a4',
  dim: '#5d6871',
  blue: '#5cb8f0',
  /** the wavetable display (Serum's green, SAMPLEVX lime) */
  green: C.accent,
} as const;

/** Section colours: one blue like Serum, so the green wavetables are the only other colour on the page. */
export const SECTION = {
  oscA: SERUM.blue,
  oscB: SERUM.blue,
  sub: SERUM.blue,
  filter: SERUM.blue,
  mod: SERUM.blue,
  fx: SERUM.blue,
  keys: SERUM.blue,
} as const;

export const Tint = createContext<string>(SERUM.blue);
export const useTint = () => useContext(Tint);

/** A colour with an alpha (0..1) as an 8-digit hex, for glows and washes of a section colour. */
export function alpha(hex: string, a: number): string {
  const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex.slice(0, 7);
  return `${h}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;
}
