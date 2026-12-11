import { PAGE_TABS, stateForTab, tabOfPath, tabOfState, tabPath, TABS } from './nativeTabs';

describe('main tabs', () => {
  it('has exactly the five buttons in order', () => {
    expect(TABS).toEqual(['arrange', 'library', 'create', 'packs', 'community']);
  });
  it('maps every tab to a state that maps back to the same tab', () => {
    for (const tab of TABS) {
      const st = { panel: 'none' as const, view: 'arrange' as const, ...stateForTab(tab) };
      expect(tabOfState(st)).toBe(tab);
    }
  });
  it('keeps Studio for the mixer, the session grid and no panel; other sheets keep the tab', () => {
    expect(tabOfState({ panel: 'mixer', view: 'arrange' })).toBe('arrange');
    expect(tabOfState({ panel: 'none', view: 'session' })).toBe('arrange');
    expect(tabOfState({ panel: 'track', view: 'arrange' })).toBeNull();
  });
  it('round-trips paths', () => {
    for (const tab of TABS) expect(tabOfPath(tabPath(tab))).toBe(tab);
    expect(tabOfPath('/unknown')).toBe('arrange');
  });
  it('treats Create as a sheet, not a page', () => {
    expect(PAGE_TABS).not.toContain('create');
  });
});
