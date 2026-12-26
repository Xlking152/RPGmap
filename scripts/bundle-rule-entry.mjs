import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Keep rule projects portable. Linking a checkout by file: URL would hide missing
// modules in the archive and fail when served to a browser on another host.
export async function bundleRuleset(url) {
  const result = await build({
    configFile: false, publicDir: false, logLevel: 'error',
    build: {
      write: false, target: 'esnext',
      lib: { entry: fileURLToPath(url), formats: ['es'] },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const chunks = output.filter(file => file.type === 'chunk');
  assert.equal(chunks.length, 1);
  const [entry] = chunks;
  assert.deepEqual([...entry.imports, ...entry.dynamicImports], []);
  return entry;
}
