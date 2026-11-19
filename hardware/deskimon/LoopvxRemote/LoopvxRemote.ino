// LOOPVX remote for a Deskimon (ESP32-S3 desk robot) over Bluetooth MIDI.
//
// The robot shows up as the MIDI device "Deskimon". In LOOPVX: Optionen -> MIDI -> MIDI einschalten (iPhone app: "Bluetooth-Gerät
// verbinden ..." and pick "Deskimon"), then switch on "Fernsteuerung". What it does:
//   - tap the touch pad        -> Play / Stop       (note 0 on channel 16)
//   - hold it (0.7 s)          -> record            (note 1 on channel 16)
//   - double tap               -> the robot starts / stops jamming: it plays a rolling hard techno riff on channel 2,
//                                 i.e. on the first MIDI track of the project, in time with the song
//   - it listens to the app: MIDI Start / Stop, the tempo (CC 20 on channel 16 = 100 + value BPM) and the selected track
//     (CC 21), and calls the on...() hooks below, where the robot's face / sound can react.
//
// Libraries (Arduino Library Manager): "MIDI Library" (FortySevenEffects) and "BLE-MIDI" (lathoub).
// Board: "ESP32S3 Dev Module" (esp32 core by Espressif, version 2.0.17: newer cores lack the BLE library BLE-MIDI uses). Untested on a real Deskimon: set TOUCH_PIN to the pad your build uses.

#include <BLEMIDI_Transport.h>
#include <hardware/BLEMIDI_ESP32.h>   // the BLE stack built into the esp32 core

BLEMIDI_CREATE_INSTANCE("Deskimon", MIDI)

// ---------------------------------------------------------------- settings

const int TOUCH_PIN = 1;         // a touch-capable GPIO of the ESP32-S3 (GPIO1..14); change to your Deskimon's pad
const byte REMOTE_CH = 16;       // control channel of LOOPVX
const byte JAM_CH = 2;           // channel 2 = the first MIDI track in LOOPVX
const byte ROOT = 41;            // F2: the riff's root note (match the project key)
const byte NOTE_PLAY = 0, NOTE_RECORD = 1;
const byte CC_TEMPO = 20, CC_TRACK = 21;

// ---------------------------------------------------------------- state

bool connected = false;
bool playing = false;
bool jamming = false;
float bpm = 150;
int selectedTrack = -1;

uint32_t touchBase = 0;
bool touchDown = false;
uint32_t downAt = 0, lastTapAt = 0;
bool longSent = false;
bool tapPending = false;

// 16-step riff: offsets from ROOT, -1 = rest. Rolling bass: off-beat root with octave and fifth answers.
int riff[16] = {-1, 0, 0, 12, -1, 0, 0, 7, -1, 0, 0, 12, -1, 0, 3, 0};
uint32_t nextStepUs = 0;
int step = 0;
int lastNote = -1;

// ---------------------------------------------------------------- reactions (fill in with the Deskimon's face / sound code)

void onConnected() {}
void onPlaying(bool on) {}
void onTempo(float newBpm) {}
void onTrack(int index) {}
void onBeat(int beatInBar) {}   // called on every quarter note while the robot knows the song plays

// ---------------------------------------------------------------- MIDI out helpers

void command(byte note) {
  MIDI.sendNoteOn(note, 127, REMOTE_CH);
  MIDI.sendNoteOff(note, 0, REMOTE_CH);
}

void stopJamNote() {
  if (lastNote >= 0) MIDI.sendNoteOff(lastNote, 0, JAM_CH);
  lastNote = -1;
}

// Every fourth bar the riff mutates a little, so it stays alive without leaving the key.
void mutateRiff() {
  int i = random(16);
  if (i % 4 == 0) return;  // keep the beat positions free for the kick
  const int choices[] = {-1, 0, 0, 3, 7, 10, 12};
  riff[i] = choices[random(7)];
}

// ---------------------------------------------------------------- MIDI in

void handleStart() {
  playing = true;
  step = 0;
  nextStepUs = micros();
  onPlaying(true);
}

void handleStop() {
  playing = false;
  stopJamNote();
  onPlaying(false);
}

void handleControlChange(byte channel, byte number, byte value) {
  if (channel != REMOTE_CH) return;
  if (number == CC_TEMPO) {
    bpm = 100 + value;
    onTempo(bpm);
  } else if (number == CC_TRACK) {
    selectedTrack = value;
    onTrack(selectedTrack);
  }
}

// ---------------------------------------------------------------- touch

bool touched() {
  uint32_t v = touchRead(TOUCH_PIN);
  return v > touchBase + touchBase / 4;  // the ESP32-S3's reading rises when touched
}

void readTouch() {
  uint32_t now = millis();
  bool down = touched();
  if (down && !touchDown) {
    touchDown = true;
    downAt = now;
    longSent = false;
  } else if (down && touchDown && !longSent && now - downAt > 700) {
    longSent = true;
    command(NOTE_RECORD);
  } else if (!down && touchDown) {
    touchDown = false;
    if (longSent) return;
    if (tapPending && now - lastTapAt < 350) {
      tapPending = false;
      jamming = !jamming;
      if (!jamming) stopJamNote();
    } else {
      tapPending = true;
      lastTapAt = now;
    }
  }
  if (tapPending && !touchDown && now - lastTapAt >= 350) {
    tapPending = false;
    command(NOTE_PLAY);
  }
}

// ---------------------------------------------------------------- the robot's own groove

void runSequencer() {
  if (!playing) return;
  uint32_t stepUs = (uint32_t)(60000000.0 / bpm / 4);
  if ((int32_t)(micros() - nextStepUs) < 0) return;
  nextStepUs += stepUs;  // add, never re-read the clock: no drift against the song
  if (step % 4 == 0) onBeat(step / 4);
  if (jamming) {
    stopJamNote();
    int off = riff[step];
    if (off >= 0) {
      lastNote = ROOT + off;
      MIDI.sendNoteOn(lastNote, step % 4 == 2 ? 120 : 90, JAM_CH);
    }
  }
  step = (step + 1) % 16;
  static int bar = 0;
  if (step == 0 && ++bar % 4 == 0) mutateRiff();
}

void setup() {
  touchBase = touchRead(TOUCH_PIN);
  randomSeed(touchBase ^ micros());
  BLEMIDI.setHandleConnected([]() {
    connected = true;
    onConnected();
  });
  BLEMIDI.setHandleDisconnected([]() {
    connected = false;
    handleStop();
  });
  MIDI.setHandleStart(handleStart);
  MIDI.setHandleContinue(handleStart);
  MIDI.setHandleStop(handleStop);
  MIDI.setHandleControlChange(handleControlChange);
  MIDI.begin(MIDI_CHANNEL_OMNI);
}

void loop() {
  MIDI.read();
  if (connected) readTouch();
  runSequencer();
}
