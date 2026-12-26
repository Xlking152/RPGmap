// A source server can also serve a production web build. Generate its
// browser-only archive on the first asset request. Never shipped to desktop.
import { inspectRulesetArchive, key } from './ruleset-manifest.mjs';

const cache = new Map();

export function developmentArchive(ruleset) {
  const id = key(ruleset);
  if (!cache.has(id)) cache.set(id, (async () => {
    const { buildRulesetPackage } = await import('../../scripts/build-ruleset.mjs');
    const { bytes } = await buildRulesetPackage(ruleset);
    return inspectRulesetArchive(bytes);
  })());
  return cache.get(id);
}
