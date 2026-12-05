// LOOPVX Session Notes (Max for Live, classic [js], ES5): the data model and all glue of the device. No audio, no polling, no timers
// that run by themselves: everything happens when the user touches a widget, a project is opened or Live's tempo changes.
//
// One model (5 categories x 8 rows: a task text and a checkbox, plus project info, skin and mode) and two views of it:
//   compact  = the device in Live's device chain (objects named c*),
//   expanded = the big floating window, the subpatcher [p SESSION NOTES] (objects named e*).
// Both views are only widgets: this script owns the data, writes it into both and into [pattr] (a Blob parameter, so Live saves it with
// the project). Colours of the six skins live here and are sent to the widgets as attribute messages (no images).
//
// Messages in:   task <view> <c> <r> ...   a task field was committed (Enter / Tab)      check <view> <c> <r> <0|1>
//                info <field> ...          project / key / genre / date (expanded)       skin <n>
//                btn <name>                expand | compact | checks | tasks | info      restore <symbol>  (from [pattr])
//                init                      from [live.thisdevice]: the device is ready
// Outlets:       0 = the state as one symbol (to [pattr]),  1 = 'open' / 'close' (to [pcontrol] of the window)
inlets = 1;
outlets = 2;

var CATS = ['DRUMS', 'BASS', 'SYNTHS', 'VOCALS', 'FX'];
var ROWS = 8;
var MAX_TASK = 2000; // a guard for the project file, a task is never cut silently below this
var EXAMPLES = [
  ['Kick', 'Clap', 'Snare', 'Closed Hat', 'Open Hat', 'Percussion', 'Ride', 'Drum Bus'],
  ['Sub', 'Rumble', 'Reese', 'Mid Bass', 'Acid', 'Bass Bus', 'Sidechain', 'Mono Check'],
  ['Lead', 'Screech', 'Stab', 'Pad', 'Arp', 'Chords', 'Pluck', 'Synth Bus'],
  ['Lead Vox', 'Hook', 'Chops', 'Adlibs', 'Harmony', 'Vocal FX', 'De-Ess', 'Vocal Bus'],
  ['Impact', 'Riser', 'Downlifter', 'Sweep', 'Crash', 'Noise', 'Reverse', 'FX Bus']
];

function hex(h) {
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, 1];
}
var LIME = '#c6ff3d';
var INK = '#0d0d0f';

// The six skins, one shared set of roles (Karl's LOOPVX lime instead of the reference's purple; Titanium keeps a cool blue).
//   bg1/bg2 gradient behind everything, card = a column, line = card border, text/dim = task text (open / done), edit = the text field,
//   sep = row separator, accent = the category chip, ink = text on the accent, box = checkbox, check = its tick, btn/btnText = buttons.
var SKINS = [
  { name: 'CHROME LIME', bg1: '#e3e6ea', bg2: '#9ba0a9', card: '#eceef1', line: '#2a2d32', text: '#0d0d0f', dim: '#80848c', edit: '#f6f7f9', sep: '#7d828a', accent: LIME, ink: INK, box: '#f6f7f9', check: '#0d0d0f', btn: '#0d0d0f', btnText: LIME },
  { name: 'DARK CHROME', bg1: '#44474d', bg2: '#0c0d0f', card: '#15161a', line: '#7a7e86', text: '#e3e6ea', dim: '#6c7078', edit: '#202125', sep: '#4a4d54', accent: LIME, ink: INK, box: '#202125', check: LIME, btn: LIME, btnText: INK },
  { name: 'BLACKOUT', bg1: '#0b0b0c', bg2: '#040405', card: '#101012', line: '#4d6a17', text: '#ffffff', dim: '#5b5b63', edit: '#16161a', sep: '#26262b', accent: LIME, ink: INK, box: '#16161a', check: LIME, btn: LIME, btnText: INK },
  { name: 'TITANIUM', bg1: '#cdd2da', bg2: '#7b838d', card: '#e1e5ea', line: '#2b3139', text: '#1a1e24', dim: '#7a828d', edit: '#f0f2f5', sep: '#76808b', accent: '#5cb8f0', ink: INK, box: '#f0f2f5', check: '#1a1e24', btn: '#1a1e24', btnText: '#5cb8f0' },
  { name: 'LIME CYBER', bg1: '#1d3009', bg2: '#050802', card: '#0a1105', line: LIME, text: '#e8ffb0', dim: '#5f7a2a', edit: '#0f1a08', sep: '#2f4a12', accent: LIME, ink: INK, box: '#0f1a08', check: LIME, btn: LIME, btnText: INK },
  { name: 'PURE SILVER', bg1: '#f3f4f6', bg2: '#b9bec5', card: '#f8f9fa', line: '#1a1a1c', text: '#0d0d0f', dim: '#868a92', edit: '#ffffff', sep: '#a0a5ad', accent: LIME, ink: INK, box: '#ffffff', check: '#0d0d0f', btn: '#0d0d0f', btnText: LIME }
];
for (var si = 0; si < SKINS.length; si++) {
  for (var key in SKINS[si]) {
    if (key !== 'name') SKINS[si][key] = hex(SKINS[si][key]);
  }
}

// ---------- the model ----------

function today() {
  var d = new Date();
  function p(n) {
    return (n < 10 ? '0' : '') + n;
  }
  return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear();
}

function fresh() {
  var t = [];
  var d = [];
  for (var c = 0; c < CATS.length; c++) {
    for (var r = 0; r < ROWS; r++) {
      t.push(EXAMPLES[c][r]);
      d.push(0);
    }
  }
  return { v: 1, t: t, d: d, i: { project: '', key: '', genre: '', date: today() }, skin: 0, mode: 0 };
}

function str(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

/** Whatever was stored, as a valid model: 40 tasks, 40 flags, strings and small integers only. */
function clean(raw) {
  var s = fresh();
  if (!raw || typeof raw !== 'object') return s;
  var i;
  if (raw.t && raw.t.length === CATS.length * ROWS) {
    for (i = 0; i < raw.t.length; i++) s.t[i] = str(raw.t[i], MAX_TASK);
  }
  if (raw.d && raw.d.length === CATS.length * ROWS) {
    for (i = 0; i < raw.d.length; i++) s.d[i] = raw.d[i] === 1 || raw.d[i] === true ? 1 : 0;
  }
  var info = raw.i || {};
  s.i.project = str(info.project, 120);
  s.i.key = str(info.key, 40);
  s.i.genre = str(info.genre, 60);
  s.i.date = str(info.date, 20) || today();
  s.skin = raw.skin >= 0 && raw.skin < SKINS.length ? Math.floor(raw.skin) : 0;
  s.mode = raw.mode === 1 ? 1 : 0;
  return s;
}

/** One symbol without spaces or quotes, so [pattr] can keep it as it is. */
function encode(s) {
  return encodeURIComponent(JSON.stringify(s));
}

function decode(sym) {
  try {
    return clean(JSON.parse(decodeURIComponent(String(sym))));
  } catch (e) {
    return null;
  }
}

function progress(s) {
  var done = 0;
  var total = 0;
  for (var i = 0; i < s.t.length; i++) {
    if (!s.t[i].replace(/\s+/g, '')) continue;
    total++;
    if (s.d[i]) done++;
  }
  return { done: done, total: total };
}

var state = fresh();
var ready = false;
var bpm = 0;
var pending = ''; // a reset waiting for its second click
var pendingTask = null;
var lastBtn = { name: '', at: 0 };

// ---------- widgets ----------

var self = this;
var win = null;

function patcherOf(v) {
  if (!v) return self.patcher;
  if (!win) {
    var box = self.patcher.getnamed('win');
    win = box ? box.subpatcher() : null;
  }
  return win;
}

/** The widget `name` of a view (0 = the device, 1 = the window), or null while it does not exist yet. */
function obj(v, name) {
  var p = patcherOf(v);
  return p ? p.getnamed(name) : null;
}

function nm(v, kind, c, r) {
  return (v ? 'e' : 'c') + kind + (c === undefined ? '' : '_' + c) + (r === undefined ? '' : '_' + r);
}

function put(o, attr, col) {
  if (o) o.message(attr, col[0], col[1], col[2], col[3]);
}

function gradient(o, a, b) {
  if (!o) return;
  o.message('bgfillcolor_type', 'gradient');
  put(o, 'bgfillcolor_color1', a);
  put(o, 'bgfillcolor_color2', b);
  o.message('bgfillcolor_angle', 270);
}

function solid(o, col) {
  if (!o) return;
  o.message('bgfillcolor_type', 'color');
  put(o, 'bgfillcolor_color', col);
}

function setText(o, text) {
  if (!o) return;
  if (text) o.message('set', text);
  else o.message('clear');
}

/** The text a textedit holds right now: its own 'text' attribute (the output message may or may not be led by the word "text"). */
function readField(o, fallback) {
  var got = o ? o.getattr('text') : null;
  if (got !== null && got !== undefined) {
    return (typeof got === 'string' ? got : Array.prototype.join.call(got, ' ')).replace(/^"|"$/g, '');
  }
  var a = fallback.slice(0);
  if (a[0] === 'text') a.shift();
  return a.join(' ');
}

function taskAt(c, r) {
  return state.t[c * ROWS + r];
}

function paintTask(v, c, r) {
  var sk = SKINS[state.skin];
  var t = obj(v, nm(v, 't', c, r));
  put(t, 'textcolor', state.d[c * ROWS + r] ? sk.dim : sk.text);
}

function showTask(v, c, r) {
  var t = obj(v, nm(v, 't', c, r));
  var text = taskAt(c, r);
  setText(t, text);
  if (t) t.message('hint', text || CATS[c] + ' ' + (r + 1));
  var k = obj(v, nm(v, 'k', c, r));
  if (k) k.message('set', state.d[c * ROWS + r]);
  paintTask(v, c, r);
}

function showProgress() {
  var p = progress(state);
  var label = p.done + ' / ' + p.total;
  setText(obj(0, 'c_prog'), label);
  setText(obj(1, 'e_prog'), label);
}

function showBpm() {
  var value = bpm ? String(Math.round(bpm * 100) / 100) : '–';
  setText(obj(0, 'c_bpm'), 'BPM ' + value);
  setText(obj(1, 'e_bpm'), value);
}

function showInfo() {
  setText(obj(1, 'e_i_project'), state.i.project);
  setText(obj(1, 'e_i_key'), state.i.key);
  setText(obj(1, 'e_i_genre'), state.i.genre);
  setText(obj(1, 'e_i_date'), state.i.date);
}

/** Colours of the shared roles for one view. */
function paintView(v) {
  var sk = SKINS[state.skin];
  var P = v ? 'e' : 'c';
  gradient(obj(v, P + 'bg'), sk.bg1, sk.bg2);
  var c;
  var r;
  for (c = 0; c < CATS.length; c++) {
    if (v) {
      var card = obj(v, nm(v, 'card', c)); // only the window has cards
      solid(card, sk.card);
      put(card, 'bordercolor', sk.line);
    }
    solid(obj(v, nm(v, 'q', c)), sk.accent);
    put(obj(v, nm(v, 'h', c)), 'textcolor', sk.text);
    for (r = 0; r < ROWS; r++) {
      var t = obj(v, nm(v, 't', c, r));
      put(t, 'bgcolor', sk.edit);
      put(obj(v, nm(v, 'k', c, r)), 'bgcolor', sk.box);
      put(obj(v, nm(v, 'k', c, r)), 'checkedcolor', sk.check);
      solid(obj(v, nm(v, 's', c, r)), sk.sep);
      paintTask(v, c, r);
    }
  }
  var texts = v ? ['e_title', 'e_sub', 'e_logo', 'e_logo2', 'e_bpm', 'e_prog', 'e_l_project', 'e_l_bpm', 'e_l_key', 'e_l_genre', 'e_l_date', 'e_l_skin', 'e_hint'] : ['c_bpm', 'c_prog', 'c_brand'];
  for (var i = 0; i < texts.length; i++) put(obj(v, texts[i]), 'textcolor', sk.text);
  var buttons = v ? ['e_b_compact', 'e_b_checks', 'e_b_tasks', 'e_b_info'] : ['c_b_expand'];
  for (i = 0; i < buttons.length; i++) {
    var b = obj(v, buttons[i]);
    put(b, 'bgcolor', sk.btn);
    put(b, 'textcolor', sk.btnText);
  }
  if (v) {
    var fields = ['e_i_project', 'e_i_key', 'e_i_genre', 'e_i_date'];
    for (i = 0; i < fields.length; i++) {
      put(obj(1, fields[i]), 'bgcolor', sk.edit);
      put(obj(1, fields[i]), 'textcolor', sk.text);
    }
    var menu = obj(1, 'e_skin');
    put(menu, 'bgcolor', sk.edit);
    put(menu, 'textcolor', sk.text);
    solid(obj(1, 'e_stripe'), sk.accent);
  } else {
    solid(obj(0, 'c_stripe'), sk.accent);
  }
}

function refreshAll() {
  for (var v = 0; v < 2; v++) {
    for (var c = 0; c < CATS.length; c++) {
      for (var r = 0; r < ROWS; r++) showTask(v, c, r);
    }
  }
  showInfo();
  showProgress();
  showBpm();
  paintView(0);
  paintView(1);
  var menu = obj(1, 'e_skin');
  if (menu) menu.message('set', state.skin);
}

/** The state goes to [pattr] (and so into the Live set). Only after a real change. */
function save() {
  outlet(0, encode(state));
}

// ---------- messages from the widgets ----------

function argsFrom(list, from) {
  var a = [];
  for (var i = from; i < list.length; i++) a.push(String(list[i]));
  return a;
}

/** task <view> <c> <r> ... */
function task(v, c, r) {
  c = Math.floor(Number(c));
  r = Math.floor(Number(r));
  if (!(c >= 0 && c < CATS.length && r >= 0 && r < ROWS)) return;
  var text = readField(obj(v ? 1 : 0, nm(v ? 1 : 0, 't', c, r)), argsFrom(arguments, 3)).replace(/^\s+|\s+$/g, '').slice(0, MAX_TASK);
  if (text === taskAt(c, r)) return;
  state.t[c * ROWS + r] = text;
  showTask(v ? 0 : 1, c, r); // the other view
  var me = obj(v ? 1 : 0, nm(v ? 1 : 0, 't', c, r));
  if (me) me.message('hint', text || CATS[c] + ' ' + (r + 1));
  showProgress();
  save();
}

/** check <view> <c> <r> <0|1> */
function check(v, c, r, on) {
  c = Math.floor(Number(c));
  r = Math.floor(Number(r));
  if (!(c >= 0 && c < CATS.length && r >= 0 && r < ROWS)) return;
  var value = Number(on) ? 1 : 0;
  if (state.d[c * ROWS + r] === value) return;
  state.d[c * ROWS + r] = value;
  paintTask(0, c, r);
  paintTask(1, c, r);
  var other = obj(v ? 0 : 1, nm(v ? 0 : 1, 'k', c, r));
  if (other) other.message('set', value);
  showProgress();
  save();
}

/** info <field> ... : the project, key, genre and date fields of the window. */
function info(field) {
  if (!(field === 'project' || field === 'key' || field === 'genre' || field === 'date')) return;
  var text = readField(obj(1, 'e_i_' + field), argsFrom(arguments, 1)).replace(/^\s+|\s+$/g, '');
  var max = field === 'project' ? 120 : field === 'genre' ? 60 : field === 'key' ? 40 : 20;
  text = text.slice(0, max);
  if (field === 'date' && !text) text = today();
  if (text === state.i[field]) return;
  state.i[field] = text;
  showInfo();
  save();
}

function skin(n) {
  n = Math.floor(Number(n));
  if (!(n >= 0 && n < SKINS.length) || n === state.skin) return;
  state.skin = n;
  paintView(0);
  paintView(1);
  save();
}

function openWindow() {
  outlet(1, 'open');
}

function setMode(mode) {
  if (state.mode !== mode) {
    state.mode = mode;
    save();
  }
  outlet(1, mode ? 'open' : 'close');
}

var CONFIRM = { checks: 'e_b_checks', tasks: 'e_b_tasks', info: 'e_b_info' };
var LABEL = { checks: 'ALLE HÄKCHEN LÖSCHEN', tasks: 'ALLE AUFGABEN LÖSCHEN', info: 'INFOS ZURÜCKSETZEN' };

function relabel() {
  for (var k in CONFIRM) {
    var b = obj(1, CONFIRM[k]);
    if (b) b.message('text', pending === k ? 'SICHER? NOCHMAL KLICKEN' : LABEL[k]);
  }
}

function cancelPending() {
  pending = '';
  relabel();
}

function runReset(kind) {
  var i;
  if (kind === 'checks') {
    for (i = 0; i < state.d.length; i++) state.d[i] = 0;
  } else if (kind === 'tasks') {
    for (i = 0; i < state.t.length; i++) state.t[i] = '';
  } else {
    state.i = { project: '', key: '', genre: '', date: today() };
  }
  refreshAll();
  save();
}

/** btn <name>: the buttons. A reset needs a second click within three seconds (Max has no confirm dialog). */
function btn(name) {
  name = String(name);
  var now = new Date().getTime();
  // [textbutton] may send on press and on release: the same button twice within 250 ms is one click
  if (lastBtn.name === name && now - lastBtn.at < 250) return;
  lastBtn = { name: name, at: now };
  if (name === 'expand') return setMode(1);
  if (name === 'compact') return setMode(0);
  if (!CONFIRM[name]) return;
  if (pending === name) {
    cancelPending();
    return runReset(name);
  }
  pending = name;
  relabel();
  if (!pendingTask) pendingTask = new Task(cancelPending, self);
  pendingTask.cancel();
  pendingTask.schedule(3000);
}

/** From [pattr]: the state Live saved with the project (also echoes our own save, which changes nothing). */
function restore(sym) {
  var s = decode(sym);
  if (!s) return;
  if (encode(s) === encode(state)) return;
  state = s;
  refreshAll();
  if (ready && state.mode) openWindow();
}

// ---------- Live ----------

var tempoApi = null;

function onTempo(args) {
  if (args && args[0] === 'tempo' && Number(args[1]) > 0) {
    bpm = Number(args[1]);
    showBpm();
  }
}

/** From [live.thisdevice]: Live is up. The tempo is observed (one callback per change, nothing polls). */
function init() {
  if (ready) return;
  ready = true;
  try {
    tempoApi = new LiveAPI(onTempo, 'live_set');
    tempoApi.property = 'tempo';
  } catch (e) {
    post('LOOPVX Session Notes: kein Tempo von Live (' + e + ')\n');
  }
  refreshAll();
  // nothing is written back here: a state Live restored from the project may still arrive, and defaults must never overwrite it
  if (state.mode) openWindow(); // the window the project was saved with
}

function bang() {
  init();
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CATS: CATS, ROWS: ROWS, SKINS: SKINS, EXAMPLES: EXAMPLES, hex: hex };
}
