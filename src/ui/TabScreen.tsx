import { useEffect } from 'react';
import { router, useIsFocused, usePathname } from 'expo-router';
import { stateForTab, tabOfPath, tabOfState, tabPath, type Tab } from '../lib/nativeTabs';
import { engine } from '../audio/engine';
import { getState, setState, useStore } from '../lib/store';
import { Shell } from './App';

/**
 * One screen of the iPhone's system tab bar. The app itself is one `Shell` driven by the store, so only the focused tab renders
 * it (the others stay empty); a tab press sets the matching state (view or panel), and a state change that belongs to another tab
 * (a sheet closed, the mixer opened by a command) moves the tab bar.
 */
export function TabScreen({ tab }: { tab: Tab }) {
  const focused = useIsFocused();
  const path = usePathname();
  const wanted = useStore((st) => tabOfState(st));

  // Tab pressed: make the state agree with it (a no-op when it already does).
  useEffect(() => {
    if (!focused || tabOfState(getState()) === tab) return;
    if (getState().view !== stateForTab(tab).view && stateForTab(tab).view) {
      engine.stop();
      setState({ armedSampleId: null });
    }
    setState(stateForTab(tab));
  }, [focused, tab]);

  // State changed: move the tab bar when the state belongs to another tab.
  useEffect(() => {
    if (focused && wanted && wanted !== tabOfPath(path)) router.navigate(tabPath(wanted) as never);
  }, [focused, wanted, path]);

  return focused ? <Shell /> : null;
}
