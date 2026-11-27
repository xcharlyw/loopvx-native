// LOOPVX Bridge, page "MIDI": basic drum and synth MIDI clips with one click (Karl: "kick MIDIs, hihat 16ths, offbeat ... and basic synth
// MIDIs for trance, techno, hard techno, melodic techno, so I am faster and do not open the piano roll in Ableton").
// Pure, ES5 + CommonJS ([node.script] requires it, jest tests it: tests/abletonPatterns.test.ts). Times and lengths in beats.
'use strict';

// Drum Rack's layout (General MIDI): what each lane plays when the track has a Drum Rack; any other instrument (a Simpler with one
// sample) gets everything on C3, the note a Simpler plays the sample unchanged.
var DRUM_RACK = { kick: 36, rim: 37, snare: 38, clap: 39, hat: 42, openhat: 46, perc: 47, ride: 51 };
var C3 = 60;

var DRUM_KINDS = ['kick', 'offbeat', 'hats16', 'clap', 'ride', 'perc', 'roll', 'beat'];
var DRUM_LABEL = { kick: 'Kick 4/4', offbeat: 'Offbeat Hat', hats16: 'Hats 16tel', clap: 'Clap 2+4', ride: 'Ride 8tel', perc: 'Perc', roll: 'Snare Roll', beat: 'Beat' };

var GENRES = ['hard-techno', 'techno', 'melodic', 'trance', 'schranz'];
var GENRE_LABEL = { 'hard-techno': 'Hard Techno', techno: 'Techno', melodic: 'Melodic Techno', trance: 'Trance', schranz: 'Schranz' };
var SYNTH_KINDS = ['riff', 'bass', 'chords', 'arp', 'acid', 'screech'];
var SYNTH_LABEL = { riff: 'Riff', bass: 'Bass', chords: 'Akkorde', arp: 'Arp', acid: 'Acid', screech: 'Screech' };

var MINOR = [0, 2, 3, 5, 7, 8, 10];
var MAJOR = [0, 2, 4, 5, 7, 9, 11];
var PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];

/** A small seeded random (mulberry32), so the same seed gives the same clip and every click a new one. */
function rng(seed) {
  var a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function note(pitch, time, duration, velocity) {
  return { pitch: pitch, time: Math.round(time * 1000) / 1000, duration: Math.round(duration * 1000) / 1000, velocity: Math.max(1, Math.min(127, Math.round(velocity))) };
}

/** The notes of one bar of a drum lane, repeated over `bars`. `rack` = the track has a Drum Rack. */
function drumPattern(kind, bars, rack) {
  var n = Math.max(1, Math.min(16, bars || 1));
  var out = [];
  var pitch = function (lane) {
    return rack ? DRUM_RACK[lane] : C3;
  };
  var lanes = kind === 'beat' ? ['kick', 'offbeat', 'hats16', 'clap'] : [kind];
  for (var b = 0; b < n; b++) {
    var at = b * 4;
    for (var l = 0; l < lanes.length; l++) {
      var lane = lanes[l];
      var i;
      if (lane === 'kick') for (i = 0; i < 4; i++) out.push(note(pitch('kick'), at + i, 0.25, 120));
      if (lane === 'offbeat') for (i = 0; i < 4; i++) out.push(note(pitch('openhat'), at + i + 0.5, 0.25, 105));
      if (lane === 'hats16') for (i = 0; i < 16; i++) out.push(note(pitch('hat'), at + i * 0.25, 0.125, i % 4 === 2 ? 110 : i % 2 ? 78 : 64));
      if (lane === 'clap') for (i = 1; i < 4; i += 2) out.push(note(pitch('clap'), at + i, 0.25, 112));
      if (lane === 'ride') for (i = 0; i < 8; i++) out.push(note(pitch('ride'), at + i * 0.5, 0.25, i % 2 ? 100 : 80));
      if (lane === 'perc') {
        var steps = [3, 6, 10, 13, 14];
        for (i = 0; i < steps.length; i++) out.push(note(pitch('perc'), at + steps[i] * 0.25, 0.125, i === 2 ? 108 : 88));
      }
    }
  }
  if (kind === 'roll') {
    // the classic build into a drop: halves, quarters, eighths, sixteenths over the clip, getting louder
    out = [];
    var total = n * 4;
    var quarter = total / 4;
    var grids = [2, 1, 0.5, 0.25];
    var k = 0;
    for (var q = 0; q < 4; q++) {
      for (var t = q * quarter; t < (q + 1) * quarter - 1e-6; t += grids[q]) {
        out.push(note(pitch('snare'), t, Math.min(grids[q], 0.25), 60 + (67 * t) / total));
        k++;
      }
    }
  }
  return out.sort(function (x, y) {
    return x.time - y.time || x.pitch - y.pitch;
  });
}

function scaleFor(genre, minor) {
  if (!minor) return MAJOR;
  return genre === 'schranz' ? PHRYGIAN : MINOR;
}

/** Pitch of scale degree `d` (0 = root, 7 = octave …) above the root note. */
function degree(root, scale, d) {
  var oct = Math.floor(d / 7);
  var i = ((d % 7) + 7) % 7;
  return root + oct * 12 + scale[i];
}

/** Chord roots (scale degrees) of the progression per bar: minor techno moves i-VI-III-VII, trance i-VI-VII-v, techno stays on i. */
function progression(genre, minor) {
  if (genre === 'trance') return minor ? [0, 5, 6, 4] : [0, 4, 5, 3];
  if (genre === 'melodic') return minor ? [0, 5, 2, 6] : [0, 3, 4, 5];
  if (genre === 'techno') return [0, 0, 5, 0];
  return [0, 0, 0, 5];
}

/**
 * A basic synth clip in the key. `root` = the key's root as a pitch class (0 = C), `minor`; the line sits around C3 (bass an octave lower).
 * Every seed gives another variant of the same idea.
 */
function synthPattern(genre, kind, root, minor, bars, seed) {
  var g = GENRES.indexOf(genre) >= 0 ? genre : 'hard-techno';
  var n = Math.max(1, Math.min(16, bars || 4));
  var rand = rng(seed || 1);
  var sc = scaleFor(g, minor !== false);
  var base = 48 + (((root || 0) % 12) + 12) % 12; // C2..B2, the riff an octave up
  var lead = base + 12;
  var prog = progression(g, minor !== false);
  var out = [];
  var b;
  var i;
  if (kind === 'bass') {
    for (b = 0; b < n; b++) {
      var r = degree(base - 12, sc, prog[b % 4]);
      if (g === 'trance') {
        // the rolling trance bass: three 16ths after every beat
        for (i = 0; i < 16; i++) if (i % 4) out.push(note(r, b * 4 + i * 0.25, 0.2, i % 4 === 2 ? 110 : 90));
      } else if (g === 'hard-techno' || g === 'schranz') {
        // rumble-like: the off 16ths, a ghost on the "e"
        for (i = 0; i < 16; i++) if (i % 4 === 2 || i % 4 === 3 || (i % 4 === 1 && rand() < 0.4)) out.push(note(r + (i % 8 === 7 && rand() < 0.3 ? 12 : 0), b * 4 + i * 0.25, 0.22, i % 4 === 2 ? 118 : 86));
      } else {
        // techno / melodic: the offbeat 8th bass, sometimes a pickup 16th
        for (i = 0; i < 4; i++) {
          out.push(note(r, b * 4 + i + 0.5, 0.4, 112));
          if (rand() < 0.25) out.push(note(r + 12, b * 4 + i + 0.75, 0.2, 80));
        }
      }
    }
  } else if (kind === 'chords') {
    for (b = 0; b < n; b++) {
      var d = prog[b % 4];
      var chord = [degree(lead - 12, sc, d), degree(lead - 12, sc, d + 2), degree(lead - 12, sc, d + 4)];
      if (g === 'melodic' || g === 'techno') chord.push(degree(lead - 12, sc, d + 6));
      if (g === 'trance' || g === 'melodic') {
        for (i = 0; i < chord.length; i++) out.push(note(chord[i], b * 4, 4, 96));
      } else {
        // stabs: the offbeats (hard techno, schranz), a syncopated one in the second half
        var hits = g === 'schranz' ? [0.75, 1.75, 2.75, 3.25] : [0.5, 1.5, 2.5, 3.5];
        for (var h = 0; h < hits.length; h++) for (i = 0; i < chord.length; i++) out.push(note(chord[i], b * 4 + hits[h], 0.2, 108));
      }
    }
  } else if (kind === 'acid') {
    // a 303 line: 16ths on root / octave / b3 / b7, rests, accents; a slide = the note holds into the next one (legato glides on a mono synth)
    var steps = [];
    for (i = 0; i < 16; i++) steps.push(rand() < 0.72);
    steps[0] = true;
    var degs = [0, 0, 0, 7, 2, 0, -1, 0];
    var line = [];
    for (i = 0; i < 16; i++) line.push(degs[Math.floor(rand() * degs.length)] + (rand() < 0.18 ? 7 : 0));
    line[0] = 0;
    for (b = 0; b < n; b++) {
      for (i = 0; i < 16; i++) {
        if (!steps[i]) continue;
        var slide = rand() < 0.25 && i < 15 && steps[i + 1];
        out.push(note(degree(base, sc, line[i]), b * 4 + i * 0.25, slide ? 0.3 : 0.14, i % 4 === 2 || rand() < 0.2 ? 120 : 84));
      }
    }
  } else if (kind === 'screech') {
    // one long high note, from step 6 or 8, held 2-6 beats, back every two bars, with an octave pickup before it
    var start = rand() < 0.5 ? 6 : 8;
    var hold = 8 + Math.floor(rand() * 4) * 4;
    for (b = 0; b < n; b += 2) {
      var at = b * 4 + start * 0.25;
      out.push(note(lead, at - 0.25, 0.2, 96));
      out.push(note(lead + 12, at, Math.min(hold * 0.25, n * 4 - at), 118));
    }
  } else if (kind === 'arp') {
    var shapes = [[0, 2, 4, 7], [0, 4, 2, 7], [0, 7, 4, 2], [0, 2, 4, 2]];
    var shape = shapes[Math.floor(rand() * shapes.length)];
    for (b = 0; b < n; b++) {
      var dd = prog[b % 4];
      for (i = 0; i < 16; i++) {
        var up = g === 'melodic' && i >= 8 ? 7 : 0;
        out.push(note(degree(lead, sc, dd + shape[i % 4] + up), b * 4 + i * 0.25, 0.2, i % 4 === 0 ? 108 : 84));
      }
    }
  } else {
    // riff: a two-bar cell like the pack loops (the rhythm repeats, the second bar answers), on a few degrees around the root
    var rhythms = [[0, 3, 6, 8, 11, 14], [0, 2, 3, 6, 8, 10, 12], [2, 3, 6, 7, 10, 14, 15], [0, 3, 6, 9, 10, 13, 14], [0, 1, 4, 6, 8, 9, 12]];
    if (g === 'schranz') rhythms = [[1, 3, 6, 7, 9, 11, 14, 15], [1, 2, 5, 7, 9, 10, 13, 15]];
    if (g === 'trance') rhythms = [[0, 2, 3, 5, 6, 8, 10, 11, 13, 14], [0, 1, 3, 4, 6, 7, 9, 10, 12, 14]];
    var rhythm = rhythms[Math.floor(rand() * rhythms.length)];
    var palette = g === 'melodic' || g === 'trance' ? [0, 2, 4, 3, 1, 4, 7] : g === 'schranz' ? [0, 0, 1, 0, 7, 0] : [0, 0, 2, 0, -1, 3, 0];
    var cell = [];
    for (i = 0; i < rhythm.length; i++) cell.push(palette[Math.floor(rand() * palette.length)]);
    cell[0] = 0;
    for (b = 0; b < n; b++) {
      var answer = b % 2 === 1;
      var shift = g === 'trance' || g === 'melodic' ? prog[b % 4] : 0;
      for (i = 0; i < rhythm.length; i++) {
        var deg = cell[i] + shift;
        if (answer && i >= rhythm.length / 2) deg = cell[rhythm.length - 1 - i] + shift; // the second half of every second bar answers
        var len = g === 'trance' ? 0.2 : 0.22;
        out.push(note(degree(lead, sc, deg), b * 4 + rhythm[i] * 0.25, len, i === 0 ? 116 : 96));
      }
      if (b % 4 === 3 && n >= 4) {
        // a 16th fill at the end of every fourth bar
        for (i = 12; i < 16; i++) out.push(note(degree(lead, sc, i - 12), b * 4 + i * 0.25, 0.18, 90 + i));
      }
    }
  }
  out.sort(function (x, y) {
    return x.time - y.time || x.pitch - y.pitch;
  });
  // one note per pitch and time (a fill may land on a riff note)
  var seen = {};
  return out.filter(function (x) {
    var key = x.pitch + '@' + x.time;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

/** The clip's name in Live: "Kick 4/4" or "Hard Techno Riff (F minor)". */
function clipName(kind, genre, key) {
  if (DRUM_LABEL[kind]) return DRUM_LABEL[kind];
  return (GENRE_LABEL[genre] || 'Synth') + ' ' + (SYNTH_LABEL[kind] || kind) + (key ? ' (' + key + ')' : '');
}

module.exports = {
  DRUM_RACK: DRUM_RACK,
  DRUM_KINDS: DRUM_KINDS,
  SYNTH_KINDS: SYNTH_KINDS,
  GENRES: GENRES,
  GENRE_LABEL: GENRE_LABEL,
  drumPattern: drumPattern,
  synthPattern: synthPattern,
  clipName: clipName,
};
