// LOOPVX Ableton devices: the network side, run by [node.script] inside the LOOPVX Bridge device (Vocals, Arranger, Vorlagen).
// It keeps the settings (plugin key, last texts) in a small file, calls the app's server functions on loopvx-native.vercel.app
// with the plugin key (header x-loopvx-plugin, see api/_lib/auth.ts) and hands the results to [js loopvx-live.js], which
// creates the clips in Live. No secrets here: the Gemini / ElevenLabs keys stay on the server.
'use strict';
const maxAPI = require('max-api');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const layout = require('./loopvx-layout.js');
const patterns = require('./loopvx-patterns.js');

// LOOPVX_BASE only for tests (tests/abletonNet.test.ts runs this file against a local server).
const BASE = process.env.LOOPVX_BASE || 'https://loopvx-native.vercel.app';
const web = BASE.indexOf('http:') === 0 ? require('http') : https;
// The LOOPVX database (public URL and publishable key, like the web app's src/config.ts): templates and "An LOOPVX senden" go through
// functions that take the plugin key (supabase/plugin.sql). LOOPVX_SUPABASE only for tests.
const SB = process.env.LOOPVX_SUPABASE || 'https://imjsaqqbfpyegkkqcgzf.supabase.co';
const SB_KEY = 'sb_publishable_XlXcSoqbc0Wb5koV_b-nyg_DxhkpgPt';
const sbWeb = SB.indexOf('http:') === 0 ? require('http') : https;
const BARS = [4, 8, 16, 32];
// LOOPVX_HOME only for tests.
const HOME = process.env.LOOPVX_HOME || os.homedir();
const CONF_DIR =
  process.platform === 'win32'
    ? path.join(process.env.APPDATA || HOME, 'LOOPVX')
    : path.join(HOME, 'Library', 'Application Support', 'LOOPVX');
const CONF = path.join(CONF_DIR, 'ableton.json');
const VOCAL_DIR = path.join(HOME, 'Music', 'LOOPVX', 'AI Vocals');

let conf = {};
try {
  conf = JSON.parse(fs.readFileSync(CONF, 'utf8')) || {};
} catch (e) {
  conf = {};
}
const save = () => {
  try {
    fs.mkdirSync(CONF_DIR, { recursive: true });
    fs.writeFileSync(CONF, JSON.stringify(conf, null, 1));
  } catch (e) {
    status('Einstellungen nicht gespeichert: ' + e.message);
  }
};

const status = (msg) => maxAPI.outlet('status', String(msg).slice(0, 240));

/** textedit sends its text as a list, sometimes led by the word "text": one string, Max's quotes removed. */
const joined = (args) => {
  const a = args.map(String);
  if (a[0] === 'text') a.shift();
  return a.join(' ').replace(/^"|"$/g, '').trim();
};

/** A network failure in German: no internet, the server not reachable, a dropped connection. */
function netText(e) {
  const code = (e && e.code) || '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Keine Internetverbindung (loopvx-native.vercel.app nicht gefunden).';
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'Der LOOPVX-Server ist gerade nicht erreichbar. Später noch einmal versuchen.';
  if (code === 'ECONNRESET' || code === 'EPIPE') return 'Die Verbindung ist abgebrochen. Noch einmal versuchen.';
  return (e && e.message) || 'Netzwerkfehler';
}

/** A POST to one of the app's functions; resolves with the status, headers and body bytes. */
function post(route, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = web.request(
      BASE + route,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'x-loopvx-plugin': conf.key || '' },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung: der Server hat nicht geantwortet')));
    req.on('error', (e) => reject(new Error(netText(e))));
    req.end(data);
  });
}

/** A database function with the plugin key: resolves with its JSON answer, rejects on a network error or a refusal. */
function rpc(fn, args) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(Object.assign({ p_token: conf.key || '' }, args)));
    const req = sbWeb.request(
      `${SB}/rest/v1/rpc/${fn}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode !== 200) return reject(new Error(`Datenbank ${res.statusCode}: ${body.slice(0, 160)}`));
          try {
            resolve(JSON.parse(body || 'null'));
          } catch (e) {
            reject(new Error('Antwort der Datenbank nicht lesbar'));
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')));
    req.on('error', (e) => reject(new Error(netText(e))));
    req.end(data);
  });
}
const hasKey = () => /^lvx_[0-9a-f]{48}$/.test(conf.key || '');

function needKey() {
  if (/^lvx_[0-9a-f]{48}$/.test(conf.key || '')) return false;
  status('Erst den Plugin-Schlüssel eintragen: App → Optionen → Ableton-Plugins … → Schlüssel erstellen.');
  return true;
}

const errorText = (res) => {
  const t = res.body.toString('utf8').slice(0, 200).trim();
  return 'Server ' + res.status + ': ' + (t || 'Fehler');
};

// ---------- settings from the UI ----------
maxAPI.addHandler('key', (...args) => {
  const k = joined(args).replace(/\s+/g, '');
  if (!k) return;
  if (!/^lvx_[0-9a-f]{48}$/.test(k)) return status('Das ist kein LOOPVX-Plugin-Schlüssel (er beginnt mit lvx_).');
  conf.key = k;
  save();
  maxAPI.outlet('keyrow', 0);
  void pullSongtexts();
  status('Schlüssel gespeichert. Gilt für beide Geräte.');
});
maxAPI.addHandler('prompt', (...args) => {
  conf.prompt = joined(args);
  save();
  maxAPI.outlet('promptset', conf.prompt); // the device's field and the window show the same text
});
maxAPI.addHandler('lyrics', (...args) => {
  conf.lyrics = joined(args);
  save();
  maxAPI.outlet('lyricsset', conf.lyrics); // the device's field and the window show the same text
});
maxAPI.addHandler('arrprompt', (...args) => {
  conf.arrPrompt = joined(args);
  save();
  maxAPI.outlet('arrpromptset', conf.arrPrompt); // the device's field and the window show the same text
});
maxAPI.addHandler('bars', (i) => {
  conf.bars = BARS[Math.max(0, Math.min(BARS.length - 1, Number(i) || 0))];
});
maxAPI.addHandler('vocalsonly', (v) => {
  conf.vocalsOnly = Number(v) === 1;
});

/** The device is ready: send the saved texts back into the fields. */
maxAPI.addHandler('hello', () => {
  if (conf.key) maxAPI.outlet('keyset', conf.key);
  maxAPI.outlet('keyrow', conf.key ? 0 : 1); // the key row only shows by itself while no key is saved
  if (conf.prompt) maxAPI.outlet('promptset', conf.prompt);
  if (conf.lyrics) maxAPI.outlet('lyricsset', conf.lyrics);
  if (conf.arrPrompt) maxAPI.outlet('arrpromptset', conf.arrPrompt);
  if (conf.songTheme) maxAPI.outlet('themeset', conf.songTheme);
  sendIdeas();
  sendMenu();
  void pullTemplates();
  void pullSongtexts();
  status(conf.key ? 'Bereit.' : 'Vorlagen gehen sofort, auch offline. Für Vocals und Gemini den Plugin-Schlüssel eintragen (App → Optionen → Ableton-Plugins …).');
});

// ---------- AI Vocals ----------
let busy = false;
maxAPI.addHandler('vocal', async (json) => {
  if (busy || needKey()) return;
  let ctx;
  try {
    ctx = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  if (!ctx.track) return status('Für Vocals die Bridge auf eine Audiospur legen (auf dem Master geht nur Arranger und Vorlagen).');
  if (ctx.midi) return status('Das ist eine MIDI-Spur: leg die Bridge für Vocals auf eine Audiospur.');
  const prompt = (conf.prompt || '').trim();
  if (!prompt && !(conf.lyrics || '').trim()) return status('Beschreib die Vocals im Feld „Stil“ (z. B. dunkle Frauenstimme, Rave-Hook).');
  busy = true;
  const bars = conf.bars || 8;
  status('ElevenLabs erzeugt ' + bars + ' Takte Vocals … (bis zu 2 Minuten)');
  try {
    const res = await post(
      '/api/vocals',
      { prompt, lyrics: (conf.lyrics || '').replace(/\s+\/\s+/g, '\n'), bars, vocalsOnly: conf.vocalsOnly !== false, bpm: ctx.tempo, key: ctx.key || undefined },
      300000,
    );
    if (res.status !== 200) throw new Error(errorText(res));
    const ext = String(res.headers['content-type'] || '').indexOf('wav') >= 0 ? 'wav' : 'mp3';
    fs.mkdirSync(VOCAL_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', ' ').slice(0, 13);
    const short = prompt.replace(/[^\w äöüÄÖÜß-]/g, '').trim().slice(0, 32) || 'Vocal';
    const file = path.join(VOCAL_DIR, `LOOPVX Vocal ${stamp} ${short}.${ext}`);
    fs.writeFileSync(file, res.body);
    const bpb = ctx.bpb || 4;
    const at = Math.floor((Number(ctx.time) || 0) / bpb + 1e-6) * bpb;
    status('Vocal fertig, wird auf die Spur gelegt …');
    maxAPI.outlet('place', at, file);
  } catch (e) {
    status(e.message);
  } finally {
    busy = false;
  }
});

// ---------- AI Arranger ----------
let lastSummary = '';
let emptyNote = '';
/** The Live side reports how many copies Live really made. */
maxAPI.addHandler('done', (made, total) => {
  const m = Number(made) || 0;
  if (!Number(total)) return emptyNote && status(emptyNote); // only tracks and locators were wanted
  status(m ? `${m} Clips angelegt. ${lastSummary}` : 'Live hat keine Clips angelegt: jede Spur braucht einen Loop (in der Session oder im Arrangement), Live 11 oder neuer.');
});
maxAPI.addHandler('arrange', async (json) => {
  if (busy) return;
  // Without a key (or offline) there is no Gemini, but the club default still arranges the loops.
  const online = /^lvx_[0-9a-f]{48}$/.test(conf.key || '');
  let ctx;
  try {
    ctx = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  const tracks = (ctx.tracks || []).map((t) => ({ index: t.index, name: t.name, clipBeats: t.clipBeats, clipName: t.clipName, role: layout.trackRole(t.name, t.midi, t.clipName), midi: t.midi }));
  const playing = tracks.filter((t) => t.role && t.clipBeats > 0);
  if (!playing.length) return status('Keine Loops gefunden: leg pro Spur einen Clip in die Session (am besten in die ausgewählte Szene) oder ins Arrangement.');
  busy = true;
  status(online ? 'Gemini plant den Aufbau …' : 'Ohne Plugin-Schlüssel: Standard-Clubaufbau …');
  try {
    let sections = null;
    let summary = online ? '' : 'Standard-Aufbau (ohne Gemini).';
    if (online) try {
      const res = await post(
        '/api/arrange',
        {
          prompt: (conf.arrPrompt || '').trim() || 'Arrangiere meine Loops zu einem kompletten Club-Track',
          bpm: ctx.tempo,
          key: ctx.key || undefined,
          tracks: tracks
            .filter((t) => t.role && t.role !== 'fx')
            .map((t) => ({ name: t.name, role: t.role, material: t.clipBeats > 0 ? (t.midi ? 'own MIDI pattern' : `own loop "${t.clipName || t.name}"`) : 'empty' })),
        },
        90000,
      );
      if (res.status !== 200) throw new Error(errorText(res));
      const { plan } = JSON.parse(res.body.toString('utf8'));
      sections = layout.cleanSections(plan);
      summary = plan && typeof plan.summary === 'string' ? plan.summary : '';
    } catch (e) {
      // A 4xx (key, account) must be shown; for anything else the club default still gives an arrangement.
      if (/Server 4\d\d/.test(e.message)) throw e;
      status('Gemini nicht erreichbar, Standard-Aufbau: ' + e.message);
    }
    const used = sections || layout.defaultSections(128);
    const bpb = ctx.bpb || 4;
    const startBar = layout.firstFreeBar(ctx.arrEnd, bpb);
    const out = layout.layoutArrangement(used, tracks, startBar, bpb);
    if (!out.placements.length) throw new Error('Nichts zu platzieren: ' + out.skipped.map((s) => s.name + ' (' + s.reason + ')').join(', '));
    const skipped = out.skipped.length ? ' Ausgelassen: ' + out.skipped.map((s) => s.name + ' – ' + s.reason).join('; ') + '.' : '';
    status(`Lege ${out.placements.length} Clips an, ${out.bars} Takte ab Takt ${startBar + 1} …`);
    lastSummary = (summary ? summary + ' ' : '') + `${out.bars} Takte ab Takt ${startBar + 1}, Locators gesetzt. Rückgängig mit Cmd+Z.` + skipped;
    maxAPI.outlet('layout', JSON.stringify({ placements: out.placements, cues: out.cues }));
  } catch (e) {
    status(e.message);
  } finally {
    busy = false;
  }
});

// ---------- Templates (Aufbau-Vorlagen, AI Arranger) ----------
const templates = () => (Array.isArray(conf.templates) ? conf.templates : []);

/** The menu of saved templates (umenu: clear, append, set), the chosen one selected. */
function sendMenu() {
  const list = templates();
  maxAPI.outlet('tplmenu', 'clear');
  if (!list.length) maxAPI.outlet('tplmenu', 'append', '(noch keine Vorlage)');
  for (const t of list) maxAPI.outlet('tplmenu', 'append', layout.templateLabel(t));
  conf.tplSel = Math.max(0, Math.min(list.length - 1, Number(conf.tplSel) || 0));
  maxAPI.outlet('tplmenu', 'set', conf.tplSel);
}

maxAPI.addHandler('tplname', (...args) => {
  conf.tplName = joined(args);
});
maxAPI.addHandler('tplsel', (i) => {
  conf.tplSel = Number(i) || 0;
  save();
  const t = templates()[conf.tplSel];
  if (t) status(`„${t.name}“: ${(t.sections || []).map((x) => `${x.name} ${x.bars}`).join(' · ')} Takte. Spuren: ${(t.tracks || []).filter((x) => (x.ranges || []).length).map((x) => x.name).join(', ')}.`);
});

/** "Als Vorlage speichern": the Live side read the arrangement. */
maxAPI.addHandler('capture', (json) => {
  let set;
  try {
    set = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  const name = (conf.tplName || '').trim() || `Vorlage ${templates().length + 1}`;
  const tpl = layout.templateFromSet(Object.assign({}, set, { savedAt: new Date().toISOString() }), name);
  if (!tpl) return status('Das Arrangement ist leer: eine Vorlage braucht ein fertiges Arrangement (Clips in der Arrangement-Ansicht).');
  const replaced = templates().some((t) => String(t.name).toLowerCase() === tpl.name.toLowerCase());
  const full = !replaced && templates().length >= layout.MAX_TEMPLATES;
  conf.templates = layout.upsertTemplate(templates(), tpl);
  conf.tplSel = 0;
  save();
  sendMenu();
  if (hasKey()) {
    rpc('plugin_save_template', { p_name: tpl.name, p_data: tpl }).then(
      (ok) => ok && status(`Vorlage „${tpl.name}“ gespeichert, auch in LOOPVX (für die App und andere Macs).`),
      () => {},
    );
  }
  status(
    `Vorlage „${tpl.name}“ ${replaced ? 'ersetzt' : 'gespeichert'}: ${tpl.bars} Takte, ${tpl.sections.length} Abschnitte (${tpl.sections.map((x) => x.name).join(', ')}), ${tpl.tracks.length} Spuren.` +
      (full ? ` Die älteste Vorlage ist raus (höchstens ${layout.MAX_TEMPLATES}).` : ''),
  );
});

maxAPI.addHandler('tpldelete', () => {
  const list = templates();
  const t = list[conf.tplSel || 0];
  if (!t) return status('Keine Vorlage ausgewählt.');
  conf.templates = list.filter((x) => x !== t);
  conf.tplSel = 0;
  save();
  sendMenu();
  if (hasKey()) rpc('plugin_delete_template', { p_name: t.name }).catch(() => {});
  status(`Vorlage „${t.name}“ gelöscht.`);
});

/** "Mit Vorlage bauen": scan the set, create what is missing, then lay the session loops out like the template. */
let building = null;
maxAPI.addHandler('tplapply', () => {
  const t = templates()[conf.tplSel || 0];
  if (!t) return status('Erst eine Vorlage speichern oder auswählen.');
  building = { tpl: t, created: false };
  maxAPI.outlet('tplscan');
});
maxAPI.addHandler('tplctx', (json) => {
  if (!building) return;
  let ctx;
  try {
    ctx = JSON.parse(String(json));
  } catch (e) {
    building = null;
    return status('Live-Daten nicht lesbar.');
  }
  const { tpl } = building;
  const missing = layout.missingTracks(tpl, ctx.tracks || []);
  if (missing.length && !building.created) {
    building.created = true;
    status(`Lege ${missing.length} Spuren aus „${tpl.name}“ an …`);
    return maxAPI.outlet('tplensure', JSON.stringify(missing));
  }
  building = null;
  const bpb = ctx.bpb || 4;
  const startBar = layout.firstFreeBar(ctx.arrEnd, bpb);
  const out = layout.layoutFromTemplate(tpl, ctx.tracks || [], startBar, bpb);
  const skipped = out.skipped.length ? ' Ausgelassen: ' + out.skipped.map((x) => x.name + ' – ' + x.reason).join('; ') + '.' : '';
  lastSummary = `Aufbau „${tpl.name}“: ${out.bars} Takte ab Takt ${startBar + 1}, Locators gesetzt. Rückgängig mit Cmd+Z.` + skipped;
  emptyNote = '';
  if (!out.placements.length) {
    // Tracks and locators still help: the user drops loops into the session and builds again.
    emptyNote = `Spuren und Locators aus „${tpl.name}“ stehen. Leg pro Spur einen Loop in die Session oder ins Arrangement und drück noch einmal „Mit Vorlage bauen“.` + skipped;
    status(`Spuren und Locators aus „${tpl.name}“ stehen. Leg pro Spur einen Loop in die Session oder ins Arrangement und drück noch einmal „Mit Vorlage bauen“.` + skipped);
  } else status(`Lege ${out.placements.length} Clips nach „${tpl.name}“ an …`);
  maxAPI.outlet('layout', JSON.stringify({ placements: out.placements, cues: out.cues }));
});

// ---------- Projekte (LOOPVX projects exported to Google Drive, on the Mac through Google Drive for desktop) ----------
const DRIVE_TOP = ['My Drive', 'Meine Ablage', 'Mi unidad', 'Mon Drive', 'Il mio Drive', 'Meu Drive'];

let driveBlocked = false; // macOS refused to list ~/Library/CloudStorage (Live has no access to it)

/**
 * The LOOPVX/Ableton folders Google Drive for desktop has on this Mac: streaming (~/Library/CloudStorage/GoogleDrive-…/My Drive),
 * mirroring (~/My Drive, ~/Google Drive/My Drive), the old Backup and Sync (~/Google Drive) and the older /Volumes mount.
 */
function abletonDirs() {
  driveBlocked = false;
  const bases = [];
  const cloud = path.join(HOME, 'Library', 'CloudStorage');
  try {
    for (const d of fs.readdirSync(cloud)) if (/^GoogleDrive/i.test(d)) bases.push(path.join(cloud, d));
  } catch (e) {
    if (e && (e.code === 'EPERM' || e.code === 'EACCES')) driveBlocked = true;
  }
  bases.push(path.join('/Volumes', 'GoogleDrive'), path.join(HOME, 'Google Drive'), HOME);
  const out = [];
  const seen = new Set();
  const add = (dir) => {
    try {
      if (!seen.has(dir) && fs.statSync(dir).isDirectory()) {
        seen.add(dir);
        out.push(dir);
      }
    } catch (e) {
      if (e && (e.code === 'EPERM' || e.code === 'EACCES')) driveBlocked = true;
    }
  };
  for (const b of bases) {
    if (b !== HOME) add(path.join(b, 'LOOPVX', 'Ableton')); // Backup and Sync: LOOPVX right in "Google Drive"
    let tops = DRIVE_TOP;
    if (b !== HOME) {
      try {
        tops = Array.from(new Set(DRIVE_TOP.concat(fs.readdirSync(b))));
      } catch (e) {
        if (e && (e.code === 'EPERM' || e.code === 'EACCES')) driveBlocked = true;
        continue;
      }
    }
    for (const t of tops) add(path.join(b, t, 'LOOPVX', 'Ableton'));
  }
  return out;
}

/** Folders where an Ableton export from the app may sit unzipped: Downloads, Music/LOOPVX, the desktop. */
function localDirs() {
  return [path.join(HOME, 'Downloads'), path.join(HOME, 'Music', 'LOOPVX'), path.join(HOME, 'Music', 'LOOPVX', 'Ableton'), path.join(HOME, 'Desktop')];
}

/** The project in `folder` (a .als in it), or null; `own` = only LOOPVX exports (they carry Projekt-Info.txt / LIES MICH.txt). */
function projectIn(folder, own) {
  try {
    if (!fs.statSync(folder).isDirectory()) return null;
    const files = fs.readdirSync(folder);
    const als = files.find((f) => /\.als$/i.test(f));
    if (!als) return null;
    if (own && !files.some((f) => /^(Projekt-Info|LIES MICH)\.txt$/i.test(f))) return null;
    return { name: path.basename(folder).replace(/ Project$/, ''), als: path.join(folder, als), at: fs.statSync(path.join(folder, als)).mtimeMs };
  } catch (e) {
    return null;
  }
}

/** Every exported project (a folder with a .als in it), the newest first: Drive's LOOPVX/Ableton, then unzipped exports nearby. */
function findProjects() {
  const list = [];
  const take = (p, where) => {
    if (p && !list.some((x) => x.als === p.als)) list.push(Object.assign(p, { where }));
  };
  const children = (dir) => {
    try {
      return fs.readdirSync(dir).map((n) => path.join(dir, n));
    } catch (e) {
      return [];
    }
  };
  for (const dir of abletonDirs()) for (const f of children(dir)) take(projectIn(f, false), 'drive');
  for (const dir of localDirs()) {
    for (const f of children(dir)) {
      take(projectIn(f, true), 'local');
      // "Tune Ableton/Tune Project/…" when the ZIP was unpacked into a folder of its own
      if (/ableton|loopvx/i.test(path.basename(f))) for (const g of children(f)) take(projectIn(g, true), 'local');
    }
  }
  // the same project in Drive and in Downloads: keep the newer one
  const byName = new Map();
  for (const p of list) {
    const k = p.name.toLowerCase();
    if (!byName.has(k) || byName.get(k).at < p.at) byName.set(k, p);
  }
  return Array.from(byName.values())
    .sort((a, b) => b.at - a.at)
    .slice(0, 40);
}

/** "Afterglow · 28.11." for the menu. */
function projectLabel(p) {
  if (!p.als) return `${p.name} (noch nicht auf dem Mac)`;
  const d = new Date(p.at);
  const day = isFinite(d.getTime()) && p.at > 0 ? ` · ${d.getDate()}.${d.getMonth() + 1}.` : '';
  return p.name + day + (p.where === 'local' ? ' (Download)' : '');
}

let projects = [];
/** The exports the app recorded in LOOPVX (plugin_exports): also listed when Drive for desktop has not brought them to this Mac yet. */
async function cloudExports() {
  if (!hasKey()) return [];
  try {
    return (await rpc('plugin_exports', {})) || [];
  } catch (e) {
    return [];
  }
}
maxAPI.addHandler('projscan', async () => {
  projects = findProjects();
  const local = new Set(projects.map((p) => p.name.toLowerCase()));
  for (const e of await cloudExports()) {
    const name = String(e.name || '').replace(/ Project$/, '');
    if (name && !local.has(name.toLowerCase())) projects.push({ name, als: null, at: Date.parse(e.at) || 0 });
  }
  maxAPI.outlet('projmenu', 'clear');
  if (!projects.length) {
    maxAPI.outlet('projmenu', 'append', '(keine Projekte gefunden)');
    const dirs = abletonDirs();
    return status(
      dirs.length
        ? 'Noch kein Projekt in LOOPVX/Ableton. In der App: Export → „In Google Drive (für die Bridge)“.'
        : driveBlocked
          ? 'macOS lässt Live nicht in den Google-Drive-Ordner schauen: Systemeinstellungen → Datenschutz & Sicherheit → Festplattenvollzugriff → Ableton Live einschalten, Live neu starten.'
          : 'Google Drive für Desktop nicht gefunden: installieren und anmelden, dann in der App Export → „In Google Drive (für die Bridge)“. Oder die ZIP aus der App in „Downloads“ entpacken.',
    );
  }
  for (const p of projects) maxAPI.outlet('projmenu', 'append', projectLabel(p));
  conf.projSel = 0;
  maxAPI.outlet('projmenu', 'set', 0);
  const waiting = projects.filter((p) => !p.als).length;
  status(
    `${projects.length} LOOPVX-Projekt${projects.length === 1 ? '' : 'e'} gefunden. Wählen und „In Live öffnen“.` +
      (waiting ? ` ${waiting} ${waiting === 1 ? 'ist' : 'sind'} erst in Google Drive, noch nicht auf dem Mac.` : '') +
      (driveBlocked ? ' (macOS sperrt den Google-Drive-Ordner für Live: Festplattenvollzugriff für Ableton Live einschalten.)' : ''),
  );
});
maxAPI.addHandler('projsel', (i) => {
  conf.projSel = Number(i) || 0;
  const p = projects[conf.projSel];
  if (p) status(p.als ? `„${p.name}“: ${p.als}` : `„${p.name}“ ist erst in Google Drive, noch nicht auf diesem Mac.`);
});
maxAPI.addHandler('projopen', () => {
  const p = projects[conf.projSel || 0];
  if (!p) return status('Erst „Aktualisieren“ und ein Projekt wählen.');
  if (!p.als) {
    const again = findProjects().find((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (!again) return status(`„${p.name}“ liegt in Google Drive (LOOPVX/Ableton), aber noch nicht auf diesem Mac: Google Drive für Desktop installieren/anmelden und kurz warten, dann „Aktualisieren“.`);
    p.als = again.als;
  }
  status(`Öffne „${p.name}“ in Live … (Live fragt, ob das aktuelle Set gespeichert werden soll)`);
  // A Drive file that is only in the cloud is downloaded when it is opened; Live then opens the set like a double click in the Finder.
  execFile('open', [p.als], (err) => {
    if (err) status(`Konnte „${p.name}“ nicht öffnen: ${err.message}`);
  });
});

/** The templates in LOOPVX (saved on another Mac) join this Mac's, and this Mac's that LOOPVX lacks go up. Offline nothing happens. */
async function pullTemplates() {
  if (!hasKey()) return;
  try {
    const remote = await rpc('plugin_templates', {});
    if (!Array.isArray(remote)) return;
    const merged = layout.mergeTemplates(templates(), remote);
    const known = new Set(remote.map((t) => String(t.name).toLowerCase()));
    for (const t of merged) if (!known.has(String(t.name).toLowerCase())) await rpc('plugin_save_template', { p_name: t.name, p_data: t }).catch(() => {});
    conf.templates = merged;
    save();
    sendMenu();
  } catch (e) {
    /* offline: the templates on this Mac still work */
  }
}

/** "In der LOOPVX-App trainieren": opens the app's AI Songtext in the browser (training lives in the app). */
maxAPI.addHandler('openapp', (target) => {
  const what = ['songtext', 'vocals', 'arranger'].indexOf(String(target)) >= 0 ? String(target) : 'songtext';
  execFile('open', [`${BASE}/?open=${what}`], (err) => {
    if (err) status(`Browser nicht geöffnet: ${err.message}. Die App: ${BASE}`);
  });
  status(`LOOPVX öffnet im Browser (${what === 'songtext' ? 'AI Songtext: „Dein Stil trainieren“' : what}).`);
});

// ---------- Live → LOOPVX ----------
maxAPI.addHandler('sendset', async (json) => {
  if (needKey()) return;
  let set;
  try {
    set = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  status(`Schicke „${set.name}“ an LOOPVX …`);
  try {
    const id = await rpc('plugin_send_project', { p_name: set.name, p_data: set });
    if (!id) throw new Error('LOOPVX hat das Set nicht angenommen (Schlüssel ungültig oder über 4 MB).');
    const tracks = (set.tracks || []).filter((t) => (t.clips || []).length).length;
    status(`„${set.name}“ ist in LOOPVX (${tracks} ${tracks === 1 ? "Spur" : "Spuren"}): in der App unter Projekte → „Aus Ableton“ öffnen.`);
  } catch (e) {
    status(e.message);
  }
});

// ---------- Songtext page: hook ideas from Gemini (api/lyrics), then onto the Vocals page ----------
const LANGS = ['de', 'en', 'es', 'pt'];
const SONG_GENRES = ['hard-techno', 'techno', 'schranz', 'melodic-techno', 'trance'];
const SONG_LINES = [4, 8, 16];
let ideas = [];
let saved = []; // the song texts saved in LOOPVX (app or Bridge)
let ideaSel = 0;
const menuItems = () => ideas.concat(saved.map((t) => ({ title: '★ ' + t.title, lines: String(t.text || '').split('\n').filter((l) => l.trim()), stylePrompt: '' })));
async function pullSongtexts() {
  if (!hasKey()) return;
  try {
    saved = (await rpc('plugin_songtexts', {})) || [];
    sendIdeas();
  } catch (e) {
    /* offline */
  }
}
/** The LOOPVX song texts marked for training in the app, at most 6 of 1200 characters (like the app's inspirationOf). */
const trainingTexts = () =>
  saved
    .filter((t) => t && t.training && typeof t.text === 'string' && t.text.trim())
    .slice(0, 6)
    .map((t) => t.text.trim().slice(0, 1200));
let ideasBusy = false;
maxAPI.addHandler('theme', (...args) => {
  conf.songTheme = joined(args);
  save();
  maxAPI.outlet('themeset', conf.songTheme);
});
maxAPI.addHandler('slang', (i) => {
  conf.songLang = LANGS[Math.max(0, Math.min(LANGS.length - 1, Number(i) || 0))];
});
maxAPI.addHandler('sgenre', (i) => {
  conf.songGenre = SONG_GENRES[Math.max(0, Math.min(SONG_GENRES.length - 1, Number(i) || 0))];
});
maxAPI.addHandler('slines', (i) => {
  conf.songLines = SONG_LINES[Math.max(0, Math.min(SONG_LINES.length - 1, Number(i) || 0))];
});
/** The ideas in the menu, the chosen one's lines in the text box. */
function sendIdeas() {
  const items = menuItems();
  maxAPI.outlet('ideamenu', 'clear');
  if (!items.length) maxAPI.outlet('ideamenu', 'append', '(noch keine Ideen: „Ideen“ drücken)');
  // "HEAT · Reim AABB" (the window shows the part after " · " small); the server reads the scheme from the line ends
  for (const i of items) maxAPI.outlet('ideamenu', 'append', i.rhyme ? `${i.title} · Reim ${i.rhyme}` : i.title);
  ideaSel = Math.max(0, Math.min(items.length - 1, ideaSel));
  maxAPI.outlet('ideamenu', 'set', ideaSel);
  maxAPI.outlet('ideatext', items.length ? items[ideaSel].lines.join(' / ') : '');
}
async function askIdeas(more) {
  if (ideasBusy || needKey()) return;
  ideasBusy = true;
  const lines = conf.songLines || 4;
  status('Gemini schreibt Text-Ideen …');
  try {
    const res = await post(
      '/api/lyrics',
      {
        theme: conf.songTheme || '',
        language: conf.songLang || 'de',
        genre: conf.songGenre || 'hard-techno',
        vocalsOnly: conf.vocalsOnly !== false,
        lines,
        count: lines <= 4 ? 4 : lines <= 8 ? 3 : 2,
        avoid: more ? ideas.map((i) => i.title) : [],
        // the texts the app trains with ("Dein Stil trainieren"), newest first: the Bridge's ideas rhyme in the same style
        inspiration: trainingTexts(),
      },
      90000,
    );
    if (res.status !== 200) throw new Error(errorText(res));
    const got = (JSON.parse(res.body.toString('utf8')).ideas || []).filter((i) => i && i.title && Array.isArray(i.lines) && i.lines.length);
    if (!got.length) throw new Error('Keine Ideen erhalten, bitte noch einmal.');
    if (more) ideas = ideas.concat(got);
    else {
      ideas = got;
      ideaSel = 0;
    }
    if (more) ideaSel = ideas.length - got.length;
    sendIdeas();
    status(
      `${got.length} Ideen. Im Menü wählen, dann „Übernehmen“ (ersetzt den Text auf der Seite Vocals) oder „Anhängen“. ` +
        'Tipp: In der LOOPVX-App unter „Dein Stil trainieren“ deine Lieblingstexte einfügen, dann reimen die Ideen in deinem Stil.',
    );
  } catch (e) {
    status(e.message);
  } finally {
    ideasBusy = false;
  }
}
maxAPI.addHandler('ideas', () => askIdeas(false));
maxAPI.addHandler('moreideas', () => askIdeas(true));
maxAPI.addHandler('ideasel', (i) => {
  const items = menuItems();
  if (!items.length) return;
  ideaSel = Math.max(0, Math.min(items.length - 1, Number(i) || 0));
  maxAPI.outlet('ideatext', items[ideaSel].lines.join(' / '));
});
maxAPI.addHandler('songrefresh', () => pullSongtexts());
/** "In LOOPVX speichern": the Vocals page's text as a song text in LOOPVX (the app's AI Songtext lists it). */
maxAPI.addHandler('songsave', async () => {
  if (needKey()) return;
  const text = (conf.lyrics || '').split(/\s+\/\s+/).join('\n').trim();
  if (!text) return status('Auf der Seite Vocals steht noch kein Text.');
  const pick = ideas.find((i) => text.indexOf(i.lines[0]) >= 0);
  const title = pick ? pick.title : text.split('\n')[0].slice(0, 40);
  try {
    const id = await rpc('plugin_save_songtext', { p_title: title, p_text: text, p_language: conf.songLang || 'de' });
    if (!id) throw new Error('LOOPVX hat den Text nicht angenommen.');
    status(`„${title}“ ist in LOOPVX gespeichert (App: AI Songtext → Gespeicherte Songtexte).`);
    await pullSongtexts();
  } catch (e) {
    status(e.message);
  }
});
/** "Übernehmen" (replace) / "Anhängen": the idea's lines into the Vocals page's text, its style prompt into "Stil" when that is empty or on replace. */
function useIdea(append) {
  const i = menuItems()[ideaSel];
  if (!i) return status('Erst Ideen holen und eine im Menü wählen.');
  const text = i.lines.join(' / ');
  const had = (conf.lyrics || '').trim();
  conf.lyrics = append && had ? `${had} / ${text}` : text;
  if (i.stylePrompt && (!append || !(conf.prompt || '').trim())) conf.prompt = i.stylePrompt;
  save();
  maxAPI.outlet('lyricsset', conf.lyrics);
  if (conf.prompt) maxAPI.outlet('promptset', conf.prompt);
  status(`„${i.title}“ liegt auf der Seite Vocals${append && had ? ' (angehängt)' : ''}: dort „Generieren“.`);
}
maxAPI.addHandler('ideause', () => useIdea(false));
maxAPI.addHandler('ideaappend', () => useIdea(true));

// ---------- MIDI page: basic drum and synth clips (no network) ----------
const PLEN = [1, 2, 4, 8];
maxAPI.addHandler('genre', (i) => {
  conf.genre = patterns.GENRES[Math.max(0, Math.min(patterns.GENRES.length - 1, Number(i) || 0))];
});
maxAPI.addHandler('plen', (i) => {
  conf.plen = PLEN[Math.max(0, Math.min(PLEN.length - 1, Number(i) || 0))];
});
maxAPI.addHandler('ptarget', (i) => {
  conf.ptarget = Number(i) === 1 ? 'arrangement' : 'session';
});
let seed = (Date.now() % 100000) + 1;
/** js has read the selected track: make the notes and send the clip back. */
maxAPI.addHandler('pattern', (json) => {
  let c;
  try {
    c = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  const synth = patterns.SYNTH_KINDS.indexOf(c.kind) >= 0;
  if (!synth && patterns.DRUM_KINDS.indexOf(c.kind) < 0) return status('Unbekanntes Muster: ' + c.kind);
  const bars = conf.plen || 4;
  const genre = conf.genre || 'hard-techno';
  const bpb = c.bpb || 4;
  // drums sit on the Drum Rack's pads or on C3 (a Simpler); a synth clip follows the set's key (Live's Scale, else C minor)
  const notes = synth ? patterns.synthPattern(genre, c.kind, c.root, c.minor !== false, bars, seed++) : patterns.drumPattern(c.kind, bars, !!c.rack);
  const out = {
    track: c.track,
    trackName: c.name,
    slot: c.slot || 0,
    target: conf.ptarget || 'session',
    time: c.time || 0,
    bpb,
    beats: bars * 4, // the patterns are 4/4 (hard techno is): quarter-note beats
    rack: !!c.rack,
    synth,
    name: patterns.clipName(c.kind, genre, synth ? c.key : null),
    notes: notes.map((n) => ({ pitch: n.pitch, time: n.time, duration: n.duration, velocity: n.velocity })),
  };
  maxAPI.outlet('placeclip', JSON.stringify(out));
});

// the window (loopvx-ui.html in [jweb]) is loaded from this script's folder: the device folder may have spaces ("User Library")
maxAPI.outlet('uiurl', encodeURI('file://' + path.join(__dirname, 'loopvx-ui.html')));
maxAPI.outlet('ready');
