// LOOPVX Ableton devices: the network side, run by [node.script] inside AI Vocals and AI Arranger.
// It keeps the settings (plugin key, last texts) in a small file, calls the app's server functions on loopvx-native.vercel.app
// with the plugin key (header x-loopvx-plugin, see api/_lib/auth.ts) and hands the results to [js loopvx-live.js], which
// creates the clips in Live. No secrets here: the Gemini / ElevenLabs keys stay on the server.
'use strict';
const maxAPI = require('max-api');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const layout = require('./loopvx-layout.js');

// LOOPVX_BASE only for tests (tests/abletonNet.test.ts runs this file against a local server).
const BASE = process.env.LOOPVX_BASE || 'https://loopvx-native.vercel.app';
const web = BASE.indexOf('http:') === 0 ? require('http') : https;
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
    req.on('error', reject);
    req.end(data);
  });
}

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
  status('Schlüssel gespeichert. Gilt für beide Geräte.');
});
maxAPI.addHandler('prompt', (...args) => {
  conf.prompt = joined(args);
  save();
});
maxAPI.addHandler('lyrics', (...args) => {
  conf.lyrics = joined(args);
  save();
});
maxAPI.addHandler('arrprompt', (...args) => {
  conf.arrPrompt = joined(args);
  save();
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
  if (conf.prompt) maxAPI.outlet('promptset', conf.prompt);
  if (conf.lyrics) maxAPI.outlet('lyricsset', conf.lyrics);
  if (conf.arrPrompt) maxAPI.outlet('arrpromptset', conf.arrPrompt);
  status(conf.key ? 'Bereit.' : 'Plugin-Schlüssel eintragen (App → Optionen → Ableton-Plugins …).');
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
  if (!ctx.track) return status('Das Gerät muss auf einer Audiospur liegen.');
  if (ctx.midi) return status('Das ist eine MIDI-Spur: leg AI Vocals auf eine Audiospur.');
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
/** The Live side reports how many copies Live really made. */
maxAPI.addHandler('done', (made, total) => {
  const m = Number(made) || 0;
  status(m ? `${m} Clips angelegt. ${lastSummary}` : 'Live hat keine Clips angelegt (Session-Clips nötig, Live 11 oder neuer).');
});
maxAPI.addHandler('arrange', async (json) => {
  if (busy || needKey()) return;
  let ctx;
  try {
    ctx = JSON.parse(String(json));
  } catch (e) {
    return status('Live-Daten nicht lesbar.');
  }
  const tracks = (ctx.tracks || []).map((t) => ({ index: t.index, name: t.name, clipBeats: t.clipBeats, clipName: t.clipName, role: layout.roleFromName(t.name, t.midi), midi: t.midi }));
  const playing = tracks.filter((t) => t.role && t.clipBeats > 0);
  if (!playing.length) return status('Keine Loops gefunden: leg pro Spur einen Clip in die Session (am besten in die ausgewählte Szene).');
  busy = true;
  status('Gemini plant den Aufbau …');
  try {
    let sections = null;
    let summary = '';
    try {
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

maxAPI.outlet('ready');
