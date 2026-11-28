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

/** True when the name says nothing about the sound: Live's own "3 Audio", "1-MIDI", "Audio", a bare number. */
function plainName(name) {
  var ws = words(name);
  for (var i = 0; i < ws.length; i++) if (!/^\d+$/.test(ws[i]) && ws[i] !== 'audio' && ws[i] !== 'midi' && ws[i] !== 'spur' && ws[i] !== 'track') return false;
  return true;
}

/** The role of a track, from its name, or from its loop's name when the track still has Live's default name ("3 Audio" playing "Kick Loop 150"). */
function trackRole(name, midi, clipName) {
  if (plainName(name) && clipName && !plainName(clipName)) return roleFromName(clipName, midi);
  return roleFromName(name, midi);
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


// ---------- Templates (Aufbau-Vorlagen) ----------
// A template is the shape of a finished arrangement: the tracks (name, audio/MIDI, colour, role), the sections (from the locators, else
// 8-bar phrases where what plays changes) and, bar for bar, when each track plays. Applying it to a new set creates the missing
// tracks, sets the locators and tiles each track's session loop into exactly those bars. At most MAX_TEMPLATES are kept.

var MAX_TEMPLATES = 20;

function nameKey(name) {
  return words(name).join(' ');
}

/** Bar ranges [start, length] from clip spans in beats, relative to `originBeat`, merged where they touch. */
function barRanges(clips, originBeat, bpb) {
  var spans = [];
  for (var i = 0; i < clips.length; i++) {
    var a = Math.floor((clips[i][0] - originBeat) / bpb + 1e-6);
    var b = Math.ceil((clips[i][1] - originBeat) / bpb - 1e-6);
    if (b > a && b > 0) spans.push([Math.max(0, a), b]);
  }
  spans.sort(function (x, y) {
    return x[0] - y[0];
  });
  var out = [];
  for (var j = 0; j < spans.length; j++) {
    var last = out[out.length - 1];
    if (last && spans[j][0] <= last[0] + last[1]) last[1] = Math.max(last[1], spans[j][1] - last[0]);
    else out.push([spans[j][0], spans[j][1] - spans[j][0]]);
  }
  return out;
}

function playsIn(ranges, start, bars) {
  var covered = 0;
  for (var i = 0; i < ranges.length; i++) {
    var a = Math.max(start, ranges[i][0]);
    var b = Math.min(start + bars, ranges[i][0] + ranges[i][1]);
    if (b > a) covered += b - a;
  }
  return covered * 2 >= bars;
}

/** The section type a locator name says ("Drop 2" → drop), else what plays: kick and more = drop, no kick = break. */
function sectionType(name, index, count, kickPlays, anyPlays) {
  var ws = words(name);
  if (has(ws, ['intro*'])) return 'intro';
  if (has(ws, ['outro*', 'end', 'ende'])) return 'outro';
  if (has(ws, ['break*', 'breakdown*', 'bridge'])) return 'break';
  if (has(ws, ['build*', 'buildup*', 'riser*', 'aufbau'])) return 'build';
  if (has(ws, ['drop*', 'peak', 'main', 'hook'])) return 'drop';
  if (index === 0) return 'intro';
  if (index === count - 1) return 'outro';
  return kickPlays ? 'drop' : anyPlays ? 'break' : 'break';
}

/**
 * A template from the Live set: `set` = { name, bpb, tempo, key, cues: [{time, name}], tracks: [{name, midi, color, clips: [[startBeat, endBeat]]}] }.
 * Null when the arrangement is empty.
 */
function templateFromSet(set, name) {
  var bpb = set.bpb || 4;
  var tracks = set.tracks || [];
  var origin = Infinity;
  var end = 0;
  var i;
  for (i = 0; i < tracks.length; i++) {
    for (var c = 0; c < (tracks[i].clips || []).length; c++) {
      origin = Math.min(origin, tracks[i].clips[c][0]);
      end = Math.max(end, tracks[i].clips[c][1]);
    }
  }
  if (!isFinite(origin) || end <= origin) return null;
  origin = Math.floor(origin / bpb + 1e-6) * bpb;
  var bars = Math.ceil((end - origin) / bpb - 1e-6);
  var outTracks = [];
  for (i = 0; i < tracks.length; i++) {
    var t = tracks[i];
    outTracks.push({ name: String(t.name || 'Spur ' + (i + 1)).slice(0, 40), midi: !!t.midi, color: Number(t.color) || 0, role: roleFromName(t.name, t.midi), ranges: barRanges(t.clips || [], origin, bpb) });
  }
  // sections: the locators inside the arrangement, else 8-bar phrases where the set of playing tracks changes
  var starts = [];
  var cues = (set.cues || []).slice().sort(function (a, b) {
    return a.time - b.time;
  });
  for (i = 0; i < cues.length; i++) {
    var bar = Math.round((cues[i].time - origin) / bpb);
    if (bar >= 0 && bar < bars && (!starts.length || starts[starts.length - 1].start !== bar)) starts.push({ start: bar, name: String(cues[i].name || '').trim().slice(0, 24) });
  }
  if (starts.length < 2) {
    starts = [];
    var prev = null;
    for (var at = 0; at < bars; at += 8) {
      var sig = '';
      for (var k = 0; k < outTracks.length; k++) sig += playsIn(outTracks[k].ranges, at, Math.min(8, bars - at)) ? '1' : '0';
      if (sig !== prev) starts.push({ start: at, name: '' });
      prev = sig;
    }
  }
  if (!starts.length || starts[0].start > 0) starts.unshift({ start: 0, name: '' });
  var sections = [];
  for (i = 0; i < starts.length; i++) {
    var len = (i + 1 < starts.length ? starts[i + 1].start : bars) - starts[i].start;
    if (len <= 0) continue;
    var kick = false;
    var any = false;
    for (var q = 0; q < outTracks.length; q++) {
      if (!playsIn(outTracks[q].ranges, starts[i].start, len)) continue;
      any = true;
      if (outTracks[q].role === 'kickLoop' || outTracks[q].role === 'drums') kick = true;
    }
    var type = sectionType(starts[i].name, i, starts.length, kick, any);
    sections.push({ name: starts[i].name || LABEL[type], type: type, start: starts[i].start, bars: len });
  }
  return { name: String(name || 'Vorlage').trim().slice(0, 32) || 'Vorlage', bpm: Number(set.tempo) || null, key: set.key || null, bpb: bpb, bars: bars, sections: sections, tracks: outTracks, savedAt: set.savedAt || null };
}

/** The list with `tpl` in it: the same name (any case) replaces, the newest first, at most MAX_TEMPLATES (the oldest go). */
function upsertTemplate(list, tpl) {
  var key = tpl.name.toLowerCase();
  var out = [tpl];
  for (var i = 0; i < (list || []).length && out.length < MAX_TEMPLATES; i++) if (String(list[i].name).toLowerCase() !== key) out.push(list[i]);
  return out;
}

/**
 * Which template track each Live track plays: tracks with a loop first (by name, then by role), then the empty ones, so an empty
 * track left from an earlier build never takes the place of a track that can play it.
 */
function matchTemplate(tpl, liveTracks) {
  var used = {};
  var map = {};
  function pass(list, byRole) {
    for (var i = 0; i < list.length; i++) {
      if (map[list[i].index] !== undefined) continue;
      var role = byRole ? trackRole(list[i].name, list[i].midi, list[i].clipName) : null;
      for (var j = 0; j < tpl.tracks.length; j++) {
        if (used[j]) continue;
        var hit = byRole ? role && tpl.tracks[j].role === role && tpl.tracks[j].ranges.length : nameKey(tpl.tracks[j].name) === nameKey(list[i].name);
        if (hit) {
          used[j] = true;
          map[list[i].index] = j;
          break;
        }
      }
    }
  }
  var full = [];
  var empty = [];
  for (var i = 0; i < liveTracks.length; i++) (liveTracks[i].clipBeats > 0 ? full : empty).push(liveTracks[i]);
  pass(full, false);
  pass(full, true);
  pass(empty, false);
  pass(empty, true);
  return map;
}

/**
 * The template tracks no track of the set plays yet (not by name, not by role), to create before the loops go in. A template track
 * that never plays is left out. (Matching by name only created an empty "Kick 1" next to the user's "Kick", which then took the
 * template's place, and the user's loop was skipped as "not in the template".)
 */
function missingTracks(tpl, liveTracks) {
  var map = matchTemplate(tpl, liveTracks);
  var taken = {};
  for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) taken[map[k]] = true;
  var out = [];
  for (var j = 0; j < tpl.tracks.length; j++) {
    if (taken[j] || !tpl.tracks[j].ranges.length) continue;
    out.push({ name: tpl.tracks[j].name, midi: tpl.tracks[j].midi, color: tpl.tracks[j].color });
  }
  return out;
}

/** Placements and locators for a template: each matched track's loop tiled into the template track's bars, from `startBar`. */
function layoutFromTemplate(tpl, tracks, startBar, beatsPerBar) {
  var bpb = beatsPerBar || 4;
  var map = matchTemplate(tpl, tracks);
  var placements = [];
  var skipped = [];
  var cues = [];
  var i;
  for (i = 0; i < tpl.sections.length; i++) cues.push({ at: (startBar + tpl.sections[i].start) * bpb, name: tpl.sections[i].name });
  for (var t = 0; t < tracks.length; t++) {
    var tr = tracks[t];
    var j = map[tr.index];
    if (j === undefined) {
      if (tr.clipBeats > 0) skipped.push({ index: tr.index, name: tr.name, reason: 'nicht in der Vorlage' });
      continue;
    }
    if (!(tr.clipBeats > 0)) continue;
    var clipBars = tr.clipBeats / bpb;
    var placed = 0;
    var ranges = tpl.tracks[j].ranges;
    for (var r = 0; r < ranges.length; r++) {
      for (var at = ranges[r][0]; at + clipBars <= ranges[r][0] + ranges[r][1] + 1e-6; at += clipBars) {
        placements.push({ index: tr.index, at: (startBar + at) * bpb });
        placed++;
      }
    }
    if (!placed) skipped.push({ index: tr.index, name: tr.name, reason: ranges.length ? 'Loop länger als seine Teile in der Vorlage' : 'spielt in der Vorlage nicht' });
  }
  placements.sort(function (a, b) {
    return a.at - b.at || a.index - b.index;
  });
  return { placements: placements, cues: cues, skipped: skipped, bars: tpl.bars, startBar: startBar };
}

/** This Mac's templates and the ones in LOOPVX together: one per name (any case), the newer `savedAt` wins, newest first, at most 20. */
function mergeTemplates(local, remote) {
  var by = {};
  var all = (local || []).concat(remote || []);
  for (var i = 0; i < all.length; i++) {
    var t = all[i];
    if (!t || typeof t.name !== 'string' || !t.sections || !t.tracks) continue;
    var k = t.name.toLowerCase();
    if (!by[k] || String(t.savedAt || '') > String(by[k].savedAt || '')) by[k] = t;
  }
  var out = [];
  for (var key in by) if (Object.prototype.hasOwnProperty.call(by, key)) out.push(by[key]);
  out.sort(function (a, b) {
    return String(b.savedAt || '') < String(a.savedAt || '') ? -1 : String(b.savedAt || '') > String(a.savedAt || '') ? 1 : 0;
  });
  return out.slice(0, MAX_TEMPLATES);
}

/** "Hard Techno Club · 144 Takte · 9 Spuren" for the menu. */
function templateLabel(tpl) {
  return tpl.name + ' · ' + tpl.bars + ' Takte · ' + tpl.tracks.length + ' Spuren';
}

module.exports = {
  MAX_TEMPLATES: MAX_TEMPLATES,
  barRanges: barRanges,
  templateFromSet: templateFromSet,
  upsertTemplate: upsertTemplate,
  matchTemplate: matchTemplate,
  missingTracks: missingTracks,
  layoutFromTemplate: layoutFromTemplate,
  templateLabel: templateLabel,
  mergeTemplates: mergeTemplates,
  ROLES: ROLES,
  roleFromName: roleFromName,
  trackRole: trackRole,
  plainName: plainName,
  cleanSections: cleanSections,
  defaultSections: defaultSections,
  layoutSections: layoutSections,
  layoutArrangement: layoutArrangement,
  firstFreeBar: firstFreeBar,
  keyName: keyName
};
