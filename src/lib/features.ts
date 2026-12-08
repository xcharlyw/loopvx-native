/**
 * Features hidden for now (Karl, issues #139 / #140: "hide only"). Their code, data and project fields stay,
 * so existing projects keep playing; flip a flag to bring the feature back.
 */
export const FEATURES = {
  /** The Session view (clip grid): no button, tab, menu entry or Tab shortcut while off. */
  session: false,
  /** The oscillator synth: no "Sounds" browser category, no Synth instrument chip or "Synth" melody in Track bauen while off. */
  synths: false,
};
