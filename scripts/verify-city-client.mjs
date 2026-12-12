import path from 'node:path';
import { readFile, readdir, stat } from 'node:fs/promises';

const room = 'src/runtime/hosted-map-runtime.js';
const retiredAsset = /(?:^|[\\/])(?:lanzhou-25d[\\/]|game-view(?:-[\w-]+)?\.(?:js|css)$)|\.(?:glb|gltf|blend)$/i;

export async function verifyCityClient(dist) {
  const manifest = JSON.parse(await readFile(path.join(dist, '.vite', 'manifest.json'), 'utf8'));
  const entry = 'index.html';
  if (!manifest[entry]?.isEntry || !manifest[room]?.isDynamicEntry) {
    throw new Error('Desktop client is missing its lazy map runtime.');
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
  if (reachable(false).has(room) || !reachable(true).has(room)) {
    throw new Error('Map runtime must be reachable on demand, outside the initial page.');
  }
  // Check the entire payload, including stale files not referenced by the new manifest.
  const payload = await readdir(dist, { recursive: true });
  if ([...payload, ...Object.keys(manifest)].some(file => retiredAsset.test(file))) {
    throw new Error('The 2D client cannot contain retired renderer assets.');
  }
  const files = new Set();
  for (const chunk of Object.values(manifest)) {
    for (const file of [chunk.file, ...(chunk.css || []), ...(chunk.assets || [])]) {
      if (retiredAsset.test(file)) throw new Error('The 2D client cannot contain retired renderer assets.');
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
