// LOOPVX Ableton devices: the Live side, run by [js loopvx-live.js] (Max's classic js, ES5).
// It reads what the network side needs from the Live set (tempo, key, the device's track, the session loops, where the arrangement
// ends) and creates what comes back: the AI vocal as an arrangement clip, the AI arranger's copies of the session loops and locators.
autowatch = 1;
inlets = 1;
outlets = 1;

var clipIds = {};

function strip(s) {
  return String(s).replace(/^"|"$/g, '');
}

function num(api, prop) {
  return Number([].concat(api.get(prop))[0]);
}

function text(api, prop) {
  return strip([].concat(api.get(prop)).join(' '));
}

function ids(api, prop) {
  var raw = [].concat(api.get(prop));
  var out = [];
  for (var i = 0; i + 1 < raw.length; i += 2) if (raw[i] === 'id' && Number(raw[i + 1]) > 0) out.push(Number(raw[i + 1]));
  return out;
}

function say(msg) {
  outlet(0, ['status', msg]);
}

function songInfo(song) {
  var key = null;
  try {
    var root = num(song, 'root_note');
    var scale = text(song, 'scale_name');
    var names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    if (root >= 0 && root <= 11) key = names[root] + ' ' + (/major|dur|ionian|lydian|mixolydian/i.test(scale) ? 'major' : 'minor');
  } catch (e) {
    key = null;
  }
  return { tempo: num(song, 'tempo'), bpb: num(song, 'signature_numerator') || 4, key: key, time: num(song, 'current_song_time') };
}

function deviceTrack() {
  var dev = new LiveAPI('this_device');
  var m = /^(live_set tracks (\d+))/.exec(strip(dev.path));
  return m ? m[1] : null;
}

// ---------- AI Vocals ----------

/** "Generieren": the context for the vocal request. */
function vocal() {
  var song = new LiveAPI('live_set');
  var info = songInfo(song);
  var path = deviceTrack();
  var ctx = { tempo: info.tempo, bpb: info.bpb, key: info.key, time: info.time, track: null, midi: false };
  if (path) {
    var track = new LiveAPI(path);
    ctx.track = text(track, 'name');
    ctx.midi = num(track, 'has_midi_input') === 1;
  }
  outlet(0, ['vocal', JSON.stringify(ctx)]);
}

/** The vocal file as a clip in the arrangement at `beat` (Live 12: Track.create_audio_clip), else in the first free session slot. */
function place() {
  var a = arrayfromargs(arguments);
  var beat = Number(a.shift());
  var file = strip(a.join(' '));
  var path = deviceTrack();
  if (!path) return say('Für Vocals die Bridge auf eine Audiospur legen.');
  var track = new LiveAPI(path);
  var before = ids(track, 'arrangement_clips').length;
  track.call('create_audio_clip', file, beat);
  if (ids(track, 'arrangement_clips').length > before) {
    return say('Vocal liegt im Arrangement bei Takt ' + (Math.round(beat / (num(new LiveAPI('live_set'), 'signature_numerator') || 4)) + 1) + '.');
  }
  // Older Live versions: the first free clip slot of the session.
  var count = track.getcount('clip_slots');
  for (var i = 0; i < count; i++) {
    var slot = new LiveAPI(path + ' clip_slots ' + i);
    if (num(slot, 'has_clip') === 0) {
      slot.call('create_audio_clip', file);
      if (num(slot, 'has_clip') === 1) return say('Vocal liegt in der Session, Slot ' + (i + 1) + '.');
      break;
    }
  }
  say('Live hat keinen Clip angelegt (braucht Live 12). Die Datei liegt in Musik/LOOPVX/AI Vocals: zieh sie selbst auf die Spur.');
}

// ---------- AI Arranger ----------

/** Every track's name, its session loop (the selected scene's clip first) and where the arrangement ends. */
function collect() {
  var song = new LiveAPI('live_set');
  var info = songInfo(song);
  var scene = -1;
  var sel = new LiveAPI('live_set view selected_scene');
  var sm = / scenes (\d+)$/.exec(strip(sel.path));
  if (sm) scene = Number(sm[1]);
  var tracks = [];
  var arrEnd = 0;
  clipIds = {};
  var n = song.getcount('tracks');
  for (var t = 0; t < n; t++) {
    var path = 'live_set tracks ' + t;
    var track = new LiveAPI(path);
    var arr = ids(track, 'arrangement_clips');
    var best = null; // the shortest unmuted arrangement clip: the loop when the session has none
    for (var k = 0; k < arr.length; k++) {
      var ac = new LiveAPI('id ' + arr[k]);
      var end = num(ac, 'end_time');
      if (end > arrEnd) arrEnd = end;
      if (num(ac, 'muted') === 1) continue;
      var len = end - num(ac, 'start_time');
      if (len > 0 && (!best || len < best.len)) best = { id: Number(arr[k]), len: len, name: text(ac, 'name') };
    }
    if (num(track, 'is_foldable') === 1) continue; // a group track has no clips of its own
    var entry = { index: t, name: text(track, 'name'), midi: num(track, 'has_midi_input') === 1, clipBeats: 0, clipName: '' };
    var count = track.getcount('clip_slots');
    var order = [];
    if (scene >= 0 && scene < count) order.push(scene);
    for (var s = 0; s < count; s++) if (s !== scene) order.push(s);
    for (var o = 0; o < order.length; o++) {
      var slot = new LiveAPI(path + ' clip_slots ' + order[o]);
      if (num(slot, 'has_clip') !== 1) continue;
      var clip = new LiveAPI(path + ' clip_slots ' + order[o] + ' clip');
      entry.clipBeats = num(clip, 'length');
      entry.clipName = text(clip, 'name');
      clipIds[t] = Number(clip.id);
      break;
    }
    if (!entry.clipBeats && best) {
      // working in the arrangement: its clip is copied like a session loop (duplicate_clip_to_arrangement takes any clip)
      entry.clipBeats = best.len;
      entry.clipName = best.name;
      entry.fromArr = true;
      clipIds[t] = best.id;
    }
    tracks.push(entry);
  }
  return { tempo: info.tempo, bpb: info.bpb, key: info.key, arrEnd: arrEnd, tracks: tracks };
}

/** "Arrangieren": the set for Gemini's plan. */
function arrange() {
  outlet(0, ['arrange', JSON.stringify(collect())]);
}

/** "Mit Vorlage bauen": the same scan, for the template. */
function tplscan() {
  outlet(0, ['tplctx', JSON.stringify(collect())]);
}

/** Creates the template's missing tracks (name, colour, audio or MIDI) at the end, then scans again. */
function ensure(json) {
  var list = JSON.parse(strip(json));
  var song = new LiveAPI('live_set');
  for (var i = 0; i < list.length; i++) {
    song.call(list[i].midi ? 'create_midi_track' : 'create_audio_track', -1);
    var track = new LiveAPI('live_set tracks ' + (song.getcount('tracks') - 1));
    track.set('name', list[i].name);
    if (list[i].color) track.set('color', list[i].color);
  }
  tplscan();
}

/** "Als Vorlage speichern": the arrangement as it is (locators, tracks with their clips' spans in beats). */
function capture() {
  var song = new LiveAPI('live_set');
  var info = songInfo(song);
  var cues = [];
  var cp = ids(song, 'cue_points');
  for (var c = 0; c < cp.length; c++) {
    var cue = new LiveAPI('id ' + cp[c]);
    cues.push({ time: num(cue, 'time'), name: text(cue, 'name') });
  }
  var tracks = [];
  var n = song.getcount('tracks');
  for (var t = 0; t < n; t++) {
    var track = new LiveAPI('live_set tracks ' + t);
    if (num(track, 'is_foldable') === 1) continue;
    var clips = [];
    var arr = ids(track, 'arrangement_clips');
    for (var k = 0; k < arr.length; k++) {
      var clip = new LiveAPI('id ' + arr[k]);
      if (num(clip, 'muted') === 1) continue;
      clips.push([num(clip, 'start_time'), num(clip, 'end_time')]);
    }
    tracks.push({ name: text(track, 'name'), midi: num(track, 'has_midi_input') === 1, color: num(track, 'color'), clips: clips });
  }
  outlet(0, ['capture', JSON.stringify({ tempo: info.tempo, bpb: info.bpb, key: info.key, cues: cues, tracks: tracks })]);
}

/** Copies the session loops into the arrangement and sets the locators (one undo step where Live allows it). */
function layout(json) {
  var plan = JSON.parse(strip(json));
  var song = new LiveAPI('live_set');
  var keepTime = num(song, 'current_song_time');
  try {
    song.call('begin_undo_step');
  } catch (e) {}
  var made = 0;
  var tracks = {};
  for (var i = 0; i < plan.placements.length; i++) {
    var p = plan.placements[i];
    var id = clipIds[p.index];
    if (!id) continue;
    var track = tracks[p.index] || (tracks[p.index] = new LiveAPI('live_set tracks ' + p.index));
    var before = ids(track, 'arrangement_clips').length;
    track.call('duplicate_clip_to_arrangement', 'id', id, p.at);
    if (ids(track, 'arrangement_clips').length > before) made++;
  }
  for (var c = 0; c < plan.cues.length; c++) {
    var cue = plan.cues[c];
    var found = null;
    var cues = ids(song, 'cue_points');
    for (var k = 0; k < cues.length; k++) {
      var cp = new LiveAPI('id ' + cues[k]);
      if (Math.abs(num(cp, 'time') - cue.at) < 0.01) found = cp;
    }
    if (!found) {
      song.set('current_song_time', cue.at);
      song.call('set_or_delete_cue');
      cues = ids(song, 'cue_points');
      for (var j = 0; j < cues.length; j++) {
        var cq = new LiveAPI('id ' + cues[j]);
        if (Math.abs(num(cq, 'time') - cue.at) < 0.01) found = cq;
      }
    }
    if (found) found.set('name', cue.name);
  }
  song.set('current_song_time', keepTime);
  try {
    song.call('end_undo_step');
  } catch (e) {}
  outlet(0, ['done', made, plan.placements.length]);
}

// ---------- Live → LOOPVX ----------

/** The notes of a MIDI clip between `from` and `from + len` beats: get_notes_extended (Live 11+, a JSON dict), else the old get_notes list. */
function notesOf(clip, from, len) {
  var out = [];
  var i;
  try {
    var raw = [].concat(clip.call('get_notes_extended', 0, 128, from, len)).join(' ');
    var j = JSON.parse(raw);
    var ns = (j && j.notes) || [];
    for (i = 0; i < ns.length; i++) out.push({ pitch: ns[i].pitch, time: ns[i].start_time, duration: ns[i].duration, velocity: ns[i].velocity, mute: !!ns[i].mute });
    return out;
  } catch (e) {
    out = [];
  }
  try {
    var old = [].concat(clip.call('get_notes', from, 0, len, 128));
    for (i = 0; i < old.length; i++) {
      if (old[i] === 'note') {
        out.push({ pitch: Number(old[i + 1]), time: Number(old[i + 2]), duration: Number(old[i + 3]), velocity: Number(old[i + 4]), mute: Number(old[i + 5]) === 1 });
        i += 5;
      }
    }
  } catch (e2) {
    /* no notes */
  }
  return out;
}

/** "An LOOPVX senden": the arrangement with its clips (audio file paths, MIDI notes), the locators, tempo and key. */
function sendset() {
  var song = new LiveAPI('live_set');
  var info = songInfo(song);
  var name = 'Aus Ableton';
  if (String(song.info).indexOf('file_path') >= 0) {
    var fp = text(song, 'file_path');
    var m = /([^\/\\]+)\.als$/i.exec(fp);
    if (m) name = m[1];
  }
  var cues = [];
  var cp = ids(song, 'cue_points');
  for (var c = 0; c < cp.length; c++) {
    var cue = new LiveAPI('id ' + cp[c]);
    cues.push({ time: num(cue, 'time'), name: text(cue, 'name') });
  }
  var tracks = [];
  var n = song.getcount('tracks');
  var clipsTotal = 0;
  for (var t = 0; t < n; t++) {
    var track = new LiveAPI('live_set tracks ' + t);
    if (num(track, 'is_foldable') === 1) continue;
    var midi = num(track, 'has_midi_input') === 1;
    var clips = [];
    var arr = ids(track, 'arrangement_clips');
    for (var k = 0; k < arr.length; k++) {
      var clip = new LiveAPI('id ' + arr[k]);
      var item = { start: num(clip, 'start_time'), end: num(clip, 'end_time'), name: text(clip, 'name'), muted: num(clip, 'muted') === 1, looping: num(clip, 'looping') === 1, loopStart: num(clip, 'loop_start'), loopEnd: num(clip, 'loop_end'), startMarker: num(clip, 'start_marker') };
      if (midi) {
        var from = item.looping ? item.loopStart : item.startMarker;
        var len = item.looping ? item.loopEnd - item.loopStart : item.end - item.start;
        item.notes = notesOf(clip, from, len);
      } else {
        item.file = text(clip, 'file_path');
      }
      clips.push(item);
      clipsTotal++;
    }
    tracks.push({ name: text(track, 'name'), midi: midi, color: num(track, 'color'), clips: clips });
  }
  if (!clipsTotal) return say('Das Arrangement ist leer: nichts zu senden.');
  outlet(0, ['sendset', JSON.stringify({ name: name, tempo: info.tempo, bpb: info.bpb, key: info.key, cues: cues, tracks: tracks })]);
}

// ---------- Instruments for empty MIDI tracks ----------

/** The Live instrument for a MIDI track by its name: drums a Drum Rack, bass Operator, pads Drift, everything else Wavetable. */
function instrumentFor(name) {
  var s = String(name).toLowerCase();
  if (/kick|drum|909|808|perc|hat|clap|snare/.test(s)) return 'Drum Rack';
  if (/bass|rumble|reese|sub/.test(s)) return 'Operator';
  if (/pad|chord|atmo|string/.test(s)) return 'Drift';
  return 'Wavetable';
}

/** "Instrumente einsetzen": every MIDI track without a device gets one (Track.insert_device, Live 12.3 or later). */
function instruments() {
  var song = new LiveAPI('live_set');
  var n = song.getcount('tracks');
  var made = 0;
  var tried = 0;
  for (var t = 0; t < n; t++) {
    var track = new LiveAPI('live_set tracks ' + t);
    if (num(track, 'has_midi_input') !== 1 || num(track, 'is_foldable') === 1 || track.getcount('devices') > 0) continue;
    tried++;
    track.call('insert_device', instrumentFor(text(track, 'name')), 0);
    if (track.getcount('devices') > 0) made++;
  }
  if (!tried) return say('Keine leere MIDI-Spur: jede hat schon ein Gerät.');
  if (!made) return say('Live hat keine Instrumente eingesetzt (geht erst ab Live 12.3). Zieh sie selbst aus dem Browser auf die Spuren.');
  say(made + ' von ' + tried + ' leeren MIDI-Spuren haben ein Instrument bekommen (Drum Rack, Operator, Drift oder Wavetable nach dem Spurnamen).');
}

// ---------- MIDI page: basic drum and synth clips ----------

/** A pattern button: what the network side needs to make the clip (selected track, Drum Rack?, key, playhead, highlighted slot). */
function patternctx(kind) {
  var song = new LiveAPI('live_set');
  var info = songInfo(song);
  var sel = new LiveAPI('live_set view selected_track');
  var m = /^(live_set tracks (\d+))/.exec(strip(sel.path));
  if (!m) return say('Wähle zuerst eine MIDI-Spur aus (nicht Master oder Return).');
  var track = new LiveAPI(m[1]);
  if (num(track, 'has_midi_input') !== 1) return say('„' + text(track, 'name') + '“ ist eine Audiospur: wähle eine MIDI-Spur.');
  var rack = false;
  if (track.getcount('devices') > 0) {
    var dev = new LiveAPI(m[1] + ' devices 0');
    rack = text(dev, 'class_name') === 'DrumGroupDevice' || num(dev, 'can_have_drum_pads') === 1;
  }
  var slot = 0;
  var hs = new LiveAPI('live_set view highlighted_clip_slot');
  var sm = / clip_slots (\d+)$/.exec(strip(hs.path));
  if (sm && strip(hs.path).indexOf(m[1] + ' ') === 0) slot = Number(sm[1]);
  var root = null;
  var minor = true;
  try {
    root = num(song, 'root_note');
    minor = !/major|dur|ionian|lydian|mixolydian/i.test(text(song, 'scale_name'));
  } catch (e) {
    root = null;
  }
  outlet(0, ['pattern', JSON.stringify({ kind: String(kind), track: m[1], name: text(track, 'name'), rack: rack, root: root >= 0 && root <= 11 ? root : 0, minor: minor, key: info.key, time: info.time, bpb: info.bpb, slot: slot })]);
}

/** Puts the notes into a clip: add_new_notes (Live 11+), else the old set_notes … done list. Returns how many notes the clip has. */
function writeNotes(clip, notes, beats) {
  var list = [];
  for (var i = 0; i < notes.length; i++) list.push({ pitch: notes[i].pitch, start_time: notes[i].time, duration: notes[i].duration, velocity: notes[i].velocity, mute: 0 });
  try {
    clip.call('add_new_notes', { notes: list });
  } catch (e) {
    /* older Live */
  }
  if (notesOf(clip, 0, beats).length >= notes.length) return notes.length;
  clip.call('set_notes');
  clip.call('notes', notes.length);
  for (var k = 0; k < notes.length; k++) clip.call('note', notes[k].pitch, notes[k].time.toFixed(4), notes[k].duration.toFixed(4), notes[k].velocity, 0);
  clip.call('done');
  return notesOf(clip, 0, beats).length;
}

/** The clip the network side made: into the highlighted session slot (the next empty one below it) or the arrangement at the playhead. */
function placeclip(json) {
  var c = JSON.parse(String(json));
  var track = new LiveAPI(c.track);
  var clip = null;
  var where = '';
  if (c.target === 'arrangement') {
    var bpb = c.bpb || 4;
    var at = Math.floor((c.time || 0) / bpb) * bpb;
    var before = ids(track, 'arrangement_clips');
    try {
      track.call('create_midi_clip', at, c.beats);
    } catch (e) {
      /* below Live 12 */
    }
    var after = ids(track, 'arrangement_clips');
    for (var i = 0; i < after.length; i++) {
      if (before.indexOf(after[i]) >= 0) continue;
      clip = new LiveAPI('id ' + after[i]);
    }
    if (!clip) return say('Live hat keinen Arrangement-Clip angelegt (braucht Live 12). Stell „Ziel“ auf Session.');
    where = 'im Arrangement bei Takt ' + (at / bpb + 1);
  } else {
    var count = track.getcount('clip_slots');
    for (var s = c.slot || 0; s < count; s++) {
      var slot = new LiveAPI(c.track + ' clip_slots ' + s);
      if (num(slot, 'has_clip') === 1) continue;
      slot.call('create_clip', c.beats);
      clip = new LiveAPI(c.track + ' clip_slots ' + s + ' clip');
      where = 'in Slot ' + (s + 1);
      break;
    }
    if (!clip) return say('Kein freier Clip-Slot ab dem markierten: eine Szene einfügen oder einen Slot leeren.');
  }
  clip.set('name', c.name);
  var made = writeNotes(clip, c.notes, c.beats);
  say('„' + c.name + '“ ' + where + ' auf „' + c.trackName + '“ (' + made + ' Noten' + (c.rack ? ', Drum Rack' : '') + ').' + (c.synth ? ' Noch einmal drücken = neue Variante.' : ''));
}

/** The window's header: tempo and key of the set. */
function setinfo() {
  var info = songInfo(new LiveAPI('live_set'));
  outlet(0, ['setinfo', '<b>' + Math.round(info.tempo * 10) / 10 + '</b> BPM' + (info.key ? ' · ' + info.key : '')]);
}
