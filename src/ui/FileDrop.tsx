import { useEffect } from 'react';
import { Platform } from 'react-native';
import { autoDetectTempos, dropMidiData, placeSample } from '../lib/actions';
import { importDroppedFiles } from '../lib/samples';
import { errorText, getState, setSamples, toast } from '../lib/store';
import { cursorGrid, snapBars } from '../audio/timing';
import { layoutPx } from './events';

// Files dragged from the desktop onto the arrangement (web): a .mid becomes a MIDI clip, audio files join the library and
// land on the track they were dropped on (audio tracks) at the drop point. The track comes from the `data-ctx` marks.

const isMidi = (f: File) => /\.midi?$/i.test(f.name);
// Browsers call a .mid "audio/midi": it must not be decoded as a sample.
const isAudio = (f: File) => !isMidi(f) && (f.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|aif|aiff|flac|ogg)$/i.test(f.name));
const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

export function FileDropHost() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      const target = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.closest('[data-ctx]'))?.closest('[data-ctx]');
      const trackId = target?.getAttribute('data-ctxid') ?? undefined;
      let bar: number | undefined;
      if (target?.getAttribute('data-ctx') === 'lane') {
        const { zoom } = getState();
        bar = Math.max(0, snapBars(layoutPx(e.clientX - target.getBoundingClientRect().left) / zoom, cursorGrid(zoom)));
      }
      try {
        for (const f of files.filter(isMidi)) dropMidiData(f.name, await f.arrayBuffer(), trackId, bar);
        const audio = files.filter(isAudio);
        if (audio.length) {
          const added = await importDroppedFiles(audio);
          setSamples([...getState().samples, ...added]);
          await autoDetectTempos(added);
          const fresh = new Map(getState().samples.map((s) => [s.id, s]));
          // The track under the drop (an audio track), else the one the sample belongs on; several files follow each other.
          let at = bar;
          for (const s of added) {
            await placeSample(fresh.get(s.id) ?? s, trackId ? { trackId, bar: at } : undefined);
            at = undefined;
          }
        }
        if (!files.some((f) => isMidi(f) || isAudio(f))) toast('Nur Audio- und MIDI-Dateien (.mid) lassen sich ablegen.', 'error');
      } catch (err) {
        toast(errorText(err), 'error');
      }
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return null;
}
