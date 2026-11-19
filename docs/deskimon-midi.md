# LOOPVX-Fernsteuerung per MIDI (Deskimon)

Jedes MIDI-Gerät (z. B. ein Deskimon per Bluetooth-MIDI oder USB) steuert LOOPVX, wenn unter **Optionen → MIDI** die **Fernsteuerung** an ist.

## Verbinden

- **iPhone-App**: Optionen → MIDI → MIDI einschalten → „Bluetooth-Gerät verbinden …“ → „Deskimon“. Dann „Fernsteuerung an“.
- **PC (Chrome)**: den Deskimon zuerst im Betriebssystem koppeln (Mac: Audio-MIDI-Setup → Bluetooth; Windows braucht ein
  Zusatzprogramm wie MIDIberry/loopMIDI für BLE-MIDI) oder per USB-MIDI anschließen, dann in LOOPVX MIDI einschalten.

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

Rückmeldung bekommt nur ein Ausgang, dessen Name „Deskimon“, „ESP32“ oder „LOOPVX Remote“ enthält. Nicht mit einem echten Deskimon ausprobiert.
