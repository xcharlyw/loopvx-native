import { Platform } from 'react-native';
import type { AppState } from './store';

/** iPhones use the system tab bar (UITabBarController, liquid glass); web, Android and iPad keep the in-app layout. */
export const NATIVE_TABS = Platform.OS === 'ios' && !(Platform as { isPad?: boolean }).isPad;

/**
 * The five main buttons (issue #181): Studio (arrangement and mixer), Library, Create (+, the centre button: opens the create sheet),
 * Packs (sample pack shop and my packs) and Community (chats, shared samples, friends). Settings is the avatar at the top right.
 * Session stays reachable through the Studio view switch where `FEATURES.session` is on; it is not a main button.
 */
export type Tab = 'arrange' | 'library' | 'create' | 'packs' | 'community';
export const TABS: Tab[] = ['arrange', 'library', 'create', 'packs', 'community'];

/** German label under the icon, and the accessibility label. */
export const TAB_CAPTION: Record<Tab, string> = { arrange: 'Studio', library: 'Library', create: 'Erstellen', packs: 'Packs', community: 'Community' };
export const TAB_LABEL: Record<Tab, string> = { arrange: 'Studio (Arrangement und Mixer)', library: 'Sample-Library', create: 'Erstellen', packs: 'Sample-Packs', community: 'Community' };

/** The route of a tab (arrange is the index route). */
export const tabPath = (tab: Tab): string => (tab === 'arrange' ? '/' : `/${tab}`);
export const tabOfPath = (path: string): Tab => (TABS.find((t) => t !== 'arrange' && path === `/${t}`) ?? 'arrange');

/** The tab the app state calls for; null while some other panel (a sheet opened from inside a tab) is open: the tab then stays where it is. The mixer and the session grid belong to Studio. */
export function tabOfState(st: Pick<AppState, 'panel' | 'view'>): Tab | null {
  if (st.panel === 'library') return 'library';
  if (st.panel === 'create') return 'create';
  if (st.panel === 'packs') return 'packs';
  if (st.panel === 'community') return 'community';
  if (st.panel === 'mixer') return 'arrange';
  if (st.panel !== 'none') return null;
  return 'arrange';
}

/** What a tab press changes in the app state. */
export function stateForTab(tab: Tab): Partial<Pick<AppState, 'panel' | 'view'>> {
  switch (tab) {
    case 'arrange':
      return { panel: 'none' };
    case 'library':
      return { panel: 'library' };
    case 'create':
      return { panel: 'create' };
    case 'packs':
      return { panel: 'packs' };
    case 'community':
      return { panel: 'community' };
  }
}

/** Tabs that are a page of their own (nothing of the arrangement behind them) on a phone. Create is a sheet over Studio. */
export const PAGE_TABS: Tab[] = ['library', 'packs', 'community'];

/** The system tab bar floats over the screen without reporting its height as a safe-area inset: screens keep this much room under their lowest controls (about the bar's height above the home indicator). */
export const TAB_BAR_EXTRA = NATIVE_TABS ? 56 : 0;
