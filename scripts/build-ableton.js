// Builds the LOOPVX Max for Live devices (AI Vocals, AI Arranger) from ableton/src into public/ableton/LOOPVX-Ableton.zip,
// served by the web app (Optionen → Ableton-Plugins …). Runs from scripts/copy-web-assets.js (npm install and the Vercel build).
// A .amxd is a small binary header plus the patcher as JSON (format as Live/Max write it: "ampf", the device type, "meta", "ptch").
// Max finds the scripts in the device's own folder, so the patch names them by file name only.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'ableton', 'src');
const FOLDER = 'LOOPVX Ableton';
const LIME = [0.776, 1, 0.239, 1];
const DIM = [0.62, 0.62, 0.66, 1];

/** A patcher builder: boxes, wires and the Live parameter attributes, as in Max's own JSON. */
function patch() {
  const boxes = [];
  const lines = [];
  const p = {
    obj(id, text, rect, ins = 1, outs = 1, cls = 'newobj', pres = null, extra = {}) {
      const b = { id, maxclass: cls, numinlets: ins, numoutlets: outs, patching_rect: rect };
      if (text !== null) b.text = text;
      if (pres) {
        b.presentation = 1;
        b.presentation_rect = pres;
      }
      Object.assign(b, extra);
      boxes.push({ box: b });
      return id;
    },
    wire(src, dst, so = 0, di = 0) {
      lines.push({ patchline: { source: [src, so], destination: [dst, di] } });
    },
    msg(id, text, rect) {
      return p.obj(id, null, rect, 2, 1, 'message', null, { text });
    },
    comment(id, text, pres, extra = {}) {
      return p.obj(id, null, [pres[0] + 900, pres[1] + 600, pres[2], pres[3]], 1, 0, 'comment', pres, Object.assign({ text, fontsize: 10 }, extra));
    },
    boxes,
    lines,
  };
  return p;
}

function param(longname, shortname, ptype, extra) {
  return { saved_attribute_attributes: { valueof: Object.assign({ parameter_longname: longname, parameter_shortname: shortname, parameter_type: ptype }, extra) }, parameter_enable: 1, varname: longname };
}

/** Pieces both devices share: audio passes through, node.script, js, the plugin key field and the status line. */
function common(p, width, area = width) {
  p.obj('plugin', 'plugin~', [20, 20, 60, 22], 2, 2);
  p.obj('plugout', 'plugout~', [20, 560, 60, 22], 2, 0);
  p.wire('plugin', 'plugout', 0, 0);
  p.wire('plugin', 'plugout', 1, 1);

  p.obj('node', 'node.script loopvx-net.js @autostart 1 @watch 0', [20, 200, 330, 22], 1, 2);
  p.obj('nroute', 'route ready status place layout keyset promptset lyricsset arrpromptset tplmenu tplscan tplensure', [20, 240, 700, 22], 1, 12);
  p.obj('js', 'js loopvx-live.js', [620, 200, 120, 22], 1, 1);
  p.obj('defer', 'deferlow', [620, 170, 60, 22], 1, 1);
  p.wire('defer', 'js');
  p.obj('jroute', 'route vocal arrange status done capture tplctx', [620, 240, 300, 22], 1, 7);
  p.wire('node', 'nroute');
  p.wire('js', 'jroute');
  p.obj('pvocal', 'prepend vocal', [620, 280, 90, 22]);
  p.obj('parrange', 'prepend arrange', [720, 280, 100, 22]);
  p.obj('pdone', 'prepend done', [830, 280, 80, 22]);
  p.wire('jroute', 'pvocal', 0);
  p.wire('pvocal', 'node');
  p.wire('jroute', 'parrange', 1);
  p.wire('parrange', 'node');
  p.wire('jroute', 'pdone', 3);
  p.wire('pdone', 'node');
  p.obj('pcapture', 'prepend capture', [920, 280, 100, 22]);
  p.obj('ptplctx', 'prepend tplctx', [1030, 280, 90, 22]);
  p.wire('jroute', 'pcapture', 4);
  p.wire('pcapture', 'node');
  p.wire('jroute', 'ptplctx', 5);
  p.wire('ptplctx', 'node');

  // status line (from node and from js)
  p.obj('pstatus', 'prepend set', [140, 280, 70, 22]);
  p.wire('nroute', 'pstatus', 1);
  p.wire('jroute', 'pstatus', 2);
  p.comment('status', 'Startet …', [area - 214, 70, 206, 70], { textcolor: DIM, linecount: 5 });
  p.wire('pstatus', 'status');

  // plugin key
  p.comment('keylabel', 'Plugin-Schlüssel', [8, 148, 80, 16], { textcolor: DIM });
  p.obj('keyfield', null, [300, 420, 260, 18], 1, 4, 'textedit', [88, 148, width - 160, 16], { keymode: 0, fontsize: 9, wordwrap: 0, outputmode: 1 });
  p.obj('keysave', null, [570, 420, 60, 18], 1, 2, 'live.text', [width - 68, 147, 60, 18], Object.assign({ text: 'Speichern', texton: 'Speichern', mode: 0 }, param('Key', 'Key', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  p.obj('keybang', 't b', [570, 445, 30, 22]);
  p.obj('pkey', 'prepend key', [300, 470, 80, 22]);
  p.wire('keysave', 'keybang');
  p.wire('keybang', 'keyfield');
  p.wire('keyfield', 'pkey');
  p.wire('pkey', 'node');
  p.obj('pkeyset', 'prepend set', [300, 395, 70, 22]);
  p.wire('nroute', 'pkeyset', 4);
  p.wire('pkeyset', 'keyfield');

  // node is up: ask for the saved texts (and re-send the Live parameters, which were output before node listened)
  p.obj('readyt', 't b b b', [20, 280, 60, 22], 1, 3);
  p.wire('nroute', 'readyt', 0);
  p.msg('hello', 'hello', [20, 310, 40, 22]);
  p.wire('readyt', 'hello', 2);
  p.wire('hello', 'node');
}

function vocalsDevice() {
  const W = 520;
  const p = patch();
  common(p, W);
  p.comment('title', 'LOOPVX AI VOCALS', [8, 2, 200, 16], { textcolor: LIME, fontface: 1 });
  p.comment('lstyle', 'Stil', [8, 20, 40, 14], { textcolor: DIM });
  p.obj('prompt', null, [300, 300, 260, 40], 1, 4, 'textedit', [8, 34, 290, 40], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.comment('ltext', 'Text (optional, Zeilen mit Return)', [8, 76, 200, 14], { textcolor: DIM });
  p.obj('lyrics', null, [300, 350, 260, 50], 1, 4, 'textedit', [8, 90, 290, 54], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.obj('pprompt', 'prepend prompt', [300, 520, 100, 22]);
  p.obj('plyrics', 'prepend lyrics', [410, 520, 100, 22]);
  p.wire('prompt', 'pprompt');
  p.wire('pprompt', 'node');
  p.wire('lyrics', 'plyrics');
  p.wire('plyrics', 'node');
  p.obj('ppromptset', 'prepend set', [300, 280, 70, 22]);
  p.obj('plyricsset', 'prepend set', [380, 280, 70, 22]);
  p.wire('nroute', 'ppromptset', 5);
  p.wire('ppromptset', 'prompt');
  p.wire('nroute', 'plyricsset', 6);
  p.wire('plyricsset', 'lyrics');

  // length and "only vocals" are Live parameters (saved with the set)
  p.obj('bars', null, [700, 420, 160, 18], 1, 3, 'live.tab', [306, 22, 206, 18], Object.assign({ num_lines_patching: 1, num_lines_presentation: 1 }, param('Takte', 'Takte', 2, { parameter_enum: ['4 Takte', '8', '16', '32'], parameter_mmax: 3, parameter_initial: [1], parameter_initial_enable: 1 })));
  p.obj('pbars', 'prepend bars', [700, 445, 80, 22]);
  p.wire('bars', 'pbars');
  p.wire('pbars', 'node');
  p.obj('vonly', null, [700, 480, 80, 18], 1, 2, 'live.text', [306, 44, 90, 18], Object.assign({ text: 'Nur Vocals', texton: 'Nur Vocals', mode: 1 }, param('Nur Vocals', 'NurVoc', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_initial: [1], parameter_initial_enable: 1 })));
  p.obj('vhold', 'i', [790, 480, 30, 22], 2, 1);
  p.obj('pvonly', 'prepend vocalsonly', [700, 505, 120, 22]);
  p.wire('vonly', 'vhold');
  p.wire('vhold', 'pvonly');
  p.wire('pvonly', 'node');
  p.wire('readyt', 'bars', 1);
  p.wire('readyt', 'vhold', 0);

  // Generieren: the texts first, then the Live context (js), which goes on to node
  p.obj('go', null, [700, 540, 100, 22], 1, 2, 'live.text', [402, 42, 110, 22], Object.assign({ text: 'Generieren', texton: 'Generieren', mode: 0 }, param('Generieren', 'Gen', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  p.obj('got', 't b b b', [700, 570, 60, 22], 1, 3);
  p.msg('vocalmsg', 'vocal', [700, 600, 40, 22]);
  p.wire('go', 'got');
  p.wire('got', 'lyrics', 2);
  p.wire('got', 'prompt', 1);
  p.wire('got', 'vocalmsg', 0);
  p.wire('vocalmsg', 'defer');
  p.obj('pplace', 'prepend place', [460, 280, 90, 22]);
  p.wire('nroute', 'pplace', 2);
  p.wire('pplace', 'defer');
  return finish(p, W);
}

function arrangerDevice() {
  const W = 700;
  const A = 470; // the arranger's own area; the templates column sits right of it
  const p = patch();
  common(p, W, A);
  p.comment('title', 'LOOPVX AI ARRANGER', [8, 2, 200, 16], { textcolor: LIME, fontface: 1 });
  p.comment('lhow', 'Pro Spur einen Loop in die Session legen (ausgewählte Szene zuerst). Gemini plant den Aufbau, das Gerät kopiert die Loops ins Arrangement hinter das, was schon dort liegt.', [8, 20, A - 16, 28], { textcolor: DIM, linecount: 2, fontsize: 9 });
  p.comment('lwish', 'Wunsch (optional)', [8, 50, 120, 14], { textcolor: DIM });
  p.obj('arrprompt', null, [300, 300, 220, 60], 1, 4, 'textedit', [8, 64, A - 230, 78], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.obj('parrprompt', 'prepend arrprompt', [300, 520, 120, 22]);
  p.wire('arrprompt', 'parrprompt');
  p.wire('parrprompt', 'node');
  p.obj('parrset', 'prepend set', [300, 280, 70, 22]);
  p.wire('nroute', 'parrset', 7);
  p.wire('parrset', 'arrprompt');

  p.obj('go', null, [700, 540, 100, 22], 1, 2, 'live.text', [A - 214, 48, 206, 20], Object.assign({ text: 'Arrangieren', texton: 'Arrangieren', mode: 0 }, param('Arrangieren', 'Arr', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  p.obj('got', 't b b', [700, 570, 50, 22], 1, 2);
  p.msg('arrmsg', 'arrange', [700, 600, 50, 22]);
  p.wire('go', 'got');
  p.wire('got', 'arrprompt', 1);
  p.wire('got', 'arrmsg', 0);
  p.wire('arrmsg', 'defer');
  p.obj('playout', 'prepend layout', [460, 280, 90, 22]);
  p.wire('nroute', 'playout', 3);
  p.wire('playout', 'defer');

  // Aufbau-Vorlagen: up to 20 saved arrangements to build new sets from
  const X = A + 8;
  const CW = W - X - 8;
  p.obj('tplbg', null, [1100, 600, 100, 100], 1, 0, 'panel', [X - 4, 18, CW + 8, 126], { bgcolor: [0.15, 0.15, 0.17, 1], bgfillcolor_type: 'color', bgfillcolor_color: [0.15, 0.15, 0.17, 1], border: 0, rounded: 4 });
  p.comment('ltpl', 'Aufbau-Vorlagen (bis 20)', [X, 20, CW, 14], { textcolor: LIME });
  p.obj('tplmenu', null, [1100, 420, 200, 18], 1, 3, 'umenu', [X, 36, CW, 18], { fontsize: 10, items: ['(noch keine Vorlage)'] });
  p.obj('ptplsel', 'prepend tplsel', [1100, 445, 90, 22]);
  p.wire('tplmenu', 'ptplsel', 0);
  p.wire('ptplsel', 'node');
  p.wire('nroute', 'tplmenu', 8);
  p.comment('ltplname', 'Name', [X, 58, 32, 16], { textcolor: DIM });
  p.obj('tplname', null, [1100, 480, 160, 18], 1, 4, 'textedit', [X + 34, 58, CW - 34, 16], { keymode: 0, fontsize: 10, wordwrap: 0, outputmode: 1 });
  p.obj('ptplname', 'prepend tplname', [1100, 505, 100, 22]);
  p.wire('tplname', 'ptplname');
  p.wire('ptplname', 'node');
  const button = (id, label, pres, y) => {
    p.obj(id, null, [1300, y, 120, 20], 1, 2, 'live.text', pres, Object.assign({ text: label, texton: label, mode: 0 }, param(label, label.slice(0, 8), 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  };
  button('tplsave', 'Als Vorlage speichern', [X, 78, CW, 18], 420);
  p.obj('tplsavet', 't b b', [1300, 445, 40, 22], 1, 2);
  p.msg('capturemsg', 'capture', [1300, 470, 50, 22]);
  p.wire('tplsave', 'tplsavet');
  p.wire('tplsavet', 'tplname', 1);
  p.wire('tplsavet', 'capturemsg', 0);
  p.wire('capturemsg', 'defer');
  button('tplbuild', 'Mit Vorlage bauen', [X, 100, CW, 20], 520);
  p.msg('tplapplymsg', 'tplapply', [1300, 545, 60, 22]);
  p.wire('tplbuild', 'tplapplymsg');
  p.wire('tplapplymsg', 'node');
  button('tpldel', 'Vorlage löschen', [X, 124, CW, 16], 600);
  p.msg('tpldelmsg', 'tpldelete', [1300, 625, 60, 22]);
  p.wire('tpldel', 'tpldelmsg');
  p.wire('tpldelmsg', 'node');
  // the Live side: scan, create missing tracks
  p.obj('ptplscan', 't b', [560, 310, 30, 22]);
  p.msg('tplscanmsg', 'tplscan', [560, 335, 50, 22]);
  p.wire('nroute', 'ptplscan', 9);
  p.wire('ptplscan', 'tplscanmsg');
  p.wire('tplscanmsg', 'defer');
  p.obj('pensure', 'prepend ensure', [620, 310, 90, 22]);
  p.wire('nroute', 'pensure', 10);
  p.wire('pensure', 'defer');
  return finish(p, W);
}

function finish(p, width) {
  return {
    patcher: {
      fileversion: 1,
      classnamespace: 'box',
      appversion: { major: 9, minor: 1, revision: 5, architecture: 'x64', modernui: 1 },
      rect: [60, 60, 1400, 900],
      openrect: [0, 0, width, 169],
      openinpresentation: 1,
      devicewidth: width,
      default_fontsize: 10,
      default_fontname: 'Arial',
      boxes: p.boxes,
      lines: p.lines,
    },
  };
}

/** The .amxd bytes of a patcher: 'aaaa' = audio effect. */
function amxd(patcher, type = 'aaaa') {
  const data = Buffer.concat([Buffer.from(JSON.stringify(patcher, null, 1), 'utf8'), Buffer.from('\n\0')]);
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  return Buffer.concat([Buffer.from('ampf'), u32(4), Buffer.from(type), Buffer.from('meta'), u32(4), u32(0), Buffer.from('ptch'), u32(data.length), data]);
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 2026-01-01 as a DOS date (the files' date in the ZIP). */
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** A ZIP without compression (UTF-8 names), enough for a handful of small files. */
function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, e.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(DOS_DATE, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(e.data.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

const README = `LOOPVX für Ableton Live (Max for Live)
=====================================

Zwei Geräte für Live 12 Suite (Max for Live), Mac:

  LOOPVX AI Vocals    erzeugt Vocals mit ElevenLabs und legt sie als Audio-Clip auf die Spur,
                      auf der das Gerät liegt (an die Abspielposition, Arrangement).
  LOOPVX AI Arranger  Gemini plant den Aufbau (Intro, Build-up, Drops, Break, Outro) und das
                      Gerät kopiert deine Session-Loops ins Arrangement, mit Locators.

Einrichten
----------
1. Den ganzen Ordner "LOOPVX Ableton" an einen festen Ort legen, am besten in deine
   User Library: Musik/Ableton/User Library/Presets/Audio Effects/Max Audio Effect/
   Die .js-Dateien müssen neben den .amxd-Dateien bleiben.
2. In der LOOPVX-App (loopvx-native.vercel.app): Optionen → "Ableton-Plugins …" →
   "Schlüssel erstellen" und den Schlüssel kopieren (lvx_…).
3. In Live ein Gerät auf eine Audiospur ziehen, den Schlüssel unten ins Feld einfügen und
   "Speichern" drücken. Der Schlüssel gilt für beide Geräte (gespeichert in
   ~/Library/Application Support/LOOPVX/ableton.json).

AI Vocals
---------
Gerät auf eine Audiospur legen, "Stil" beschreiben (z. B. dunkle Frauenstimme, Rave-Hook,
hallig), optional den Text, Länge wählen, "Generieren". Tempo und Tonart nimmt das Gerät
aus deinem Live-Set. Nach bis zu 2 Minuten liegt der Vocal an der Abspielposition (auf den
Takt gerundet). Die Dateien landen in Musik/LOOPVX/AI Vocals. Es zählen deine
ElevenLabs-Credits wie in der App.

AI Arranger
-----------
Pro Spur einen Loop in die Session legen (in die ausgewählte Szene; sonst nimmt das Gerät
den ersten Clip der Spur). Spuren benennen wie sie klingen: Kick, Top Loop, Hats,
Percussion, Bass/Rumble, Synth/Lead, Pad, Vocals, FX/Impact. Optional einen Wunsch eintippen
("langer Break, zwei Drops, 128 Takte"), "Arrangieren". Das Gerät legt das Arrangement
hinter das, was schon im Arrangement liegt, und setzt Locators. Rückgängig mit Cmd+Z.
Effekt-Spuren (FX, Impact, Riser) mit einem kurzen Clip landen auf jedem Drop.

Aufbau-Vorlagen (bis zu 20)
---------------------------
Rechts im AI Arranger. Ein fertiges Projekt öffnen, einen Namen eintippen und
"Als Vorlage speichern": das Gerät merkt sich deine Spuren (Name, Audio/MIDI, Farbe), die
Abschnitte (deine Locators; ohne Locators erkennt es sie selbst) und auf den Takt genau, wann
welche Spur spielt. Gleicher Name = die Vorlage wird ersetzt; ab 21 fällt die älteste raus.
Neues Projekt: AI Arranger drauf, Vorlage im Menü wählen, "Mit Vorlage bauen": die
fehlenden Spuren werden angelegt und die Locators gesetzt. Dann pro Spur einen Loop in die
Session legen und noch einmal "Mit Vorlage bauen": die Loops landen genau in den Takten wie
in der Vorlage (Spuren mit gleichem Namen, sonst gleicher Rolle, z. B. Hats = Top Loop).
Instrumente, Effekte und Mixer kann ein Max-for-Live-Gerät nicht kopieren: dafür in Live
Datei → "Live-Set als Vorlage speichern" benutzen, beides zusammen geht gut.
Vorlagen brauchen weder Internet noch Plugin-Schlüssel: Speichern, Bauen und Löschen laufen nur
auf deinem Mac. Gespeichert in ~/Library/Application Support/LOOPVX/ableton.json.
(Ohne Internet nimmt auch "Arrangieren" einen Standard-Aufbau statt Gemini.)

Wenn etwas nicht geht
---------------------
Die Statuszeile im Gerät sagt, was fehlt. Mehr steht im Max-Fenster (Gerät öffnen, Fenster →
Max Console). Die Geräte brauchen Internet und Live 12 (Audio-Clips per Max for Live gibt es
erst ab Live 12).
`;

function build(outDir = path.join(ROOT, 'public', 'ableton')) {
  const read = (f) => fs.readFileSync(path.join(SRC, f));
  const files = [
    { name: `${FOLDER}/LOOPVX AI Vocals.amxd`, data: amxd(vocalsDevice()) },
    { name: `${FOLDER}/LOOPVX AI Arranger.amxd`, data: amxd(arrangerDevice()) },
    { name: `${FOLDER}/loopvx-net.js`, data: read('loopvx-net.js') },
    { name: `${FOLDER}/loopvx-layout.js`, data: read('loopvx-layout.js') },
    { name: `${FOLDER}/loopvx-live.js`, data: read('loopvx-live.js') },
    { name: `${FOLDER}/LIES MICH.txt`, data: Buffer.from(README, 'utf8') },
  ];
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'LOOPVX-Ableton.zip');
  fs.writeFileSync(out, zip(files));
  return { out, files };
}

module.exports = { build, amxd, zip, crc32, vocalsDevice, arrangerDevice };

if (require.main === module) {
  const { out } = build();
  console.log('wrote', out);
}
