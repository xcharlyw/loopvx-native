// LOOPVX AI Arranger for Ableton Live: the pure part. Which track of the Live set plays which role, how Gemini's plan
// (api/arrange.ts, the same one the app uses) is checked, and where each track's session loop is copied in the arrangement.
// Plain ES5 + CommonJS so the device's [node.script] can require it and jest can test it (tests/abletonLayout.test.ts).
// Mirrors the app's arranger (src/lib/arranger.ts SPANS / playRanges, src/lib/arrangePlan.ts parsePlan).
'use strict';

var TYPES = ['intro', 'build', 'drop', 'break', 'outro'];
var ROLES = ['drums', 'bass', 'lead', 'pad', 'kickLoop', 'topLoop', 'synthLoop', 'vocal', 'layer'];
var LIMITS = { maxSections: 16, minBars: 4, maxBars: 64, maxTotal: 256 };
var LABEL = { intro: 'Intro', build: 'Build-up', drop: 'Drop', break: 'Break', outro: 'Outro' };

// Where a role plays inside a section, as a fraction of it (section ids: a second drop/build is drop2/build2).
var SPANS = {
  drums: { intro: [0, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 1] },
  kickLoop: { intro: [0, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 1] },
  bass: { build: [0.5, 1], drop: [0, 1], build2: [0.5, 1], drop2: [0, 1], outro: [0, 0.5] },
  topLoop: { intro: [0.5, 1], build: [0, 1], drop: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 0.5] },
  synthLoop: { build: [0.5, 1], drop: [0, 1], break: [0, 1], build2: [0, 1], drop2: [0, 1], outro: [0, 0.5] },
  lead: { build: [0.5, 1], drop: [0, 1], break: [0, 1], build2: [0, 1], drop2: [0, 1] },
  pad: { build: [0.5, 1], break: [0, 1], build2: [0, 1], outro: [0, 0.5] },
  vocal: { break: [0.25, 1], drop: [0.25, 0.75], drop2: [0, 0.5] },
  layer: { drop: [0, 1], drop2: [0, 1] }
};

function words(name) {
  return String(name || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9äöüß]+/)
    .filter(Boolean);
}

function has(ws, list) {
  for (var i = 0; i < ws.length; i++) {
    for (var j = 0; j < list.length; j++) {
      var w = list[j];
      if (w.charAt(w.length - 1) === '*' ? ws[i].indexOf(w.slice(0, -1)) === 0 : ws[i] === w) return true;
    }
  }
  return false;
}

/**
 * The role of a Live track, read from its name like the app's library types; 'fx' for impacts / risers (placed on the drops, not
 * arranged by Gemini), null for a track the arranger leaves alone (a reference, a return, an unnamed MIDI track without a loop).
 */
function roleFromName(name, midi) {
  var ws = words(name);
  if (has(ws, ['ref', 'reference', 'referenz'])) return null;
  if (has(ws, ['fx', 'impact*', 'riser*', 'uplift*', 'downlift*', 'sweep*', 'crash*', 'boom', 'noise'])) return 'fx';
  if (has(ws, ['vocal*', 'vox', 'voc', 'voice', 'stimme', 'acapella', 'chop*', 'hook'])) return 'vocal';
  if (has(ws, ['kick*', 'bd', 'bassdrum*', 'kik'])) return midi ? 'drums' : 'kickLoop';
  if (has(ws, ['drum*', 'beat*', '909', '808'])) return midi ? 'drums' : 'kickLoop';
  if (has(ws, ['perc*', 'ride*', 'shaker*', 'tom*', 'conga*', 'cymbal*'])) return 'layer';
  if (has(ws, ['top*', 'hat*', 'hihat*', 'hh', 'oh', 'ch', 'groove*', 'clap*', 'snare*', 'rim*'])) return 'topLoop';
  if (has(ws, ['bass*', 'rumble*', 'sub', 'reese*'])) return 'bass';
  if (has(ws, ['pad*', 'chord*', 'atmo*', 'ambient', 'string*'])) return midi ? 'pad' : 'synthLoop';
  if (has(ws, ['synth*', 'lead*', 'stab*', 'screech*', 'arp*', 'pluck*', 'hoover*', 'acid*', 'melod*', 'seq*', 'key*', 'riff*'])) return midi ? 'lead' : 'synthLoop';
  return midi ? 'lead' : 'synthLoop';
}

/** The plan's sections, checked like the app's parsePlan: known types, 4..64 bars in steps of 4, at most 256 bars, a drop. */
function cleanSections(raw) {
  var out = [];
  var total = 0;
  var list = raw && raw.sections && raw.sections.length ? raw.sections : [];
  for (var i = 0; i < list.length && out.length < LIMITS.maxSections; i++) {
    var it = list[i] || {};
    var type = TYPES.indexOf(it.type) >= 0 ? it.type : null;
    var n = Number(it.bars);
    if (!type || !isFinite(n)) continue;
    var bars = Math.min(LIMITS.maxBars, Math.max(LIMITS.minBars, Math.round(n / 4) * 4), LIMITS.maxTotal - total);
    if (bars < LIMITS.minBars) break;
    var mute = [];
    var m = it.mute && it.mute.length ? it.mute : [];
    for (var k = 0; k < m.length; k++) if (ROLES.indexOf(m[k]) >= 0 && mute.indexOf(m[k]) < 0) mute.push(m[k]);
    var name = typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 24) : null;
    out.push({ type: type, bars: bars, name: name, mute: mute });
    total += bars;
  }
  for (var d = 0; d < out.length; d++) if (out[d].type === 'drop') return out;
  return null;
}

/** A club structure when there is no usable plan (Gemini down): intro, build, drop, break, build, drop, outro. */
function defaultSections(bars) {
  var long = (bars || 128) >= 128;
  var s = long ? [16, 8, 32, 16, 8, 32, 16] : [8, 8, 16, 8, 8, 8, 8];
  var t = ['intro', 'build', 'drop', 'break', 'build', 'drop', 'outro'];
  var out = [];
  for (var i = 0; i < t.length; i++) out.push({ type: t[i], bars: s[i], name: null, mute: [] });
  return out;
}

/** Sections in bars with their ids (drop2/build2 for the second ones) and labels for the locators. */
function layoutSections(sections) {
  var out = [];
  var seen = {};
  var count = {};
  var at = 0;
  var i;
  for (i = 0; i < sections.length; i++) count[sections[i].type] = (count[sections[i].type] || 0) + 1;
  for (i = 0; i < sections.length; i++) {
    var sec = sections[i];
    var n = (seen[sec.type] = (seen[sec.type] || 0) + 1);
    var id = sec.type === 'drop' && n > 1 ? 'drop2' : sec.type === 'build' && n > 1 ? 'build2' : sec.type;
    var label = sec.name || (count[sec.type] > 1 ? LABEL[sec.type] + ' ' + n : LABEL[sec.type]);
    out.push({ id: id, type: sec.type, label: label, start: at, bars: sec.bars, mute: sec.mute || [] });
    at += sec.bars;
  }
  return out;
}

/** The bar ranges a role plays in one section: its span, then the pre-drop gap for kick and bass and the vocal chops in a drop. */
function rangesFor(role, secs, index, clipBars) {
  var sec = secs[index];
  var span = SPANS[role] && SPANS[role][sec.id];
  if (!span || sec.mute.indexOf(role) >= 0) return [];
  var start = sec.start + Math.round(sec.bars * span[0]);
  var length = Math.round(sec.bars * span[1]) - Math.round(sec.bars * span[0]);
  if (length <= 0) return [];
  var next = secs[index + 1];
  var intoDrop = !!next && next.type === 'drop' && start + length >= next.start;
  if ((role === 'kickLoop' || role === 'drums' || role === 'bass') && intoDrop && length >= 4) return [{ start: start, length: length - 1 }];
  if (role === 'vocal' && sec.type === 'drop' && length > 4 && clipBars <= 4) {
    var out = [];
    for (var at = 0; at < length; at += 8) out.push({ start: start + at, length: Math.min(4, length - at) });
    return out;
  }
  return [{ start: start, length: length }];
}

/**
 * Where each track's loop goes. `tracks`: [{ index, name, role, clipBeats }] (clipBeats = the session clip's length, 0 = none);
 * `startBar`: the first bar of the new arrangement (after whatever is already in it); `beatsPerBar`: the song's time signature.
 * Copies are tiled at the loop's own length and never run past a range (Live cannot cut a copied clip): a loop longer than a
 * range is left out there. Effects (role 'fx', one or two bars) land on the first bar of every drop.
 */
function layoutArrangement(sections, tracks, startBar, beatsPerBar) {
  var bpb = beatsPerBar || 4;
  var secs = layoutSections(sections);
  var placements = [];
  var skipped = [];
  var cues = [];
  var i;
  for (i = 0; i < secs.length; i++) cues.push({ at: (startBar + secs[i].start) * bpb, name: secs[i].label });
  for (var t = 0; t < tracks.length; t++) {
    var tr = tracks[t];
    if (!tr.role) continue;
    if (!(tr.clipBeats > 0)) {
      skipped.push({ index: tr.index, name: tr.name, reason: 'kein Clip in der Session' });
      continue;
    }
    var clipBars = tr.clipBeats / bpb;
    var placed = 0;
    if (tr.role === 'fx') {
      if (clipBars > 2) {
        skipped.push({ index: tr.index, name: tr.name, reason: 'Effekt-Clip länger als 2 Takte' });
        continue;
      }
      for (i = 0; i < secs.length; i++) {
        if (secs[i].type === 'drop' && i > 0) {
          placements.push({ index: tr.index, at: (startBar + secs[i].start) * bpb });
          placed++;
        }
      }
      continue;
    }
    var tooLong = false;
    for (i = 0; i < secs.length; i++) {
      var rs = rangesFor(tr.role, secs, i, clipBars);
      for (var r = 0; r < rs.length; r++) {
        if (clipBars > rs[r].length + 1e-6) {
          tooLong = true;
          continue;
        }
        for (var at = rs[r].start; at + clipBars <= rs[r].start + rs[r].length + 1e-6; at += clipBars) {
          placements.push({ index: tr.index, at: (startBar + at) * bpb });
          placed++;
        }
      }
    }
    if (!placed) skipped.push({ index: tr.index, name: tr.name, reason: tooLong ? 'Loop länger als seine Abschnitte' : 'spielt in diesem Aufbau nicht' });
  }
  var total = 0;
  for (i = 0; i < secs.length; i++) total += secs[i].bars;
  placements.sort(function (a, b) {
    return a.at - b.at || a.index - b.index;
  });
  return { placements: placements, cues: cues, skipped: skipped, bars: total, startBar: startBar };
}

/** The first bar after everything already in the arrangement (beats → whole bars), so nothing there is overwritten. */
function firstFreeBar(arrangementEndBeats, beatsPerBar) {
  var bpb = beatsPerBar || 4;
  return Math.max(0, Math.ceil((Number(arrangementEndBeats) || 0) / bpb - 1e-6));
}

/** "F minor" from Live's root note (0 = C) and scale name; null when Live gives none. */
function keyName(rootNote, scaleName) {
  var names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var r = Number(rootNote);
  if (!isFinite(r) || r < 0 || r > 11) return null;
  var s = String(scaleName || '').toLowerCase();
  var mode = /minor|moll|aeolian|dorian|phrygian/.test(s) ? 'minor' : /major|dur|ionian|lydian|mixolydian/.test(s) ? 'major' : 'minor';
  return names[r] + ' ' + mode;
}

module.exports = {
  ROLES: ROLES,
  roleFromName: roleFromName,
  cleanSections: cleanSections,
  defaultSections: defaultSections,
  layoutSections: layoutSections,
  layoutArrangement: layoutArrangement,
  firstFreeBar: firstFreeBar,
  keyName: keyName
};
