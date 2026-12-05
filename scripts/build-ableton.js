// Builds the LOOPVX Max for Live devices (LOOPVX Bridge: AI Vocals, AI Arranger, Aufbau-Vorlagen; LOOPVX Session Notes: the checklist) from ableton/src into public/ableton/LOOPVX-Ableton.zip,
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
      if (typeof so === 'string') {
        // a route's outlet by its selector name, so adding a selector can never shift the other wires
        const route = boxes.find((b) => b.box.id === src).box.text.split(' ').slice(1);
        const i = route.indexOf(so);
        if (i < 0) throw new Error(`route ${src} has no selector ${so}`);
        so = i;
      }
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

/** A scripting name Max can address in "script show <name>": no spaces or symbols (the parameter's long name keeps them). */
const scriptName = (name) => 'p_' + String(name).normalize('NFD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');

function param(longname, shortname, ptype, extra) {
  return { saved_attribute_attributes: { valueof: Object.assign({ parameter_longname: longname, parameter_shortname: shortname, parameter_type: ptype }, extra) }, parameter_enable: 1, varname: scriptName(longname) };
}

/** Pieces both devices share: audio passes through, node.script, js, the plugin key field and the status line. */
function common(p, width, area = width) {
  p.obj('plugin', 'plugin~', [20, 20, 60, 22], 2, 2);
  p.obj('plugout', 'plugout~', [20, 560, 60, 22], 2, 0);
  p.wire('plugin', 'plugout', 0, 0);
  p.wire('plugin', 'plugout', 1, 1);

  p.obj('node', 'node.script loopvx-net.js @autostart 1 @watch 0', [20, 200, 330, 22], 1, 2);
  p.obj('nroute', 'route ready status place layout keyset promptset lyricsset arrpromptset tplmenu tplscan tplensure projmenu placeclip ideamenu ideatext themeset keyrow uiurl', [20, 240, 1040, 22], 1, 19);
  p.obj('js', 'js loopvx-live.js', [620, 200, 120, 22], 1, 1);
  p.obj('defer', 'deferlow', [620, 170, 60, 22], 1, 1);
  p.wire('defer', 'js');
  p.obj('jroute', 'route vocal arrange status done capture tplctx sendset pattern', [620, 240, 380, 22], 1, 9);
  p.wire('node', 'nroute');
  p.wire('js', 'jroute');
  p.obj('pvocal', 'prepend vocal', [620, 280, 90, 22]);
  p.obj('parrange', 'prepend arrange', [720, 280, 100, 22]);
  p.obj('pdone', 'prepend done', [830, 280, 80, 22]);
  p.wire('jroute', 'pvocal', 'vocal');
  p.wire('pvocal', 'node');
  p.wire('jroute', 'parrange', 'arrange');
  p.wire('parrange', 'node');
  p.wire('jroute', 'pdone', 'done');
  p.wire('pdone', 'node');
  p.obj('pcapture', 'prepend capture', [920, 280, 100, 22]);
  p.obj('ptplctx', 'prepend tplctx', [1030, 280, 90, 22]);
  p.wire('jroute', 'pcapture', 'capture');
  p.wire('pcapture', 'node');
  p.wire('jroute', 'ptplctx', 'tplctx');
  p.wire('ptplctx', 'node');
  p.obj('psendset', 'prepend sendset', [1130, 280, 100, 22]);
  p.wire('jroute', 'psendset', 'sendset');
  p.wire('psendset', 'node');
  p.obj('ppattern', 'prepend pattern', [1240, 280, 100, 22]);
  p.wire('jroute', 'ppattern', 'pattern');
  p.wire('ppattern', 'node');
  p.obj('pplaceclip', 'prepend placeclip', [1350, 280, 110, 22]);
  p.wire('nroute', 'pplaceclip', 'placeclip');
  p.wire('pplaceclip', 'defer');

  // status line (from node and from js)
  p.obj('pstatus', 'prepend set', [140, 280, 70, 22]);
  p.wire('nroute', 'pstatus', 'status');
  p.wire('jroute', 'pstatus', 'status');
  p.comment('status', 'Startet …', [area - 214, 88, 206, 56], { textcolor: DIM, linecount: 4 });
  p.wire('pstatus', 'status');

  // plugin key
  // the key row is hidden behind the ⚙ button (Karl: "I don't want to see the key all the time"); shown by itself while no key is saved
  p.comment('keylabel', 'Plugin-Schlüssel', [8, 148, 80, 16], { textcolor: DIM, varname: 'keylabel', hidden: 1 });
  p.obj('keyfield', null, [300, 420, 260, 18], 1, 4, 'textedit', [88, 148, width - 160, 16], { keymode: 0, fontsize: 9, wordwrap: 0, outputmode: 1, varname: 'keyfield', hidden: 1 });
  p.obj('keysave', null, [570, 420, 60, 18], 1, 2, 'live.text', [width - 68, 147, 60, 18], Object.assign({ text: 'Speichern', texton: 'Speichern', mode: 0, hidden: 1 }, param('Key', 'Key', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  p.obj('keybang', 't b', [570, 445, 30, 22]);
  p.obj('pkey', 'prepend key', [300, 470, 80, 22]);
  p.wire('keysave', 'keybang');
  p.wire('keybang', 'keyfield');
  p.wire('keyfield', 'pkey');
  p.wire('pkey', 'node');
  p.obj('pkeyset', 'prepend set', [300, 395, 70, 22]);
  p.wire('nroute', 'pkeyset', 'keyset');
  p.wire('pkeyset', 'keyfield');

  // node is up: ask for the saved texts (and re-send the Live parameters, which were output before node listened)
  // outlets right to left: 9 hello, 8 Zeilen, 7 Text-Genre, 6 Sprache, 5 Ziel, 4 Länge, 3 Genre, 2 Takte, 1 Nur Vocals, 0 the page
  p.obj('readyt', 't b b b b b b b b b b', [20, 280, 150, 22], 1, 10);
  p.wire('nroute', 'readyt', 'ready');
  p.msg('hello', 'hello', [20, 310, 40, 22]);
  p.wire('readyt', 'hello', 9);
  p.wire('hello', 'node');
}

/**
 * LOOPVX Bridge (Karl: "one plugin, like Splice Bridge"): one device with three pages, Vocals | Arranger | Vorlagen, switched by a
 * live.tab through [thispatcher] ("script show/hide <varname>"). The status line and the plugin key row are on every page.
 * On an audio track the vocals land on that track; the arranger and the templates work on the whole set from any track.
 */
function bridgeDevice() {
  const W = 520; // the page area; the sidebar (SIDE px) sits left of it, like Splice Bridge
  const SIDE = 100;
  const p = patch();
  common(p, W);
  const pages = { v: [], s: [], a: [], t: [], p: [], m: [] };
  let page = 'v';
  // a box of the current page: a scripting name (live.* keep their parameter name) and hidden unless it is on the first page
  const on = (extra = {}) => {
    const name = extra.varname || `pg_${page}_${pages[page].length}`;
    pages[page].push(name);
    return Object.assign({}, extra, { varname: name, ...(page === 'v' ? {} : { hidden: 1 }) });
  };
  const ui = (id, rect, ins, outs, cls, pres, extra) => p.obj(id, null, rect, ins, outs, cls, pres, on(extra));
  const label = (id, text, pres, extra = {}) => p.obj(id, null, [pres[0] + 900, pres[1] + 600, pres[2], pres[3]], 1, 0, 'comment', pres, on(Object.assign({ text, fontsize: 10, textcolor: DIM }, extra)));
  const button = (id, text, pres, rect) => ui(id, rect, 1, 2, 'live.text', pres, Object.assign({ text, texton: text, mode: 0 }, param(text, text.slice(0, 8), 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));

  p.obj('sidebg', null, [1200, 700, 100, 169], 1, 0, 'panel', [0, 0, SIDE - 4, 169], { bgcolor: [0.075, 0.075, 0.085, 1], background: 1, border: 0 });
  p.comment('title', 'LOOPVX', [10, 4, 80, 18], { textcolor: LIME, fontface: 1, fontsize: 13 });
  p.comment('title2', 'BRIDGE', [10, 19, 80, 14], { textcolor: DIM, fontsize: 9 });
  p.obj('pagetab', null, [700, 360, 240, 18], 1, 3, 'live.tab', [8, 36, SIDE - 20, 88], Object.assign({ num_lines_patching: 1, num_lines_presentation: 6, activebgoncolor: LIME, activetextoncolor: [0.07, 0.07, 0.08, 1], fontsize: 10 }, param('Seite', 'Seite', 2, { parameter_enum: ['Vocals', 'Songtext', 'Arranger', 'Vorlagen', 'Projekte', 'MIDI'], parameter_mmax: 5, parameter_initial: [0], parameter_initial_enable: 1 })));

  // ---------- Vocals ----------
  page = 'v';
  label('lstyle', 'Stil', [8, 20, 40, 14]);
  ui('prompt', [300, 300, 260, 40], 1, 4, 'textedit', [8, 34, 290, 40], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  label('ltext', 'Text (optional, Zeilen mit Return)', [8, 76, 200, 14]);
  ui('lyrics', [300, 350, 260, 50], 1, 4, 'textedit', [8, 90, 290, 54], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.obj('pprompt', 'prepend prompt', [300, 520, 100, 22]);
  p.obj('plyrics', 'prepend lyrics', [410, 520, 100, 22]);
  p.wire('prompt', 'pprompt');
  p.wire('pprompt', 'node');
  p.wire('lyrics', 'plyrics');
  p.wire('plyrics', 'node');
  p.obj('ppromptset', 'prepend set', [300, 280, 70, 22]);
  p.obj('plyricsset', 'prepend set', [380, 280, 70, 22]);
  p.wire('nroute', 'ppromptset', 'promptset');
  p.wire('ppromptset', 'prompt');
  p.wire('nroute', 'plyricsset', 'lyricsset');
  p.wire('plyricsset', 'lyrics');
  ui('bars', [700, 420, 160, 18], 1, 3, 'live.tab', [306, 22, 206, 18], Object.assign({ num_lines_patching: 1, num_lines_presentation: 1 }, param('Takte', 'Takte', 2, { parameter_enum: ['4 Takte', '8', '16', '32'], parameter_mmax: 3, parameter_initial: [1], parameter_initial_enable: 1 })));
  p.obj('pbars', 'prepend bars', [700, 445, 80, 22]);
  p.wire('bars', 'pbars');
  p.wire('pbars', 'node');
  ui('vonly', [700, 480, 80, 18], 1, 2, 'live.text', [306, 44, 90, 18], Object.assign({ text: 'Nur Vocals', texton: 'Nur Vocals', mode: 1 }, param('Nur Vocals', 'NurVoc', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_initial: [1], parameter_initial_enable: 1 })));
  p.obj('vhold', 'i', [790, 480, 30, 22], 2, 1);
  p.obj('pvonly', 'prepend vocalsonly', [700, 505, 120, 22]);
  p.wire('vonly', 'vhold');
  p.wire('vhold', 'pvonly');
  p.wire('pvonly', 'node');
  p.wire('readyt', 'bars', 2);
  p.wire('readyt', 'vhold', 1);
  button('gen', 'Generieren', [402, 42, 110, 22], [700, 540, 100, 22]);
  p.obj('gent', 't b b b', [700, 570, 60, 22], 1, 3);
  p.msg('vocalmsg', 'vocal', [700, 600, 40, 22]);
  p.wire('gen', 'gent');
  p.wire('gent', 'lyrics', 2);
  p.wire('gent', 'prompt', 1);
  p.wire('gent', 'vocalmsg', 0);
  p.wire('vocalmsg', 'defer');
  p.obj('pplace', 'prepend place', [460, 280, 90, 22]);
  p.wire('nroute', 'pplace', 'place');
  p.wire('pplace', 'defer');

  // ---------- Songtext: hook ideas from Gemini, onto the Vocals page (Karl: "a song text tool of its own, for the overview") ----------
  page = 's';
  label('ltheme', 'Thema (optional)', [8, 20, 120, 14]);
  ui('theme', [2600, 300, 260, 30], 1, 4, 'textedit', [8, 34, 290, 26], { keymode: 0, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.obj('ptheme', 'prepend theme', [2600, 340, 90, 22]);
  p.wire('theme', 'ptheme');
  p.wire('ptheme', 'node');
  p.obj('pthemeset', 'prepend set', [2700, 340, 70, 22]);
  p.wire('nroute', 'pthemeset', 'themeset');
  p.wire('pthemeset', 'theme');
  ui('slang', [2600, 380, 290, 18], 1, 3, 'live.tab', [8, 64, 290, 16], Object.assign({ num_lines_patching: 1, num_lines_presentation: 1 }, param('Sprache', 'Sprache', 2, { parameter_enum: ['Deutsch', 'Englisch', 'Spanisch', 'Portug.'], parameter_mmax: 3, parameter_initial: [0], parameter_initial_enable: 1 })));
  p.obj('pslang', 'prepend slang', [2600, 405, 90, 22]);
  p.wire('slang', 'pslang');
  p.wire('pslang', 'node');
  ui('ideamenu', [2600, 440, 290, 18], 1, 3, 'umenu', [8, 84, 290, 18], { fontsize: 10, items: ['(noch keine Ideen)'] });
  p.obj('pideasel', 'prepend ideasel', [2600, 465, 90, 22]);
  p.wire('ideamenu', 'pideasel', 0);
  p.wire('pideasel', 'node');
  p.wire('nroute', 'ideamenu', 'ideamenu');
  ui('ideatext', [2600, 500, 214, 40], 1, 4, 'textedit', [8, 106, 214, 38], { keymode: 1, wordwrap: 1, fontsize: 9, outputmode: 1, readonly: 1 });
  p.obj('pideatext', 'prepend set', [2820, 500, 70, 22]);
  p.wire('nroute', 'pideatext', 'ideatext');
  p.wire('pideatext', 'ideatext');
  ui('sgenre', [2900, 300, 100, 18], 1, 3, 'live.menu', [306, 20, 100, 16], param('Text-Genre', 'Genre', 2, { parameter_enum: ['Hard Techno', 'Techno', 'Schranz', 'Melodic Techno', 'Trance'], parameter_mmax: 4, parameter_initial: [0], parameter_initial_enable: 1 }));
  p.obj('psgenre', 'prepend sgenre', [2900, 325, 90, 22]);
  p.wire('sgenre', 'psgenre');
  p.wire('psgenre', 'node');
  ui('slines', [3000, 300, 100, 18], 1, 3, 'live.tab', [410, 20, 102, 16], Object.assign({ num_lines_patching: 1, num_lines_presentation: 1 }, param('Zeilen', 'Zeilen', 2, { parameter_enum: ['4', '8', '16'], parameter_mmax: 2, parameter_initial: [0], parameter_initial_enable: 1 })));
  p.obj('pslines', 'prepend slines', [3000, 325, 90, 22]);
  p.wire('slines', 'pslines');
  p.wire('pslines', 'node');
  const send = (id, text, msg, pres, rect, before) => {
    button(id, text, pres, rect);
    p.msg(`${id}msg`, msg, [rect[0], rect[1] + 50, 80, 22]);
    if (before) {
      // the theme field sends its text first (a textedit only outputs on a bang or Return)
      p.obj(`${id}t`, 't b b', [rect[0], rect[1] + 25, 40, 22], 1, 2);
      p.wire(id, `${id}t`);
      p.wire(`${id}t`, 'theme', 1);
      p.wire(`${id}t`, `${id}msg`, 0);
    } else p.wire(id, `${id}msg`);
    p.wire(`${id}msg`, 'node');
  };
  send('ideasbtn', 'Ideen', 'ideas', [306, 40, 100, 22], [2900, 400, 100, 20], true);
  send('moreideas', 'Mehr Ideen', 'moreideas', [410, 40, 102, 22], [3020, 400, 100, 20], true);
  send('ideause', 'Übernehmen', 'ideause', [226, 106, 72, 18], [2900, 500, 100, 20]);
  send('ideaappend', 'Anhängen', 'ideaappend', [226, 126, 72, 18], [3020, 500, 100, 20]);
  send('songsave', 'In LOOPVX speichern', 'songsave', [306, 64, 206, 18], [3140, 500, 120, 20]);
  p.wire('readyt', 'slang', 6);
  p.wire('readyt', 'sgenre', 7);
  p.wire('readyt', 'slines', 8);

  // ---------- Arranger ----------
  page = 'a';
  label('lhow', 'Pro Spur einen Loop in die Session legen (ausgewählte Szene zuerst). Das Arrangement kommt hinter das, was schon dort liegt.', [8, 20, 290, 28], { linecount: 2, fontsize: 9 });
  label('lwish', 'Wunsch an Gemini (optional)', [8, 50, 160, 14]);
  ui('arrprompt', [300, 300, 220, 60], 1, 4, 'textedit', [8, 64, 290, 80], { keymode: 1, wordwrap: 1, fontsize: 10, outputmode: 1 });
  p.obj('parrprompt', 'prepend arrprompt', [300, 640, 120, 22]);
  p.wire('arrprompt', 'parrprompt');
  p.wire('parrprompt', 'node');
  p.obj('parrset', 'prepend set', [520, 280, 70, 22]);
  p.wire('nroute', 'parrset', 'arrpromptset');
  p.wire('parrset', 'arrprompt');
  button('arr', 'Arrangieren', [306, 22, 206, 38], [900, 540, 100, 22]);
  p.obj('arrt', 't b b', [900, 570, 50, 22], 1, 2);
  p.msg('arrmsg', 'arrange', [900, 600, 50, 22]);
  p.wire('arr', 'arrt');
  p.wire('arrt', 'arrprompt', 1);
  p.wire('arrt', 'arrmsg', 0);
  p.wire('arrmsg', 'defer');
  p.obj('playout', 'prepend layout', [600, 280, 90, 22]);
  p.wire('nroute', 'playout', 'layout');
  p.wire('playout', 'defer');

  // ---------- Vorlagen ----------
  page = 't';
  label('ltpl', 'Aufbau-Vorlagen (bis 20) · gehen auch offline', [8, 20, 290, 14]);
  ui('tplmenu', [1100, 420, 200, 18], 1, 3, 'umenu', [8, 36, 290, 18], { fontsize: 10, items: ['(noch keine Vorlage)'] });
  p.obj('ptplsel', 'prepend tplsel', [1100, 445, 90, 22]);
  p.wire('tplmenu', 'ptplsel', 0);
  p.wire('ptplsel', 'node');
  p.wire('nroute', 'tplmenu', 'tplmenu');
  label('ltplname', 'Name', [8, 60, 32, 16]);
  ui('tplname', [1100, 480, 160, 18], 1, 4, 'textedit', [42, 60, 256, 16], { keymode: 0, fontsize: 10, wordwrap: 0, outputmode: 1 });
  p.obj('ptplname', 'prepend tplname', [1100, 505, 100, 22]);
  p.wire('tplname', 'ptplname');
  p.wire('ptplname', 'node');
  label('ltplhow', 'Speichern: das offene Arrangement. Bauen: Spuren + Locators anlegen, mit Session-Loops noch einmal: die Loops wie in der Vorlage.', [8, 80, 290, 40], { linecount: 3, fontsize: 9 });
  button('tplsave', 'Als Vorlage speichern', [306, 22, 206, 18], [1300, 420, 120, 20]);
  p.obj('tplsavet', 't b b', [1300, 445, 40, 22], 1, 2);
  p.msg('capturemsg', 'capture', [1300, 470, 50, 22]);
  p.wire('tplsave', 'tplsavet');
  p.wire('tplsavet', 'tplname', 1);
  p.wire('tplsavet', 'capturemsg', 0);
  p.wire('capturemsg', 'defer');
  button('tplbuild', 'Mit Vorlage bauen', [306, 44, 206, 20], [1300, 520, 120, 20]);
  p.msg('tplapplymsg', 'tplapply', [1300, 545, 60, 22]);
  p.wire('tplbuild', 'tplapplymsg');
  p.wire('tplapplymsg', 'node');
  button('tpldel', 'Vorlage löschen', [8, 124, 140, 16], [1300, 600, 120, 20]);
  p.msg('tpldelmsg', 'tpldelete', [1300, 625, 60, 22]);
  p.wire('tpldel', 'tpldelmsg');
  p.wire('tpldelmsg', 'node');
  p.obj('ptplscan', 't b', [560, 310, 30, 22]);
  p.msg('tplscanmsg', 'tplscan', [560, 335, 50, 22]);
  p.wire('nroute', 'ptplscan', 'tplscan');
  p.wire('ptplscan', 'tplscanmsg');
  p.wire('tplscanmsg', 'defer');
  p.obj('pensure', 'prepend ensure', [620, 310, 90, 22]);
  p.wire('nroute', 'pensure', 'tplensure');
  p.wire('pensure', 'defer');

  // ---------- Projekte ----------
  page = 'p';
  label('lproj', 'Deine LOOPVX-Projekte (App: Export → „In Google Drive (für die Bridge)“)', [8, 20, 290, 28], { linecount: 2, fontsize: 9 });
  ui('projmenu', [1500, 420, 200, 18], 1, 3, 'umenu', [8, 50, 290, 18], { fontsize: 10, items: ['(Aktualisieren drücken)'] });
  p.obj('pprojsel', 'prepend projsel', [1500, 445, 90, 22]);
  p.wire('projmenu', 'pprojsel', 0);
  p.wire('pprojsel', 'node');
  p.wire('nroute', 'projmenu', 'projmenu');
  label('lprojhow', 'Liest LOOPVX/Ableton aus „Google Drive für Desktop“. „An LOOPVX senden“ schickt dieses Arrangement in die App (Projekte → Aus Ableton).', [8, 74, 290, 44], { linecount: 3, fontsize: 9 });
  button('sendset', 'An LOOPVX senden', [8, 122, 140, 18], [1700, 540, 120, 20]);
  p.msg('sendsetmsg', 'sendset', [1700, 565, 60, 22]);
  p.wire('sendset', 'sendsetmsg');
  p.wire('sendsetmsg', 'defer');
  button('instr', 'Instrumente einsetzen', [156, 122, 142, 18], [1700, 600, 120, 20]);
  p.msg('instrmsg', 'instruments', [1700, 625, 70, 22]);
  p.wire('instr', 'instrmsg');
  p.wire('instrmsg', 'defer');
  button('projscan', 'Aktualisieren', [306, 22, 206, 18], [1700, 420, 120, 20]);
  p.msg('projscanmsg', 'projscan', [1700, 445, 60, 22]);
  p.wire('projscan', 'projscanmsg');
  p.wire('projscanmsg', 'node');
  button('projopen', 'In Live öffnen', [306, 44, 206, 20], [1700, 480, 120, 20]);
  p.msg('projopenmsg', 'projopen', [1700, 505, 60, 22]);
  p.wire('projopen', 'projopenmsg');
  p.wire('projopenmsg', 'node');

  // ---------- MIDI: basic drum and synth clips on the selected MIDI track (no network; Deskimon via Live's MIDI mapping) ----------
  page = 'm';
  const tab = (id, name, short, items, pres, rect, initial = 0) =>
    ui(id, rect, 1, 3, 'live.tab', pres, Object.assign({ num_lines_patching: 1, num_lines_presentation: 1 }, param(name, short, 2, { parameter_enum: items, parameter_mmax: items.length - 1, parameter_initial: [initial], parameter_initial_enable: 1 })));
  const pat = (id, text, kind, pres, rect) => {
    button(id, text, pres, rect);
    p.msg(`${id}msg`, `patternctx ${kind}`, [rect[0], rect[1] + 24, 110, 22]);
    p.wire(id, `${id}msg`);
    p.wire(`${id}msg`, 'defer');
  };
  label('ldrums', 'Drums → ausgewählte MIDI-Spur (Drum Rack oder Sample auf C3)', [8, 18, 290, 14], { fontsize: 9 });
  const drums = [['mkick', 'Kick 4/4', 'kick'], ['moff', 'Offbeat', 'offbeat'], ['mhats', 'Hats 16tel', 'hats16'], ['mclap', 'Clap 2+4', 'clap'], ['mride', 'Ride 8tel', 'ride'], ['mperc', 'Perc', 'perc'], ['mbeat', 'Beat', 'beat'], ['mroll', 'Snare Roll', 'roll']];
  drums.forEach(([id, text, kind], i) => pat(id, text, kind, [8 + (i % 4) * 74, 34 + Math.floor(i / 4) * 22, 70, 18], [1900 + i * 120, 420, 110, 20]));
  label('lsynth', 'Synth in der Tonart des Sets (Scale in Live)', [8, 80, 290, 14], { fontsize: 9 });
  tab('mgenre', 'Genre', 'Genre', ['Hard Techno', 'Techno', 'Melodic', 'Trance', 'Schranz'], [8, 96, 290, 16], [1900, 520, 300, 18]);
  p.obj('pgenre', 'prepend genre', [1900, 545, 90, 22]);
  p.wire('mgenre', 'pgenre');
  p.wire('pgenre', 'node');
  const synths = [['mriff', 'Riff', 'riff'], ['mbass', 'Bass', 'bass'], ['mchords', 'Akkorde', 'chords'], ['marp', 'Arp', 'arp'], ['macid', 'Acid', 'acid'], ['mscreech', 'Screech', 'screech']];
  synths.forEach(([id, text, kind], i) => pat(id, text, kind, [8 + i * 48, 118, 46, 20], [1900 + i * 120, 600, 110, 20]));
  label('lplen', 'Länge', [306, 20, 40, 14]);
  tab('mlen', 'Länge', 'Länge', ['1 Takt', '2', '4', '8'], [346, 20, 166, 16], [2300, 520, 160, 18], 2);
  p.obj('pplen', 'prepend plen', [2300, 545, 80, 22]);
  p.wire('mlen', 'pplen');
  p.wire('pplen', 'node');
  label('lptarget', 'Ziel', [306, 40, 40, 14]);
  tab('mtarget', 'Ziel', 'Ziel', ['Session', 'Arrangement'], [346, 40, 166, 16], [2300, 580, 160, 18]);
  p.obj('pptarget', 'prepend ptarget', [2300, 605, 90, 22]);
  p.wire('mtarget', 'pptarget');
  p.wire('pptarget', 'node');
  p.wire('readyt', 'mgenre', 3);
  p.wire('readyt', 'mlen', 4);
  p.wire('readyt', 'mtarget', 5);

  // ---------- page switch ----------
  p.obj('pagesel', 'sel 0 1 2 3 4 5', [700, 385, 110, 22], 2, 7);
  p.wire('pagetab', 'pagesel');
  p.wire('pagesel', 'projscanmsg', 4); // opening the page looks for projects
  p.obj('thisp', 'thispatcher', [700, 470, 80, 22], 1, 2);
  const keys = ['v', 's', 'a', 't', 'p', 'm'];
  keys.forEach((k, i) => {
    const text = keys.flatMap((o) => pages[o].map((n) => `script ${o === k ? 'show' : 'hide'} ${n}`)).join(', ');
    p.msg(`page_${k}`, text, [700 + i * 90, 420, 80, 22]);
    p.wire('pagesel', `page_${k}`, i);
    p.wire(`page_${k}`, 'thisp');
  });
  p.wire('readyt', 'pagetab', 0); // re-show the remembered page once everything is up

  // ⚙: the plugin key row, hidden unless asked for (net.js opens it by itself while no key is saved: keyrow 1)
  p.obj('keytoggle', null, [1200, 600, 80, 18], 1, 2, 'live.text', [8, 148, SIDE - 20, 16], Object.assign({ text: '⚙ Schlüssel', texton: '⚙ Schlüssel', mode: 1 }, param('Schlüssel', 'Key', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_initial: [0], parameter_initial_enable: 1 })));
  p.obj('keysel', 'sel 0 1', [1200, 625, 60, 22], 2, 3);
  p.wire('keytoggle', 'keysel');
  p.msg('keyhide', 'script hide keylabel, script hide keyfield, script hide p_Key', [1200, 650, 200, 22]);
  p.msg('keyshow', 'script show keylabel, script show keyfield, script show p_Key', [1410, 650, 200, 22]);
  p.wire('keysel', 'keyhide', 0);
  p.wire('keysel', 'keyshow', 1);
  p.wire('keyhide', 'thisp');
  p.wire('keyshow', 'thisp');
  p.wire('nroute', 'keytoggle', 'keyrow');

  // ⧉ Fenster: the big LOOPVX window (loopvx-ui.html in [jweb], in a floating subpatcher the user can move anywhere). It talks to the same
  // scripts: its outlet sends "node …" / "live …", and everything the scripts report for the window comes back through [routepass].
  const UI_SEL = ['status', 'keyset', 'promptset', 'lyricsset', 'arrpromptset', 'themeset', 'tplmenu', 'projmenu', 'ideamenu', 'ideatext', 'keyrow', 'setinfo'];
  p.obj('win', 'p LOOPVX', [1500, 700, 80, 22], 2, 1, 'newobj', null, { patcher: windowPatcher() });
  p.obj('uifwd', `routepass ${UI_SEL.join(' ')}`, [1500, 640, 600, 22], 1, UI_SEL.length + 1);
  p.wire('node', 'uifwd');
  p.wire('js', 'uifwd');
  UI_SEL.forEach((_, i) => p.wire('uifwd', 'win', i, 1));
  p.obj('purl', 'prepend url', [1500, 670, 80, 22]);
  p.wire('nroute', 'purl', 'uiurl');
  p.wire('purl', 'win', 0, 1);
  p.obj('winroute', 'route node live', [1500, 730, 100, 22], 1, 3);
  p.wire('win', 'winroute');
  p.wire('winroute', 'node', 0);
  p.wire('winroute', 'defer', 1);
  p.obj('winbtn', null, [1500, 560, 80, 18], 1, 2, 'live.text', [8, 128, SIDE - 20, 16], Object.assign({ text: '⧉ Fenster', texton: '⧉ Fenster', mode: 0, activebgcolor: LIME, textcolor: [0.07, 0.07, 0.08, 1] }, param('Fenster', 'Fenster', 2, { parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 })));
  p.obj('wint', 't b', [1500, 585, 30, 22]);
  p.msg('winopen', 'open', [1500, 610, 40, 22]);
  p.obj('pctl', 'pcontrol', [1560, 610, 60, 22], 1, 1);
  p.wire('winbtn', 'wint');
  p.wire('wint', 'winopen');
  p.wire('winopen', 'pctl');
  p.wire('pctl', 'win', 0, 0);

  // everything but the sidebar moves right of it
  const sidebar = new Set(['sidebg', 'title', 'title2', 'pagetab', 'keytoggle', 'winbtn']);
  for (const { box } of p.boxes) if (box.presentation && !sidebar.has(box.id)) box.presentation_rect = [box.presentation_rect[0] + SIDE, ...box.presentation_rect.slice(1)];
  const out = finish(p, W + SIDE);
  Object.defineProperty(out, 'pages', { value: pages, enumerable: false }); // for the tests, not written into the device
  return out;
}

/** The floating window's own patcher: [jweb] filling it, its messages out, the scripts' messages in (inlet 2; inlet 1 is for [pcontrol]). */
function windowPatcher() {
  const W = 980, H = 660;
  return {
    fileversion: 1,
    appversion: { major: 9, minor: 1, revision: 5, architecture: 'x64', modernui: 1 },
    classnamespace: 'box',
    rect: [120, 120, W, H],
    openinpresentation: 1,
    toolbarvisible: 0,
    enablehscroll: 0,
    enablevscroll: 0,
    default_fontsize: 10,
    boxes: [
      { box: { id: 'pin', maxclass: 'inlet', numinlets: 0, numoutlets: 1, patching_rect: [20, 20, 30, 30] } },
      { box: { id: 'din', maxclass: 'inlet', numinlets: 0, numoutlets: 1, patching_rect: [80, 20, 30, 30] } },
      { box: { id: 'web', maxclass: 'jweb', numinlets: 1, numoutlets: 1, patching_rect: [80, 80, 400, 300], presentation: 1, presentation_rect: [0, 0, W, H], rendermode: 1 } },
      { box: { id: 'out', maxclass: 'outlet', numinlets: 1, numoutlets: 0, patching_rect: [80, 400, 30, 30] } },
    ],
    lines: [
      { patchline: { source: ['din', 0], destination: ['web', 0] } },
      { patchline: { source: ['web', 0], destination: ['out', 0] } },
    ],
  };
}


// ---------- LOOPVX Session Notes (Karl: "a note taking feature, and an extra Max for Live plugin") ----------
// A production checklist: DRUMS | BASS | SYNTHS | VOCALS | FX, 8 rows each (a checkbox and a text), project info (PROJECT, BPM from Live, KEY,
// GENRE, DATE), six skins. The data lives in ableton/src/session-notes.js; this only lays the widgets out. Two views of one model:
// the compact device in the chain (346 x 169 px) and the big window (a floating subpatcher, 1300 x 540 px).
const SN = require(path.join(SRC, 'session-notes.js'));
const SN_SKIN = SN.SKINS[0]; // the first skin's colours are the ones the widgets are saved with, the script repaints on load
const SN_GEOM = [
  // compact: five columns of 66 px next to each other, 8 rows of 15 px
  { col: (c) => 4 + c * 68, colW: 66, headY: 3, headH: 13, row: (r) => 20 + r * 15, rowH: 15, box: 9, boxDx: 1, boxDy: 3, editDx: 12, editDy: 1, editW: 53, editH: 13, font: 8, headFont: 9 },
  // expanded: five cards of 240 px, 8 rows of 37 px
  { col: (c) => 26 + c * 252, colW: 240, headY: 98, headH: 24, row: (r) => 140 + r * 37, rowH: 37, box: 16, boxDx: 14, boxDy: 10, editDx: 38, editDy: 7, editW: 190, editH: 22, font: 12, headFont: 16 },
];

/** The checklist widgets of one view, wired to `to` (the js object, or the window's outlet). */
function notesWidgets(p, v, to) {
  const g = SN_GEOM[v];
  const P = v ? 'e' : 'c';
  const nm = (kind, c, r) => `${P}${kind}${c === undefined ? '' : '_' + c}${r === undefined ? '' : '_' + r}`;
  const pat = (i, j) => [40 + i * 190, 700 + j * 34, 150, 22];
  const gradient = { type: 'gradient', color1: SN_SKIN.bg1, color2: SN_SKIN.bg2, angle: 270, proportion: 0.5, autogradient: 0 };
  const color = (c) => ({ type: 'color', color: c });
  p.obj(`${P}bg`, null, [20, 640, 100, 30], 1, 0, 'panel', v ? [0, 0, 1300, 540] : [0, 0, 346, 169], { bgfillcolor: gradient, background: 1, border: 0, rounded: 0, varname: `${P}bg` });
  for (let c = 0; c < SN.CATS.length; c++) {
    const x = g.col(c);
    if (v) p.obj(nm('card', c), null, pat(c, -1), 1, 0, 'panel', [x, 84, g.colW, 360], { bgfillcolor: color(SN_SKIN.card), bordercolor: SN_SKIN.line, border: 1, rounded: 6, background: 1, varname: nm('card', c) });
    // the category chip: a lime square with the name next to it (expanded), a lime line under the name (compact)
    p.obj(nm('q', c), null, pat(c, 0), 1, 0, 'panel', v ? [x + 12, 96, 26, 26] : [x + 1, 17, g.colW - 2, 2], { bgfillcolor: color(SN_SKIN.accent), background: 1, border: 0, rounded: v ? 4 : 0, varname: nm('q', c) });
    p.comment(nm('h', c), SN.CATS[c], v ? [x + 48, g.headY, 170, g.headH] : [x + 1, g.headY, g.colW - 2, g.headH], { fontsize: g.headFont, fontname: 'Arial', fontface: 1, textcolor: SN_SKIN.text, varname: nm('h', c) });
    for (let r = 0; r < SN.ROWS; r++) {
      const y = g.row(r);
      p.obj(nm('s', c, r), null, pat(c, 1 + r), 1, 0, 'panel', [x + (v ? 12 : 1), y + g.rowH - 1, g.colW - (v ? 24 : 2), 1], { bgfillcolor: color(SN_SKIN.sep), background: 1, border: 0, rounded: 0, varname: nm('s', c, r) });
      p.obj(nm('k', c, r), null, pat(c, 12 + r), 1, 1, 'toggle', [x + g.boxDx, y + g.boxDy, g.box, g.box], { bgcolor: SN_SKIN.box, checkedcolor: SN_SKIN.check, varname: nm('k', c, r), hint: `${SN.CATS[c]} ${r + 1}` });
      p.obj(nm('t', c, r), null, pat(c, 24 + r), 1, 4, 'textedit', [x + g.editDx, y + g.editDy, g.editW, g.editH], { keymode: 0, wordwrap: 0, outputmode: 1, fontsize: g.font, fontname: 'Arial', border: 0, rounded: 0, bgcolor: SN_SKIN.edit, textcolor: SN_SKIN.text, text: SN.EXAMPLES[c][r], varname: nm('t', c, r), hint: SN.EXAMPLES[c][r] });
      const pk = p.obj(`pk${v}_${c}_${r}`, `prepend check ${v} ${c} ${r}`, [pat(c, 36 + r)[0], pat(c, 36 + r)[1], 150, 22]);
      const pt = p.obj(`pt${v}_${c}_${r}`, `prepend task ${v} ${c} ${r}`, [pat(c, 48 + r)[0], pat(c, 48 + r)[1], 150, 22]);
      p.wire(nm('k', c, r), pk);
      p.wire(pk, to);
      p.wire(nm('t', c, r), pt);
      p.wire(pt, to);
    }
  }
}

function notesButton(p, id, text, pres, msg, to, y) {
  p.obj(id, null, [20, 1100 + y, 120, 20], 1, 3, 'textbutton', pres, { text, texton: text, mode: 0, rounded: 6, fontsize: 9, fontname: 'Arial', fontface: 1, bgcolor: SN_SKIN.btn, textcolor: SN_SKIN.btnText, varname: id });
  p.obj(`${id}_p`, `prepend btn ${msg}`, [160, 1100 + y, 120, 22]);
  p.wire(id, `${id}_p`);
  p.wire(`${id}_p`, to);
}

function notesWindow() {
  const w = patch();
  w.obj('pin', null, [20, 20, 30, 30], 0, 1, 'inlet');
  w.obj('out', null, [20, 1500, 30, 30], 1, 0, 'outlet');
  notesWidgets(w, 1, 'out');
  const label = (id, text, pres, extra = {}) => w.comment(id, text, pres, Object.assign({ fontsize: 9, fontname: 'Arial', fontface: 1, textcolor: SN_SKIN.text, varname: id }, extra));
  w.obj('e_stripe', null, [20, 700, 100, 4], 1, 0, 'panel', [26, 76, 1248, 3], { bgfillcolor: { type: 'color', color: SN_SKIN.accent }, background: 1, border: 0, rounded: 0, varname: 'e_stripe' });
  label('e_logo', 'LOOPVX', [30, 14, 200, 24], { fontsize: 18 });
  label('e_logo2', 'MAX FOR LIVE', [30, 40, 200, 14], { fontsize: 9 });
  label('e_title', 'SESSION NOTES', [330, 8, 640, 44], { fontsize: 32, textjustification: 1 });
  label('e_sub', 'PRODUCTION · MIX · DESIGN', [330, 52, 640, 16], { fontsize: 10, textjustification: 1 });
  label('e_l_skin', 'SKIN', [1010, 12, 170, 12], { fontsize: 8 });
  w.obj('e_skin', null, [20, 1200, 120, 22], 1, 3, 'umenu', [1010, 26, 170, 22], { items: SN.SKINS.map((s) => s.name), fontsize: 10, fontname: 'Arial', bgcolor: SN_SKIN.edit, textcolor: SN_SKIN.text, varname: 'e_skin' });
  w.obj('e_skin_p', 'prepend skin', [160, 1200, 90, 22]);
  w.wire('e_skin', 'e_skin_p');
  w.wire('e_skin_p', 'out');
  notesButton(w, 'e_b_compact', 'COMPACT', [1190, 26, 84, 22], 'compact', 'out', 0);
  // footer: PROJECT, BPM (from Live), KEY, GENRE, DATE
  const f = [['project', 'PROJECT', 30, 350], ['bpm', 'BPM', 400, 80], ['key', 'KEY', 490, 150], ['genre', 'GENRE', 660, 200], ['date', 'DATE', 880, 130]];
  for (const [id, text, x, wd] of f) {
    label(`e_l_${id}`, text, [x, 452, wd, 12], { fontsize: 8 });
    if (id === 'bpm') {
      label('e_bpm', '–', [x, 468, wd, 20], { fontsize: 14 });
      continue;
    }
    w.obj(`e_i_${id}`, null, [20, 1300 + f.findIndex((q) => q[0] === id) * 30, 150, 22], 1, 4, 'textedit', [x, 466, wd, 22], { keymode: 0, wordwrap: 0, outputmode: 1, fontsize: 11, fontname: 'Arial', border: 0, rounded: 0, bgcolor: SN_SKIN.edit, textcolor: SN_SKIN.text, varname: `e_i_${id}` });
    w.obj(`e_ip_${id}`, `prepend info ${id}`, [200, 1300 + f.findIndex((q) => q[0] === id) * 30, 120, 22]);
    w.wire(`e_i_${id}`, `e_ip_${id}`);
    w.wire(`e_ip_${id}`, 'out');
  }
  label('e_prog', '0 / 40', [1030, 468, 100, 20], { fontsize: 14 });
  label('e_l_prog', 'DONE', [1030, 452, 100, 12], { fontsize: 8 });
  notesButton(w, 'e_b_checks', 'ALLE HÄKCHEN LÖSCHEN', [30, 504, 210, 22], 'checks', 'out', 40);
  notesButton(w, 'e_b_tasks', 'ALLE AUFGABEN LÖSCHEN', [250, 504, 210, 22], 'tasks', 'out', 80);
  notesButton(w, 'e_b_info', 'INFOS ZURÜCKSETZEN', [470, 504, 210, 22], 'info', 'out', 120);
  label('e_hint', 'Enter bestätigt eine Aufgabe · die Reset-Knöpfe fragen einmal nach · alles wird mit dem Live-Set gespeichert', [700, 508, 580, 14], { fontsize: 9, fontface: 0 });
  return {
    fileversion: 1,
    appversion: { major: 9, minor: 1, revision: 5, architecture: 'x64', modernui: 1 },
    classnamespace: 'box',
    rect: [120, 120, 1300, 540],
    openinpresentation: 1,
    toolbarvisible: 0,
    enablehscroll: 0,
    enablevscroll: 0,
    default_fontsize: 10,
    default_fontname: 'Arial',
    boxes: w.boxes,
    lines: w.lines,
  };
}

/** LOOPVX Session Notes: the compact device; the expanded view is the floating window [p SESSION NOTES]. */
function sessionNotesDevice() {
  const p = patch();
  // audio effect that only passes the signal on (Live needs it for an audio effect); nothing is computed
  p.obj('plugin', 'plugin~', [20, 20, 60, 22], 2, 2);
  p.obj('plugout', 'plugout~', [20, 560, 60, 22], 2, 0);
  p.wire('plugin', 'plugout', 0, 0);
  p.wire('plugin', 'plugout', 1, 1);
  p.obj('snjs', 'js session-notes.js', [300, 120, 150, 22], 1, 2);
  p.obj('thisdev', 'live.thisdevice', [300, 40, 100, 22], 1, 3);
  p.msg('initmsg', 'init', [300, 80, 40, 22]);
  p.wire('thisdev', 'initmsg');
  p.wire('initmsg', 'snjs');
  // the project's state: one Blob parameter that Live saves with the set; it only changes when the user does
  p.obj('sn_state', 'pattr sn_state', [520, 120, 100, 22], 1, 3, 'newobj', null, Object.assign(param('Session Notes State', 'State', 3, { parameter_invisible: 1, parameter_initial_enable: 0 }), { varname: 'sn_state' }));
  p.obj('sn_restore', 'prepend restore', [520, 160, 100, 22]);
  p.wire('snjs', 'sn_state', 0, 0);
  p.wire('sn_state', 'sn_restore', 0, 0);
  p.wire('sn_restore', 'snjs');
  // the window
  p.obj('win', 'p SESSION NOTES', [700, 200, 130, 22], 1, 1, 'newobj', null, { patcher: notesWindow(), varname: 'win' });
  p.obj('pctl', 'pcontrol', [520, 200, 70, 22], 1, 1);
  p.wire('snjs', 'pctl', 1, 0);
  p.wire('pctl', 'win', 0, 0);
  p.wire('win', 'snjs', 0, 0);
  notesWidgets(p, 0, 'snjs');
  notesButton(p, 'c_b_expand', '⤢ GROSS', [4, 146, 64, 18], 'expand', 'snjs', 0);
  p.obj('c_stripe', null, [20, 700, 100, 4], 1, 0, 'panel', [4, 143, 338, 1], { bgfillcolor: { type: 'color', color: SN_SKIN.accent }, background: 1, border: 0, rounded: 0, varname: 'c_stripe' });
  p.comment('c_bpm', 'BPM –', [74, 147, 72, 14], { fontsize: 9, fontname: 'Arial', fontface: 1, textcolor: SN_SKIN.text, varname: 'c_bpm' });
  p.comment('c_prog', '0 / 40', [150, 147, 56, 14], { fontsize: 9, fontname: 'Arial', fontface: 1, textcolor: SN_SKIN.text, varname: 'c_prog' });
  p.comment('c_brand', 'LOOPVX SESSION NOTES', [210, 147, 134, 14], { fontsize: 8, fontname: 'Arial', fontface: 1, textcolor: SN_SKIN.text, textjustification: 2, varname: 'c_brand' });
  return finish(p, 346);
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

const README = `LOOPVX Bridge für Ableton Live (Max for Live)
============================================

Ein Gerät für Live 12 Suite (Max for Live), Mac, mit sechs Seiten (links umschalten; der Plugin-Schlüssel
liegt hinter "⚙ Schlüssel"):

  Vocals     erzeugt Vocals mit ElevenLabs und legt sie als Audio-Clip auf die Spur, auf der die
             Bridge liegt (an die Abspielposition, Arrangement).
  Songtext   Gemini schreibt Hook-Ideen (Thema, Sprache, Genre, 4/8/16 Zeilen); eine Idee mit
             "Übernehmen" oder "Anhängen" auf die Seite Vocals legen.
  Arranger   Gemini plant den Aufbau (Intro, Build-up, Drops, Break, Outro) und die Bridge kopiert
             deine Session-Loops ins Arrangement, mit Locators.
  Vorlagen   bis zu 20 deiner fertigen Arrangements als Vorlage, neue Projekte danach bauen.
  Projekte   deine LOOPVX-Projekte aus der App, über Google Drive, direkt in Live öffnen.
  MIDI       Kick-, Hihat-, Clap-, Ride-, Perc-MIDIs und Synth-Riffs, -Bässe, -Akkorde, -Arps mit
             einem Klick auf die ausgewählte MIDI-Spur (ohne Piano Roll, ohne Internet).

Das LOOPVX-Fenster
------------------
"⧉ Fenster" in der Seitenleiste öffnet das große LOOPVX-Fenster: alle Seiten im Design der LOOPVX-App,
frei verschiebbar, auch auf einen zweiten Bildschirm. Es arbeitet mit derselben Bridge (Schlüssel,
Vorlagen, Texte), das kleine Gerät und das Fenster zeigen dasselbe.

LOOPVX Session Notes (zweites Gerät, eigene Checkliste)
-------------------------------------------------------
"LOOPVX Session Notes.amxd" ist eine kleine Produktions-Checkliste für Live, unabhängig von der Bridge
(kein Schlüssel, kein Internet): fünf Spalten DRUMS | BASS | SYNTHS | VOCALS | FX mit je 8 Zeilen (Häkchen und
Text), unten PROJECT, BPM (kommt automatisch von Live), KEY, GENRE, DATE. Als Audio-Effekt auf irgendeine Spur
ziehen (er lässt das Audio unverändert durch und rechnet nichts).
  Klein    das Gerät in der Kette (346 x 169 px): alle 40 Zeilen auf einmal. Lange Aufgaben sind links bündig
           abgeschnitten angezeigt, aber komplett gespeichert: Maus drauf (Live-Infobereich) zeigt den ganzen
           Text, in das Feld klicken zeigt ihn zum Bearbeiten. Enter oder Tab übernimmt eine Aufgabe.
  Groß     "⤢ GROSS" öffnet das große Fenster (1300 x 540 px, frei verschiebbar) mit Kopfzeile, Fußzeile,
           Skin-Auswahl und den drei Reset-Knöpfen. "COMPACT" im Fenster schließt es wieder. Beide
           Ansichten zeigen dieselben Daten.
  Skins    CHROME LIME (Standard), DARK CHROME, BLACKOUT, TITANIUM, LIME CYBER, PURE SILVER: nur Farben,
           alles andere bleibt, nichts geht beim Wechseln verloren.
  Reset    "Alle Häkchen löschen", "Alle Aufgaben löschen", "Infos zurücksetzen": jeder Knopf fragt einmal
           nach ("SICHER? NOCHMAL KLICKEN", drei Sekunden Zeit), dann erst wird gelöscht.
  Speichern  Alles (40 Aufgaben, 40 Häkchen, Infos, Skin, Ansicht) wird mit dem Live-Set gespeichert und beim
           Öffnen wiederhergestellt. Die Daten stehen in einem versteckten Parameter des Geräts.
Dieselbe Checkliste gibt es in der LOOPVX-App (Erstellen → Session Notes …), dort speichert sie das Projekt.
Die Datei session-notes.js muss neben dem Gerät bleiben (der Installer legt beides richtig ab).

Einrichten
----------
Am einfachsten mit dem Installer (LOOPVX-Bridge.dmg, in der App unter Optionen → Ableton-Plugins):
öffnen, "LOOPVX Bridge.pkg" doppelklicken. Die Bridge liegt danach in der User Library unter
Presets → Audio Effects → Max Audio Effect → LOOPVX. Ohne Installer:
1. Den ganzen Ordner "LOOPVX Ableton" an einen festen Ort legen, am besten in deine
   User Library: Musik/Ableton/User Library/Presets/Audio Effects/Max Audio Effect/
   Die .js-Dateien müssen neben "LOOPVX Bridge.amxd" bleiben.
2. In der LOOPVX-App (loopvx-native.vercel.app): Optionen → "Ableton-Plugins …" →
   "Schlüssel erstellen" und den Schlüssel kopieren (lvx_…).
3. In Live die Bridge auf eine Audiospur ziehen (für Vocals die Spur, auf der sie landen sollen),
   den Schlüssel unten ins Feld einfügen und "Speichern" drücken (gespeichert in
   ~/Library/Application Support/LOOPVX/ableton.json). Für weitere Vocal-Spuren einfach noch
   eine Bridge auf die Spur legen: Schlüssel und Vorlagen gelten für alle.

Vocals
------
Seite "Vocals": "Stil" beschreiben (z. B. dunkle Frauenstimme, Rave-Hook, hallig), optional
den Text, Länge wählen, "Generieren". Tempo und Tonart nimmt die Bridge aus deinem Live-Set.
Nach bis zu 2 Minuten liegt der Vocal an der Abspielposition (auf den Takt gerundet). Die
Dateien landen in Musik/LOOPVX/AI Vocals. Es zählen deine ElevenLabs-Credits wie in der App.

Songtext
--------
Seite "Songtext": optional ein Thema (z. B. Hitze, Nacht, Kontrolle), Sprache, Genre und Länge
wählen, "Ideen". Gemini schreibt 2 bis 4 Hook-Ideen, jede mit passendem Stil. Im Menü eine wählen
(die Zeilen stehen darunter), dann "Übernehmen" (ersetzt Text und Stil auf der Seite Vocals) oder
"Anhängen" (hängt die Zeilen an den Text dort an, z. B. Hook + Strophe). "Mehr Ideen" holt neue,
ohne die alten zu wiederholen. Danach auf der Seite Vocals "Generieren". Braucht den Plugin-Schlüssel.
Im selben Menü stehen mit ★ deine in LOOPVX gespeicherten Songtexte (aus der App, AI Songtext).
"In LOOPVX speichern" legt den Text der Seite Vocals dort ab, die App zeigt ihn dann auch.

Arranger
--------
Pro Spur einen Loop in die Session legen (in die ausgewählte Szene; sonst nimmt die Bridge
den ersten Clip der Spur). Spuren benennen wie sie klingen: Kick, Top Loop, Hats,
Percussion, Bass/Rumble, Synth/Lead, Pad, Vocals, FX/Impact. Optional einen Wunsch eintippen
("langer Break, zwei Drops, 128 Takte"), "Arrangieren". Die Bridge legt das Arrangement
hinter das, was schon im Arrangement liegt, und setzt Locators. Rückgängig mit Cmd+Z.
Effekt-Spuren (FX, Impact, Riser) mit einem kurzen Clip landen auf jedem Drop.
Ohne Plugin-Schlüssel oder ohne Internet nimmt sie einen Standard-Clubaufbau statt Gemini.

Aufbau-Vorlagen (bis zu 20)
---------------------------
Seite "Vorlagen". Ein fertiges Projekt öffnen, einen Namen eintippen und
"Als Vorlage speichern": das Gerät merkt sich deine Spuren (Name, Audio/MIDI, Farbe), die
Abschnitte (deine Locators; ohne Locators erkennt es sie selbst) und auf den Takt genau, wann
welche Spur spielt. Gleicher Name = die Vorlage wird ersetzt; ab 21 fällt die älteste raus.
Neues Projekt: Bridge drauf, Vorlage im Menü wählen, "Mit Vorlage bauen": die
fehlenden Spuren werden angelegt und die Locators gesetzt. Dann pro Spur einen Loop in die
Session legen und noch einmal "Mit Vorlage bauen": die Loops landen genau in den Takten wie
in der Vorlage (Spuren mit gleichem Namen, sonst gleicher Rolle, z. B. Hats = Top Loop).
Instrumente, Effekte und Mixer kann ein Max-for-Live-Gerät nicht kopieren: dafür in Live
Datei → "Live-Set als Vorlage speichern" benutzen, beides zusammen geht gut.
Vorlagen brauchen weder Internet noch Plugin-Schlüssel: Speichern, Bauen und Löschen laufen auf
deinem Mac. Mit Schlüssel und Internet gehen sie zusätzlich nach LOOPVX: dann siehst du sie auf
jedem Mac mit der Bridge, und in der App baut "Track bauen" einen Tune nach so einer Vorlage
("Aufbau aus deiner Ableton-Vorlage"). Gespeichert in ~/Library/Application Support/LOOPVX/ableton.json.
(Ohne Internet nimmt auch "Arrangieren" einen Standard-Aufbau statt Gemini.)

Projekte (deine LOOPVX-Projekte in Live)
----------------------------------------
In der App: Export → "In Google Drive (für die Bridge)" (oder Datei → "Für Ableton in Google
Drive speichern"). Die App baut daraus ein Live-Projekt (Live-Set mit Spuren, Clips, MIDI,
Tempo, Markern, Mixer) und legt es in Google Drive unter LOOPVX/Ableton/<Projekt> Project ab.
Mit Google Drive für Desktop ist der Ordner gleich auf dem Mac. Die Bridge listet jeden Export der App,
auch wenn Google Drive ihn noch nicht auf den Mac geladen hat ("noch nicht auf dem Mac"). In der Bridge die Seite
"Projekte": "Aktualisieren", Projekt wählen, "In Live öffnen". Die Audiospuren kommen ohne
LOOPVX-Effekte (für deine Ableton-Plugins), die MIDI-Spuren noch ohne Synth: "Instrumente
einsetzen" gibt jeder leeren MIDI-Spur ein Live-Instrument nach ihrem Namen (Drums: Drum Rack,
Bass: Operator, Pad: Drift, sonst Wavetable; geht erst ab Live 12.3).

Andersrum, Live → LOOPVX: "An LOOPVX senden" schickt das Arrangement (Spuren, Clips, MIDI-Noten,
Tempo, Tonart, Locators) in die App. Dort unter Projekte → "Aus Ableton" öffnen: Audio-Clips
bekommen das Sample aus deiner LOOPVX-Library mit demselben Dateinamen (Samples, die dort fehlen,
nennt die App; zuerst importieren, dann noch einmal senden). Braucht den Plugin-Schlüssel.

MIDI (Basis-Drums und -Synths mit einem Klick)
----------------------------------------------
Seite "MIDI". Eine MIDI-Spur auswählen (in der Session den Slot markieren, in den der Clip soll),
"Länge" (1, 2, 4, 8 Takte) und "Ziel" (Session oder Arrangement an der Abspielposition) wählen,
dann einen Knopf drücken:
  Drums   Kick 4/4, Offbeat (offene Hihat), Hats 16tel, Clap 2+4, Ride 8tel, Perc, Beat (Kick +
          Offbeat + Hats + Clap zusammen), Snare Roll (Halbe → Viertel → Achtel → 16tel, lauter
          werdend, für den Build vor dem Drop).
          Liegt ein Drum Rack auf der Spur, landen die Noten auf den Standard-Pads (Kick C1, Snare D1,
          Clap D#1, Hihat F#1, Open Hat A#1, Perc B1, Ride D#2). Sonst liegt alles auf C3: ein Simpler
          mit deinem Kick- oder Hihat-Sample spielt es in Originalhöhe.
  Synth   Genre wählen (Hard Techno, Techno, Melodic, Trance, Schranz), dann Riff, Bass, Akkorde
          oder Arp, Acid (303-Linie mit Slides) oder Screech (eine lange hohe Note alle 2 Takte).
          Die Noten sind in der Tonart deines Sets (Live 12: Scale oben links einschalten,
          sonst C-Moll). Jeder weitere Klick macht eine neue Variante in einen neuen Slot.
Ist der markierte Slot belegt, nimmt die Bridge den nächsten freien darunter. Rückgängig mit Cmd+Z.

Deskimon / MIDI-Controller: alle Knöpfe und Umschalter der Bridge sind Live-Parameter. In Live
Cmd+M drücken (MIDI-Zuweisung), einen Bridge-Knopf anklicken, am Deskimon die Taste drücken,
Cmd+M wieder aus. Dann legt z. B. eine Deskimon-Taste die Kick, eine andere die Hats 16tel.
Dafür den Deskimon in Live unter Einstellungen → Link, Tempo & MIDI als Eingang mit "Fernsteuerung"
einschalten. Mehr in docs/deskimon-midi.md im LOOPVX-Projekt.

Deine Samples aus Google Drive in Live
--------------------------------------
Am schnellsten ohne Umweg: "Google Drive für Desktop" (drive.google.com/drive/download) auf dem
Mac, mit deinem Google-Konto anmelden. Dann liegt dein Drive im Finder unter "Google Drive"
(~/Library/CloudStorage/GoogleDrive-…/Meine Ablage). In Live im Browser links bei "Orte" auf
"Ordner hinzufügen …" und deinen Sample-Ordner im Drive wählen (z. B. die Pack-Ordner oder
LOOPVX/Samples, wo die App deine Library spiegelt). Live zeigt die Samples dann wie jede andere
Library, mit Vorhören und Ziehen auf Spuren. Tipp: in Google Drive für Desktop die Ordner, die
du oft brauchst, auf "Offline verfügbar" stellen, dann laden sie nicht erst beim Vorhören.

Wenn etwas nicht geht
---------------------
Die Statuszeile im Gerät sagt, was fehlt. Mehr steht im Max-Fenster (Gerät öffnen, Fenster →
Max Console). Die Geräte brauchen Internet und Live 12 (Audio-Clips per Max for Live gibt es
erst ab Live 12).
`;

function build(outDir = path.join(ROOT, 'public', 'ableton')) {
  const read = (f) => fs.readFileSync(path.join(SRC, f));
  const files = [
    { name: `${FOLDER}/LOOPVX Bridge.amxd`, data: amxd(bridgeDevice()) },
    { name: `${FOLDER}/LOOPVX Session Notes.amxd`, data: amxd(sessionNotesDevice()) },
    { name: `${FOLDER}/session-notes.js`, data: read('session-notes.js') },
    { name: `${FOLDER}/loopvx-net.js`, data: read('loopvx-net.js') },
    { name: `${FOLDER}/loopvx-layout.js`, data: read('loopvx-layout.js') },
    { name: `${FOLDER}/loopvx-live.js`, data: read('loopvx-live.js') },
    { name: `${FOLDER}/loopvx-patterns.js`, data: read('loopvx-patterns.js') },
    { name: `${FOLDER}/loopvx-ui.html`, data: read('loopvx-ui.html') },
    { name: `${FOLDER}/LIES MICH.txt`, data: Buffer.from(README, 'utf8') },
  ];
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, 'LOOPVX-Ableton.zip');
  fs.writeFileSync(out, zip(files));
  return { out, files };
}

module.exports = { build, amxd, zip, crc32, bridgeDevice, sessionNotesDevice };

if (require.main === module) {
  const { out } = build();
  console.log('wrote', out);
}
