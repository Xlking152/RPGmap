import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';

const cityView = 'maps/lanzhou-25d/game-view.js';

export async function verifyCityClient(dist) {
  const manifest = JSON.parse(await readFile(path.join(dist, '.vite', 'manifest.json'), 'utf8'));
  const entry = 'index.html';
  if (!manifest[entry]?.isEntry || !manifest[cityView]?.isDynamicEntry) {
    throw new Error('Desktop client is missing its lazy city view.');
  }
  function reachable(includeDynamic) {
    const visited = new Set();
    const pending = [entry];
    while (pending.length) {
      const key = pending.pop();
      if (visited.has(key)) continue;
      const chunk = manifest[key];
      if (!chunk) throw new Error(`Missing client chunk: ${key}`);
      visited.add(key);
      pending.push(...(chunk.imports || []));
      if (includeDynamic) pending.push(...(chunk.dynamicImports || []));
    }
    return visited;
  }
  if (reachable(false).has(cityView) || !reachable(true).has(cityView)) {
    throw new Error('City view must be reachable on demand, outside the initial page.');
  }
  const files = new Set();
  for (const chunk of Object.values(manifest)) {
    for (const file of [chunk.file, ...(chunk.css || []), ...(chunk.assets || [])]) {
      if (/\.glb$/i.test(file)) throw new Error('Model assets must ship in the installed map, not in the client.');
      if (!file || path.isAbsolute(file) || file.split(/[\\/]/).some(part => part === '..')) {
        throw new Error('Unexpected client asset path.');
      }
      files.add(file);
    }
  }
  await Promise.all([...files].map(async file => {
    if (!(await stat(path.resolve(dist, file))).isFile()) throw new Error(`Client asset is not a file: ${file}`);
  }));
}
