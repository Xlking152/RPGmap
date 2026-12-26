import { createHash } from 'node:crypto';
import { searchableCards } from './card-directory.mjs';
import { CARD_PACK_LIMIT, checkCard, checkId } from '../../src/rule-cards/data.js';
import { LIBRARY_KIND, LIBRARY_VERSION, validateCardRequirements } from '../../src/rule-cards/format.js';

// Only immutable public content from the selected rule may be shared. A
// custom or older rule can keep providing its existing full catalogue.
export function builtinCardProvider(store) {
  const cache = new WeakMap();
  function once(rule,key,load) {
    if (!cache.has(rule)) cache.set(rule,new Map());
    const entries = cache.get(rule);
    if (!entries.has(key)) entries.set(key,Promise.resolve().then(load).catch(error=>{
      entries.delete(key);
      throw error;
    }));
    return entries.get(key);
  }

  const provide = async (rule,group) => {
    const build = rule?.catalogue?.cardPacks;
    if (!build || !store.ownsCatalogue?.(rule)) return [];
    return once(rule,group || 'all',()=>build(store,rule,group));
  };
  provide.directory = async rule => {
    const file = rule?.metadata?.resources?.cardDirectory;
    if (!file || !rule.catalogue?.cardGroup || !store.ownsCatalogue?.(rule) || !store.packages) return null;
    return once(rule,'directory',async()=>{
      const fingerprint = rule.metadata.packageFingerprint;
      const raw = await store.packages.readAsset({id:rule.id,version:rule.version,fingerprint},file);
      const data = JSON.parse(raw.toString('utf8'));
      checkCard(data?.version === 1 && data.ruleset === rule.id && data.rulesetVersion === rule.version &&
        Array.isArray(data.packs),'规则卡目录与所选规则不匹配');
      const seen = new Set();
      return data.packs.map(pack=>{
        checkId(pack?.packId);
        checkId(pack.revision);
        checkCard(pack.kind === LIBRARY_KIND && pack.version === LIBRARY_VERSION &&
          pack.ruleset === rule.id && rule.catalogue.cardGroup(pack.packId) && !seen.has(pack.packId),
          '规则卡目录包含未知或重复来源');
        seen.add(pack.packId);
        validateCardRequirements(pack);
        checkCard(Array.isArray(pack.cards) && pack.cards.length && pack.cards.length <= CARD_PACK_LIMIT,'规则卡目录条目无效');
        const ids = new Set();
        for (const card of pack.cards) {
          checkId(card?.id);
          checkCard(!ids.has(card.id),'规则卡目录编号重复');
          ids.add(card.id);
        }
        const stamp = createHash('sha256').update(JSON.stringify([fingerprint,pack.packId,pack.revision])).digest('hex');
        return {source:'builtin',visibility:'players',directory:true,stamp,pack};
      });
    });
  };
  provide.detail = async (rule,id,ids,header) => {
    const group = rule.catalogue.cardGroup(id);
    checkCard(group,'规则卡目录缺少对应来源');
    // An individual selection must not populate a cache of all the other
    // cards. A full-group export already in flight can satisfy it directly.
    const packs = ids?.size && !cache.get(rule)?.has(group)
      ? await rule.catalogue.cardPacks(store,rule,group,{ids,header})
      : await provide(rule,group);
    return packs.find(pack=>pack.packId === id);
  };
  // Text search must not pin every executable card and template in the
  // detail cache. Reuse a group if open, otherwise retain just id + text.
  provide.searchRows = async (rule,id) => {
    const group = rule.catalogue.cardGroup(id);
    checkCard(group,'规则卡目录缺少对应来源');
    const index = await once(rule,'search:' + group,async () => {
      const packs = await (cache.get(rule).get(group) ?? rule.catalogue.cardPacks(store,rule,group));
      return new Map(packs.map(pack => [pack.packId,searchableCards(pack)]));
    });
    checkCard(index.has(id),'规则卡版本已变化，请刷新合集','document_field_conflict');
    return index.get(id);
  };
  return provide;
}
