import { Activity, useEffect, useRef } from 'react';
import { View } from 'react-native';
import { router, useIsFocused, usePathname } from 'expo-router';
import { C } from '../constants/theme';
import { stateForTab, tabOfPath, tabOfState, tabPath, type Tab } from '../lib/nativeTabs';
import { engine } from '../audio/engine';
import { getState, setState, useStore } from '../lib/store';
import { Shell } from './App';

/**
 * One screen of the iPhone's system tab bar, with its own `Shell` that stays mounted (hidden while another tab is open), so a tab keeps its
 * scroll position and switching never rebuilds anything. The app state is shared: a tab press sets the matching view or panel, and a state
 * change that belongs to another tab (a sheet closed, a command opening the mixer) moves the tab bar.
 */
export function TabScreen({ tab }: { tab: Tab }) {
  const focused = useIsFocused();
  const path = usePathname();
  const wanted = useStore((st) => tabOfState(st));
  const here = useRef({ focused, path });
  here.current = { focused, path };

  // Tab pressed: make the state agree with it (a no-op when it already does).
  useEffect(() => {
    if (!focused || tabOfState(getState()) === tab) return;
    const next = stateForTab(tab);
    if (next.view && next.view !== getState().view) {
      engine.stop();
      setState({ armedSampleId: null });
    }
    setState(next);
  }, [focused, tab]);

  // The state moved to another tab's view or panel: move the tab bar. Only a change of the state counts (reading focus and path from the
  // ref), or the press itself would be undone by the old state before the new one has landed.
  useEffect(() => {
    const { focused: f, path: p } = here.current;
    if (f && wanted && wanted !== tabOfPath(p)) router.navigate(tabPath(wanted) as never);
  }, [wanted]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Activity mode={focused ? 'visible' : 'hidden'}>
        <Shell page={tab} />
      </Activity>
    </View>
  );
}
