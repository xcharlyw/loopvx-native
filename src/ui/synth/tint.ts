import { createContext, useContext } from 'react';
import { C } from '../../constants/theme';

// Each section of a plugin has its own colour (like Serum's or Vital's colour-coded sections): a `Panel` provides it, and the knobs,
// scopes and switches inside it pick it up, so a panel needs no colour props on every control. Outside a panel everything stays lime.

export const SECTION = {
  oscA: C.accent,
  oscB: '#3dc8ff',
  sub: '#b38cff',
  filter: '#ff9f3d',
  mod: '#ff4d9d',
  fx: '#b38cff',
  keys: '#9a9aa4',
} as const;

export const Tint = createContext<string>(C.accent);
export const useTint = () => useContext(Tint);

/** A colour with an alpha (0..1) as an 8-digit hex, for glows and washes of a section colour. */
export function alpha(hex: string, a: number): string {
  const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex.slice(0, 7);
  return `${h}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;
}
