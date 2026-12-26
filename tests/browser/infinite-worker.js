// The hosted client never persists a multiplayer projection. Exercise the
// standalone validator in a separate browser document using the GM export.
import { loadInstalledRulesetReference } from '../../src/adapters/installed-packages.js';
import { setActiveRuleset } from '../../src/ruleset/index.js';
import { exportRuntimeState } from '../../src/engine/runtime-state.js';
import { createWorldValidationWork } from '../../src/app/world-validation-work.js';

globalThis.checkExport = async ({ state, reference, mapPackage }) => {
  const ruleset = setActiveRuleset(await loadInstalledRulesetReference(reference));
  const expected = JSON.stringify(exportRuntimeState(state, { mapPackage, ruleset }));
  let reply;
  const validation = createWorldValidationWork({ mapPackage, ruleset, workerFactory() {
    const worker = new Worker(new URL('../../src/app/world-validation-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', event => { reply = event.data; });
    return worker;
  } });
  try {
    const actual = await validation.serialize(state);
    if (!reply?.json || reply.json !== actual || actual !== expected) {
      throw Error(reply?.infrastructureError || reply?.error?.message || 'Worker did not return the full matching export');
    }
    return { bytes: new TextEncoder().encode(actual).length, checks: 'worker=local' };
  } finally { validation.dispose(); }
};
