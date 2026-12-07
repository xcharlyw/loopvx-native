import fs from 'fs';
import path from 'path';

// scripts/build-stems.js: the worker bundle and the onnxruntime-web .wasm files it loads land in public/stems.
describe('build-stems', () => {
  it('writes worker.js (ES module, model code inside, Node imports only dynamic) and both wasm files', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { build, WASM, GLUE } = require('../scripts/build-stems');
    const out = build();
    const js = fs.readFileSync(out.out, 'utf8');
    expect(js).toContain('scnet');
    expect(js).toContain('huggingface.co');
    expect(js).not.toMatch(/^import\s.*from\s*["']node:/m);
    for (const f of WASM) {
      expect(js).toContain(f);
      expect(fs.statSync(path.join(path.dirname(out.out), f)).size).toBeGreaterThan(1e6);
    }
    for (const f of GLUE) expect(fs.existsSync(path.join(path.dirname(out.out), f))).toBe(true);
  }, 60000);
});
