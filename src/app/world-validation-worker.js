import { exportPreparedRuntimeState } from '../engine/runtime-state.js';
import { loadInstalledRulesetReference } from '../adapters/installed-packages.js';
import { getActiveRuleset, setActiveRuleset } from '../ruleset/index.js';
import { currentWorldValidationRecipe } from './world-validation-context.js';

// A worker belongs to one world. Reuse only that exact package, resolving
// through the verified adapter instead of importing URLs from messages.
let loaded = null;
self.onmessage = async ({ data }) => {
  if (data?.protocol !== 1 || data.kind !== 'runtime-world-export') return;
  const response = { protocol: 1, kind: 'runtime-world-export-result', id: data.id, generation: data.generation };
  let ruleset;
  try {
    if (data.reference) {
      const { id, version, fingerprint } = data.reference;
      if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Missing fingerprint');
      if (!loaded) loaded = setActiveRuleset(await loadInstalledRulesetReference({ id, version, fingerprint }));
      if (loaded.id !== id || loaded.version !== version || loaded.metadata.packageFingerprint !== fingerprint) {
        throw new Error('World validation package changed');
      }
      ruleset = loaded;
    } else if (!loaded) ruleset = getActiveRuleset();
    if (!ruleset || !data.prepared?.hasCanonicalWorld || !data.recipe || data.recipe !== currentWorldValidationRecipe(ruleset)) {
      throw new Error('World validation context changed');
    }
  } catch (error) {
    self.postMessage({ ...response, infrastructureError: error.message || 'World validation unavailable' });
    return;
  }
  try {
    const json = JSON.stringify(exportPreparedRuntimeState(data.prepared, {
      mapPackage: data.mapPackage, ruleset,
    }));
    self.postMessage({ ...response, json });
  } catch (error) {
    self.postMessage({ ...response, error: {
      name: error?.name || 'Error', message: error?.message || String(error),
      ...(error?.code === undefined ? {} : { code: error.code }),
    } });
  }
};
