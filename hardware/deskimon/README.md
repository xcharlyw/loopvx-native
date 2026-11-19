# Deskimon als LOOPVX-Fernsteuerung

Der Deskimon (ESP32-S3) meldet sich mit diesem Sketch als Bluetooth-MIDI-Gerät **„Deskimon“**. LOOPVX hört auf ihn, wenn unter
**Optionen → MIDI** die **Fernsteuerung** an ist.

## Aufspielen

1. Arduino IDE, Boardverwalter: **esp32** von Espressif in **Version 2.0.17** installieren (neuere Versionen haben die Bluetooth-Bibliothek nicht mehr, die BLE-MIDI braucht), Board **ESP32S3 Dev Module**.
2. Bibliotheken: **MIDI Library** (FortySevenEffects), **BLE-MIDI** (lathoub).
3. In `LoopvxRemote.ino` `TOUCH_PIN` auf den Touch-Pin deines Deskimon stellen (und `ROOT` auf den Grundton deines Projekts).
4. Hochladen. Die GitHub-Action „Deskimon sketch“ prüft bei jeder Änderung, dass der Sketch kompiliert.

## Verbinden

- **iPhone-App**: Optionen → MIDI → MIDI einschalten → „Bluetooth-Gerät verbinden …“ → „Deskimon“. Dann „Fernsteuerung an“.
- **PC (Chrome)**: den Deskimon zuerst im Betriebssystem koppeln (Mac: Audio-MIDI-Setup → Bluetooth; Windows braucht ein
  Zusatzprogramm wie MIDIberry/loopMIDI für BLE-MIDI) oder per USB-MIDI anschließen, dann in LOOPVX MIDI einschalten.

## Was der Deskimon kann

| Am Deskimon | In LOOPVX |
| --- | --- |
| antippen | Play / Stop |
| 0,7 s halten | Aufnehmen |
| zweimal antippen | er jammt mit: eine rollende Hard-Techno-Figur auf der **ersten MIDI-Spur**, im Takt, alle 4 Takte leicht verändert |

Er bekommt von der App Start/Stop, das Tempo und die gewählte Spur zurück (Funktionen `onPlaying`, `onTempo`, `onTrack`,
`onBeat` im Sketch: dort kann sein Gesicht / Ton reagieren, z. B. im Beat nicken).

## Das Protokoll (für eigene Ideen)

Kanal 16 ist der Steuerkanal:

| Nachricht | Wirkung |
| --- | --- |
| Note 0 | Play / Stop |
| Note 1 | Aufnehmen |
| Note 2 | Zum Anfang |
| Note 3 | Loop an/aus |
| Note 4 | Metronom |
| Note 5 / 6 | Rückgängig / Wiederholen |
| Note 7 / 8 | Spur davor / danach |
| Note 9 | MIDI-Clip einfügen |
| Note 10 | Marker setzen |
| Note 11 | Arrangement / Session |
| Note 12 | Mixer |
| Note 13 | Duplizieren |
| Note 14 | Clip stumm |
| Note 15 | Clip teilen |
| Note 16 / 17 | Start / Stop (ohne Umschalten) |
| CC 20 | Tempo = 100 + Wert BPM |
| CC 21, Program Change | Spur wählen (0 = erste Spur) |
| MIDI Start / Continue / Stop | Transport |

Noten auf **Kanal 1** spielen die ausgewählte Spur, **Kanal 2–15** die MIDI-Spuren der Reihe nach (Kanal 2 = erste MIDI-Spur).
Die Regler (CC 7 Lautstärke, 10 Pan, 74 Filter …) wirken wie bei jedem Controller auf die ausgewählte Spur.

Die App antwortet auf Kanal 16 an Geräte, die „Deskimon“, „ESP32“ oder „LOOPVX Remote“ heißen: Start (FA) / Stop (FC),
CC 20 = Tempo − 100, CC 21 = Index der gewählten Spur.

Nicht auf einem echten Deskimon ausprobiert.
