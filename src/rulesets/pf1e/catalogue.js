import { registerPf1eActions } from './action-index.js';
import { pf1eSpellIndexItem, registerPf1eSpells } from './spell-index.js';
import { WEAPON_GROUP_LABELS, weaponGroupLabels } from './weapon-training.js';
import { PF1E_SIZES } from './actor.js';
import { maneuverActions } from './maneuvers.js';
import { referenceSpellDigest, referenceSpellRules } from './reference-spells.js';
import { METAMAGIC } from './metamagic.js';
import { CARD_SOURCES, CARD_CONDITIONS } from './rule-cards.js';
import { PF1E_BONUS_TYPE_OPTIONS } from './ui-config.js';
import { classRules } from './class-library.js';
import { standardSkills, careerSkill } from './careers.js';
import { featureCatalogue, featureRule, gearRule, reviewedItems, ammunitionFor } from './gear.js';
import { checkCard } from '../../rule-cards/data.js';
import { LIBRARY_KIND, LIBRARY_VERSION } from '../../rule-cards/format.js';

const icon = item => item.icon ? { icon:item.icon.replace(/\.\*$/, '') } : {};
const names = entries => entries.map(([id,name]) => ({id,name}));
const join = (...parts) => [...new Set(parts.filter(Boolean))].join(' · ');

// Build from immutable installation records only. The merged search view may
// contain user overrides, personal books or private spell descriptions.
export async function pf1eCardPacks(store, ruleset, group, selection) {
  const library = ruleset.actor.cardLibrary;
  const active = ruleset.actor.ruleCards.pack.active;
  const packs = [];
  function add(key, title, categories, cards, templates = []) {
    if (selection) {
      if (selection.header.packId !== 'builtin.pf1e.' + key) return;
      cards = cards.filter(card => selection.ids.has(card.id));
      // Spell schools are derived from the whole book, even for one spell.
      categories = selection.header.categories;
    }
    if (!cards.length) return;
    const pack = { kind:LIBRARY_KIND, version:LIBRARY_VERSION, ruleset:'pf1e',
      packId:'builtin.pf1e.' + key, title:'PF1e · ' + title, revision:'1', categories, cards, templates };
    packs.push(library.parse(pack));
  }
  // Only spell and action card ids directly match public item ids.
  const wanted = group === 'spells' || group === 'actions' ? selection?.ids : undefined;
  const items = group === 'skills' ? [] : await store.builtinEntries('pf1e',group,false,wanted);
  const rows = category => items.filter(r => r.category === category);
  if (!group || group === 'spells') {
    const spells = new Map();
    for (const {item} of rows('spells')) {
      const {id,name,source,school,englishName,description} = item;
      const book = source || 'PF1e';
      if (!spells.has(book)) spells.set(book, []);
      spells.get(book).push({
        id, name, templateId:'spell', category:school?.match(/^[\p{L}]+?系/u)?.[0] || '其他', source:book,
        description, ...icon(item), tags:[englishName,school].filter(Boolean),
        requirements:Object.entries(item.spellLevels || {}).map(([c,l]) => c + ' ' + l + ' 环').join('、'),
        instructions:'学习时登记到所选施法来源。准备型施法者还需在法术书中准备。停用或移除此卡不会遗忘法术。',
        modules:{ spell:{ref:id,learn:true} },
      });
    }
    for (const [book,cards] of spells) {
      const schools = [...new Set(cards.map(c => c.category))].map(id => ({id,name:id}));
      add('spells.' + book, '法术 · ' + book, schools, cards);
    }
  }
  if (!group || group === 'actions') {
    const types = new Map(['weapon','maneuver'].flatMap(type => active.catalog(type).map(c => [c.ref,type])));
    add('actions','武器攻击和战技',names([['weapon','武器攻击'],['maneuver','战技']]),
      rows('actions').map(({item,packName}) => {
        const {id,name,description} = item;
        const type = types.get(id);
        checkCard(type, '未登记的内置动作 ' + id);
        return { id,name,templateId:'active',category:type,description,source:packName,...icon(item),
          modules:{active:{type,ref:id}} };
      }));
  }
  if (!group || group === 'features') {
    const feats = new Map(), reference = [];
    for (const {item, packName} of rows('features')) {
      const rule = featureRule(item);
      if (rule) feats.set(rule.id,{item,packName});
      else reference.push({ id:item.id,name:item.name,templateId:'text',category:'reference',...icon(item),
        description:item.description,source:packName,instructions:'仅作资料保留，未关联结算规则。' });
    }
    const cards = featureCatalogue().map(rule => {
      const {item, packName} = feats.get(rule.id) || {};
      return { id:rule.id, name:rule.name, templateId:'passive', category:rule.category,
        description:item?.description || rule.hint, source:packName || 'PF1e 特性规则', ...icon(item || {}),
        ...(item && item.name !== rule.name && {tags:[item.name]}),
        modules:{passive:{ref:rule.id}} };
    });
    add('features','专长与背景',names([['feat','专长'],['trait','背景与缺陷'],['reference','未关联规则的资料']]),
      [...cards, ...reference]);
  }
  if (!group || group === 'classes') {
    const groups = [], features = [];
    for (const {item} of rows('classes')) {
      const mapped = (item.classFeatures || []).filter(f => classRules.has(f.id));
      if (!mapped.length) continue;
      groups.push({id:item.id,name:item.name});
      for (const feature of mapped) {
        const {id,level} = feature;
        const rule = classRules.get(id);
        checkCard(!rule.classId || rule.classId === item.id, '职业绑定不匹配 ' + id);
        const origin = item.name + ' ' + level + ' 级';
        features.push({ id,name:rule.name,category:item.id,templateId:'classFeature',access:{type:'classFeature',ref:id},
          ...icon(item),source:origin, summary:join(origin,feature.name),description:feature.description || rule.hint || feature.ruleSummary,
          requirements:origin + '，由职业成长授予。变体的替换和调整以角色实际获得的能力为准。' });
      }
    }
    add('classes','职业能力',groups,features,[{id:'classFeature',extends:'text',name:'职业能力',revision:'1'}]);
  }
  if (!group || group === 'skills') {
    add('skills','检定技能',names([['skills','标准检定']]),Object.entries(standardSkills).map(([id,name]) => ({
      id,name,category:'skills',templateId:'check',source:'PF1e 标准技能',
      instructions:join('关联属性 ' + careerSkill(name).ability.toUpperCase(),'按原有技能登记检定，不增加等级。'),
      modules:{check:{ref:id}},
    })));
  }
  return packs;
}


function decorate(item, { id, source, category }) {
  if (source !== 'user') {
    if (category === 'features') {
      const rule = featureRule(id);
      if (rule) Object.assign(item, { automation:rule.mode, ruleSummary:rule.hint, enabled:!rule.toggle,
        modifiers:structuredClone(rule.modifiers || []) });
    }
    if (category === 'classes' && Array.isArray(item.classFeatures)) {
      for (const row of item.classFeatures) {
        const rule = featureRule(row?.id);
        if (rule?.category === 'classFeature') Object.assign(row, {automation:rule.mode, ruleSummary:rule.hint});
      }
    }
  }
  if (category === 'monsters' && typeof item.creatureType === 'string' && item.system?.identity &&
    typeof item.system.identity === 'object' && !Array.isArray(item.system.identity) &&
    !item.system.identity.creatureType) item.system.identity.creatureType = item.creatureType;
}

export const catalogue = {
  book: Object.freeze({
    sizes: PF1E_SIZES, weaponGroups: WEAPON_GROUP_LABELS,
    maneuverActions, featureRule, gearRule, reviewedItems, ammunitionFor,
  }),
  cardGroup(id) {
    return /^builtin\.pf1e\.(spells|actions|features|classes|skills)(?:\.|$)/.exec(id)?.[1];
  },
  decorate, weaponGroupLabels, cardPacks: pf1eCardPacks, referenceSpellDigest, referenceSpellRules,
  indexKind(name) {
    if (/^spells(?:-extended-[\w-]+)?\.json$/.test(name)) return 'spells';
    if (/^actions(?:-extra)?\.json$/.test(name)) return 'actions';
  },
  spellIndexItem: pf1eSpellIndexItem, registerSpells: registerPf1eSpells, registerActions: registerPf1eActions,
  clientIndexUrl: '/api/compendiums/pf1e-spell-index',
  tools: {
    skillDie: '1d20',
    createSystem: ({ currentHp, maxHp }) => ({
      health: { current: currentHp, max: maxHp }, runtime: { health: { current: currentHp } },
    }),
    metamagic: Object.keys(METAMAGIC), sources: Object.keys(CARD_SOURCES), conditions: Object.keys(CARD_CONDITIONS),
    bonuses: [...PF1E_BONUS_TYPE_OPTIONS.map(([key]) => key), 'natural'],
  },
};
