import { stateForTab, tabOfPath, tabOfState, tabPath, TABS } from './nativeTabs';

describe('native tabs', () => {
  it('maps every tab to a state that maps back to the same tab', () => {
    for (const tab of TABS) {
      const st = { panel: 'none' as const, view: 'arrange' as const, ...stateForTab(tab) };
      expect(tabOfState(st)).toBe(tab);
    }
  });
  it('keeps the tab while another sheet is open, and follows the view once panels are closed', () => {
    expect(tabOfState({ panel: 'track', view: 'arrange' })).toBeNull();
    expect(tabOfState({ panel: 'none', view: 'session' })).toBe('session');
    expect(tabOfState({ panel: 'none', view: 'arrange' })).toBe('arrange');
  });
  it('round-trips paths', () => {
    for (const tab of TABS) expect(tabOfPath(tabPath(tab))).toBe(tab);
    expect(tabOfPath('/unknown')).toBe('arrange');
  });
});
