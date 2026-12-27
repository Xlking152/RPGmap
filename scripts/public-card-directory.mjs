// Build only. Keep the spell/action registries local to the worker. Feed
// the generator only manifest-approved files, never the author's user data.
import { parentPort, workerData } from 'node:worker_threads';
import { CompendiumStore } from '../deployment/local-server/compendium-store.mjs';
import { compactCardPack } from '../deployment/local-server/card-directory.mjs';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';

const {files,resources} = workerData;
const rule = {...pf1eRuleset,metadata:{resources,packageFingerprint:'build'}};
const packages = { readAsset: async (_,path)=>Buffer.from(files.get(path)) };
const store = new CompendiumStore({ruleset:rule,packages,includeLocal:false});
rule.catalogue.registerSpells(await store.spellIndexFor(rule.id));
rule.catalogue.registerActions(await store.actionIndexFor(rule.id));
const packs = await rule.catalogue.cardPacks(store,rule);
const library = await store.publicLibraryIndex();
parentPort.postMessage({
  cards:JSON.stringify({version:1, ruleset:rule.id, rulesetVersion:rule.version, packs:packs.map(compactCardPack)}),
  library:JSON.stringify({version:1, ruleset:rule.id, packs:library}),
});
