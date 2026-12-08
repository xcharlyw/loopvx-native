import { Platform } from 'react-native';
import { FEATURES } from './features';
import type { AppState } from './store';

/** iPhones use the system tab bar (UITabBarController, liquid glass); web, Android and iPad keep the in-app layout. */
export const NATIVE_TABS = Platform.OS === 'ios' && !(Platform as { isPad?: boolean }).isPad;

export type Tab = 'arrange' | 'session' | 'mixer' | 'library' | 'community';
export const TABS: Tab[] = (['arrange', 'session', 'mixer', 'library', 'community'] as Tab[]).filter((t) => t !== 'session' || FEATURES.session);

/** The route of a tab (arrange is the index route). */
export const tabPath = (tab: Tab): string => (tab === 'arrange' ? '/' : `/${tab}`);
export const tabOfPath = (path: string): Tab => (TABS.find((t) => t !== 'arrange' && path === `/${t}`) ?? 'arrange');

/** The tab the app state calls for; null while some other panel (a sheet opened from inside a tab) is open: the tab then stays where it is. */
export function tabOfState(st: Pick<AppState, 'panel' | 'view'>): Tab | null {
  if (st.panel === 'mixer') return 'mixer';
  if (st.panel === 'library') return 'library';
  if (st.panel === 'community') return 'community';
  if (st.panel !== 'none') return null;
  return st.view === 'session' ? 'session' : 'arrange';
}

/** What a tab press changes in the app state. */
export function stateForTab(tab: Tab): Partial<Pick<AppState, 'panel' | 'view'>> {
  switch (tab) {
    case 'arrange':
      return { view: 'arrange', panel: 'none' };
    case 'session':
      return { view: 'session', panel: 'none' };
    case 'mixer':
      return { panel: 'mixer' };
    case 'library':
      return { panel: 'library' };
    case 'community':
      return { panel: 'community' };
  }
}

/** The system tab bar floats over the screen without reporting its height as a safe-area inset: screens keep this much room under their lowest controls (about the bar's height above the home indicator). */
export const TAB_BAR_EXTRA = NATIVE_TABS ? 56 : 0;
