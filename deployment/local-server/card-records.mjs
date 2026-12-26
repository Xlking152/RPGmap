import { CARD_PACK_LIMIT, cardShape, checkCard, checkData, checkId, checkCollectionSize, checkText } from '../../src/rule-cards/data.js';
import { LIBRARY_KIND, LIBRARY_VERSION, validateCardRequirements, validateDefinition } from '../../src/rule-cards/format.js';
import { createTemplateIndex } from '../../src/rule-cards/templates.js';
import { categoryIndex } from '../../src/rule-cards/directories.js';
import { grantCollections } from '../../src/rule-cards/links.js';
import { validateOverrides } from '../../src/rule-cards/library.js';
import { assertWorldPacks } from '../../src/rule-cards/revisions.js';

// Structural checks also apply to saved documents that did not arrive via
// the file importer. Do not run actions or require the caster, private books
// or referenced equipment to be available when restoring a world.
function definitions(pack, rulesetId) {
  checkCard(pack?.kind === LIBRARY_KIND && pack.version === LIBRARY_VERSION && pack.ruleset === rulesetId,
    '持有的规则卡来源无效');
  checkId(pack.packId);
  checkId(pack.revision);
  validateCardRequirements(pack);
  checkCard(Array.isArray(pack.cards) && pack.cards.length && pack.cards.length <= CARD_PACK_LIMIT, '卡包清单无效');
  const index = createTemplateIndex(pack.templates);
  categoryIndex(pack.categories,pack.templates,pack.cards);
  const cards = new Map();
  for (const card of pack.cards) {
    checkId(card?.templateId,'卡片模板编号');
    const template = index.resolve(card.templateId);
    validateDefinition(card,template);
    checkCard(!cards.has(card.id),'存档内卡片编号重复');
    cards.set(card.id,{card,template});
  }
  return cards;
}

export function assertSharedPacks(packs,rulesetId,cache) {
  if (packs === undefined || cache?.verified('cardPacks',packs,rulesetId)) return;
  assertWorldPacks(packs,rulesetId);
  for (const pack of packs) {
    if (cache?.verified('sharedPack',pack,rulesetId)) continue;
    checkCollectionSize(pack);
    definitions(pack,rulesetId);
    cache?.stage('sharedPack',pack,rulesetId);
  }
  cache?.stage('cardPacks',packs,rulesetId);
}

export function assertHeldCards(groups,rulesetId,cache) {
  if (groups === undefined || cache?.verified('heldCards',groups,rulesetId)) return;
  checkCard(Array.isArray(groups),'角色规则卡清单无效');
  const packs = new Set(), ids = new Set(), owners = new Set();
  for (const group of groups) {
    cardShape(group,['pack','instances'],[],'规则卡持有记录');
    const {pack,instances} = group;
    // A character can assemble a source larger than one exchange file.
    const cards = definitions(pack,rulesetId);
    checkCard(!packs.has(pack.packId) && Array.isArray(instances) && instances.length,'卡包来源重复或缺少持有记录');
    packs.add(pack.packId);
    for (const row of instances) {
      cardShape(row,['id','cardId','enabled','generation','bindings','overrides','links'],['grantName'],'持有实例');
      checkCard(typeof row.id === 'string' && /^card-[a-zA-Z0-9_-]{1,96}$/.test(row.id) && !ids.has(row.id) &&
        ids.size < CARD_PACK_LIMIT && cards.has(row.cardId), '持有实例编号重复或缺少定义');
      ids.add(row.id);
      checkCard(Number.isSafeInteger(row.generation) && row.generation > 0 && typeof row.enabled === 'boolean' &&
        Array.isArray(row.links) && (row.enabled || !row.links.length),'持有状态或关联无效');
      if (row.grantName !== undefined) checkText(row.grantName,'原始名称');
      checkCard(row.bindings && typeof row.bindings === 'object' && !Array.isArray(row.bindings),'角色选择无效');
      checkData(row.bindings);
      const {card,template} = cards.get(row.cardId);
      validateOverrides(row.overrides,card,template);
      const targets = new Set();
      for (const link of row.links) {
        cardShape(link,['collection','id'],['original'],'关联能力');
        checkCard(grantCollections.includes(link.collection) && typeof link.id === 'string' && link.id,'能力关联无效');
        const key = link.collection + ':' + link.id;
        checkCard(!targets.has(key),'能力关联重复');
        targets.add(key);
        if (!Object.hasOwn(link,'original')) continue;
        checkCard(link.original?.id === link.id && !owners.has(key),'能力来源无效或重复');
        owners.add(key);
      }
    }
  }
  cache?.stage('heldCards',groups,rulesetId);
}
