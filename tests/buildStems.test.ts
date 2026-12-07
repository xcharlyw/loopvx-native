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

  it('stops the build on Vercel or in CI when the worker cannot be built, only warns locally', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildOrFail } = require('../scripts/build-stems');
    const broken = () => {
      throw new Error('Could not resolve "@audio/neural-separate"');
    };
    const log = { log: jest.fn(), warn: jest.fn() };
    expect(() => buildOrFail({ VERCEL: '1' }, broken, log)).toThrow(/stem worker build failed: Could not resolve/);
    expect(() => buildOrFail({ CI: 'true' }, broken, log)).toThrow(/stem worker build failed/);
    expect(buildOrFail({}, broken, log)).toBeNull();
    expect(log.warn).toHaveBeenCalledWith('stem worker not built:', 'Could not resolve "@audio/neural-separate"');
    const ok = buildOrFail({ VERCEL: '1' }, () => ({ out: 'public/stems/worker.js' }), log);
    expect(ok).toEqual({ out: 'public/stems/worker.js' });
  });
});
