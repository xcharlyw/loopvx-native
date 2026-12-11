# SAMPLEVX-Fernsteuerung per MIDI (Deskimon)

Jedes MIDI-Gerät (z. B. ein Deskimon per Bluetooth-MIDI oder USB) steuert SAMPLEVX, wenn unter **Optionen → MIDI** die **Fernsteuerung** an ist.

## Verbinden

- **iPhone-App**: Optionen → MIDI → MIDI einschalten → „Bluetooth-Gerät verbinden …“ → „Deskimon“. Dann „Fernsteuerung an“.
- **PC (Chrome)**: den Deskimon zuerst im Betriebssystem koppeln (Mac: Audio-MIDI-Setup → Bluetooth; Windows braucht ein
  Zusatzprogramm wie MIDIberry/loopMIDI für BLE-MIDI) oder per USB-MIDI anschließen, dann in SAMPLEVX MIDI einschalten.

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

## Deskimon in Ableton Live (LOOPVX Bridge, Seite „MIDI“)

Die Bridge legt mit einem Knopfdruck Basis-MIDI-Clips auf die ausgewählte MIDI-Spur (Kick 4/4, Offbeat, Hats 16tel, Clap 2+4,
Ride 8tel, Perc, Beat, Snare Roll; Synth: Riff, Bass, Akkorde, Arp, Genre, Länge, Ziel). Alle Knöpfe sind Live-Parameter, also
geht das vom Deskimon über Live's MIDI-Zuweisung:

1. Live → Einstellungen → Link, Tempo & MIDI: beim Deskimon-Eingang **Fernsteuerung** (Remote) einschalten.
2. Cmd+M, einen Bridge-Knopf anklicken, am Deskimon die Taste drücken (Live merkt sich Kanal und Note), Cmd+M aus.

Vorschlag für die Firmware, damit dieselben Tasten in der App nichts anderes auslösen: **Kanal 16, Noten 32–47**
(die App benutzt auf Kanal 16 nur die Noten 0–17 und ignoriert die anderen):

| Note (Kanal 16) | Bridge-Knopf |
| --- | --- |
| 32 | Kick 4/4 |
| 33 | Offbeat |
| 34 | Hats 16tel |
| 35 | Clap 2+4 |
| 36 | Ride 8tel |
| 37 | Perc |
| 38 | Beat |
| 39 | Snare Roll |
| 40 | Riff |
| 41 | Bass |
| 42 | Akkorde |
| 43 | Arp |

Die Zuordnung macht Live, nicht die Firmware: andere Noten gehen genauso, sie müssen nur einmal mit Cmd+M zugewiesen werden.
Nicht mit einem echten Deskimon in Live ausprobiert.
