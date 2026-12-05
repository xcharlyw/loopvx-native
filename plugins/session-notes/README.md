# LOOPVX Session Notes (VST3 / AU)

Produktions-Checkliste als Plugin: 5 Kategorien (DRUMS, BASS, SYNTHS, VOCALS, FX) mit je 8 Zeilen (Nummer 1–8 + Text),
darunter PROJECT, BPM (automatisch vom Host), KEY, GENRE und DATE. Das Audio läuft unverändert durch, das Plugin braucht
keine Rechenzeit. Der Zustand wird mit dem Projekt/Set gespeichert und hat dasselbe JSON-Format wie das Max-for-Live-Device
und die LOOPVX-App.

- **Nur das große Fenster** (1300 x 540) mit Kopf- und Fußzeile, Skin-Auswahl und Reset-Knöpfen, große Schrift in den Spalten.
  Das Fenster lässt sich in der Größe ziehen (Seitenverhältnis bleibt). Oberfläche auf Englisch, neue Instanzen starten mit leeren Zeilen.
- **Skins**: sechs (Dark Chrome als Standard).
- **Reset-Knöpfe** (nur in der großen Ansicht) fragen vor dem Löschen nach.
- Text speichern: jede Eingabe wird sofort gespeichert; Enter nimmt den Fokus aus dem Feld.

## Installieren

Download: Release **session-notes-latest** (GitHub, Repo ist privat: Login nötig), ZIP für dein System.

- **Windows**: `LOOPVX Session Notes.vst3` nach `C:\Program Files\Common Files\VST3`.
- **Mac (empfohlen)**: `LOOPVX-Session-Notes.dmg` öffnen, `LOOPVX Session Notes.pkg` doppelklicken und durchklicken: der Installer legt VST3 und AU selbst ab (`/Library/Audio/Plug-Ins/...`). Ist er nicht signiert, einmal Rechtsklick → Öffnen.
- **Mac von Hand** (ZIP): `.vst3` nach `~/Library/Audio/Plug-Ins/VST3`, `.component` (AU, z. B. für Logic) nach `~/Library/Audio/Plug-Ins/Components`.
  Die Plugins sind nur ad-hoc signiert (nicht notarisiert). Falls macOS sie blockiert:
  `xattr -dr com.apple.quarantine "~/Library/Audio/Plug-Ins/VST3/LOOPVX Session Notes.vst3"`.
- **Linux**: `.vst3` nach `~/.vst3`.

Danach im Host die Plugin-Liste neu scannen. Ableton Live 12: Einstellungen → Plug-Ins → VST3 aktivieren.

## Bauen

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
ctest --test-dir build -C Release
```

JUCE 8 wird beim Konfigurieren geholt (FetchContent). Auf Linux braucht es die üblichen JUCE-Pakete (ALSA, X11, freetype, fontconfig, GL).
