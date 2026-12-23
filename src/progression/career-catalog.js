const strings = list => Array.isArray(list) ? list.filter(s=>typeof s==='string' && s.trim()).map(s=>s.trim()) : [];
const array = value => Array.isArray(value) ? value : [];

export function careerContext(actor,plan,context) {
  const ids = new Set([plan.classId,plan.mythicPathId,actor.system?.identity?.className]);
  const variants = new Set([plan.archetypeId,...strings(plan.archetypeIds)]);
  for (const c of array(actor.system?.classes)) {
    ids.add(c.classPackId||c.id);
    if ((c.classPackId||c.id)===plan.classId) {
      variants.add(c.archetypeId);
      strings(c.archetypeIds).forEach(id=>variants.add(id));
    }
  }
  const feats = new Set(strings(plan.chosenFeats));
  return {
    classes:array(context.classes).filter(c=>ids.has(c.id)||ids.has(c.name)),
    archetypes:array(context.archetypes).filter(a=>variants.has(a.id)||variants.has(a.name)),
    feats:array(context.feats).filter(f=>feats.has(f.id)||feats.has(f.name)),
  };
}

// The store returns user packs first. First occurrence of an id wins, just as
// it does in compendium search. Fetching packs avoids the 200-result search
// window and one network round-trip per archetype.
export async function loadCareerCatalog(packs,getPack) {
  const result = { classes:[],archetypes:[],feats:[] };
  const seen = new Set();
  const selected = packs.filter(p=>['classes','archetypes','features','mixed'].includes(p.category));
  const contents = await Promise.all(selected.map(p=>getPack(p.packId)));
  for (const [i,pack] of contents.entries()) {
    const category=pack?.category||selected[i].category;
    for (const item of array(pack?.items)) {
      const kind=category==='mixed'?item?.category:category;
      const target=kind==='features'?'feats':kind;
      if (!Object.hasOwn(result,target) || !item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      result[target].push(item);
    }
  }
  return result;
}
