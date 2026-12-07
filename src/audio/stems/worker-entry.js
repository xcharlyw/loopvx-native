// Stem separation worker (bundled by scripts/build-stems.js into public/stems/worker.js, never by Metro): runs SCNet
// (MIT weights, @audio/neural-separate on onnxruntime-web) on the user's own computer. In: { type: 'run', channels,
// sampleRate, model?, weights? }. Out: progress messages, then { type: 'done', stems: { drums: [L, R], … } } or an error.
import separate, { models, REVISIONS } from '@audio/neural-separate';
import { backends, fetchModel } from '@audio/neural-runtime';

const WASM = new URL('./', self.location.href).href;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

async function run({ channels, sampleRate, model = 'scnet', weights }) {
  const have = await backends().catch(() => ['wasm']);
  const device = have.includes('webgpu') ? 'webgpu' : 'wasm';
  post({ type: 'device', device });
  const preset = models[model];
  // fetch the hosted file first, with progress: it lands in the Cache API, where separate() then finds it
  if (!weights && preset && preset.repo && REVISIONS[model]) {
    const url = `https://huggingface.co/${preset.repo}/resolve/${REVISIONS[model]}/${preset.file}`;
    await fetchModel(url, { progress: ({ loaded, total }) => post({ type: 'progress', phase: 'download', done: loaded, total: total || 0 }) });
  }
  const out = await separate(channels, {
    sampleRate,
    model,
    weights,
    device,
    wasmPaths: WASM,
    progress: ({ chunk, totalChunks }) => post({ type: 'progress', phase: 'separate', done: chunk, total: totalChunks }),
  });
  const transfer = [];
  for (const chs of Object.values(out.stems)) for (const c of chs) transfer.push(c.buffer);
  post({ type: 'done', stems: out.stems, sampleRate: out.sampleRate, device }, transfer);
}

self.onmessage = (e) => {
  if (!e.data || e.data.type !== 'run') return;
  run(e.data).catch((err) => post({ type: 'error', message: String((err && err.message) || err) }));
};
