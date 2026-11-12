import { engine } from '../audio/engine';
import { stateForTab, type Tab } from './nativeTabs';
import { getState, setState } from './store';

/** A tab was chosen (system tab bar or the in-app bar): set the view or panel it stands for. */
export function applyTab(tab: Tab) {
  const next = stateForTab(tab);
  if (next.view && next.view !== getState().view) {
    engine.stop();
    setState({ armedSampleId: null });
  }
  setState(next);
}
