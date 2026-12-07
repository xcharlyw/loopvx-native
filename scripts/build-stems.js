// Builds the stem separation worker: src/audio/stems/worker-entry.js bundled with @audio/neural-separate and
// onnxruntime-web (esbuild, an ES module worker) -> public/stems/worker.js, plus the two onnxruntime-web .wasm files the
// bundled builds load (wasm: ort-wasm-simd-threaded.wasm, webgpu: ...asyncify.wasm). Runs from copy-web-assets.js
// (npm install and the Vercel build). Generated, not committed. Kept out of Metro: the app only starts the worker by URL.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const OUT = path.join(root, 'public', 'stems');
// with a wasmPaths prefix onnxruntime-web also loads its .mjs glue from there (not the copy inside the bundle)
const WASM = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.asyncify.wasm'];
const GLUE = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.asyncify.mjs'];

function build() {
  const esbuild = require('esbuild');
  fs.mkdirSync(OUT, { recursive: true });
  esbuild.buildSync({
    entryPoints: [path.join(root, 'src/audio/stems/worker-entry.js')],
    outfile: path.join(OUT, 'worker.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    // Node-only branches of the libraries (their weight cache) are never taken in a browser
    external: ['node:*'],
    logLevel: 'error',
  });
  const dist = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
  for (const f of [...WASM, ...GLUE]) fs.copyFileSync(path.join(dist, f), path.join(OUT, f));
  return { out: path.join(OUT, 'worker.js'), wasm: WASM.map((f) => path.join(OUT, f)) };
}

module.exports = { build, WASM, GLUE };
if (require.main === module) console.log('built', path.relative(root, build().out));
