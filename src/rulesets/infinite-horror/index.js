import { legacyInitiative } from '../../ruleset/context.js';
import { horrorSheetChecks } from './sheet-checks.js';
import { buildInfiniteHorrorRollSpec } from './actor.js';
import { prepareRuleset } from '../../ruleset/contract.js';
import { declareRuleProfile } from '../../ruleset/execution-profile.js';
import { evaluateDiceCheck } from '../../dice/modes.js';
import { canonicalizeInfiniteHorrorAttributePath, createManualSystem, INFINITE_HORROR_ACTOR, INFINITE_HORROR_ACTOR_SYSTEM_VERSION, skillPlan } from './actor.js';
import { INFINITE_HORROR_RESOURCE_DEFS, INFINITE_HORROR_BAD_STATUS_DEFS } from './definitions.js';
import { INFINITE_HORROR_HEALTH } from './health.js';
import { deriveInfiniteHorrorStatuses, INFINITE_HORROR_STATUS_DEFINITIONS } from './statuses.js';
import {
  guessInfiniteHorrorFormName,
  parseInfiniteHorrorActorSheets,
  importInfiniteHorrorActorXlsx,
} from './importers/xlsx.js';
import {
  INFINITE_HORROR_ACTION_PRESETS,
  catalogueActionPlan,
  evaluateInfiniteHorrorActionCheck,
  resolveInfiniteHorrorActionModifier,
} from './actions.js';
import { INFINITE_HORROR_UI_CONFIG, INFINITE_HORROR_STATUS_CHANGE_LABELS, INFINITE_HORROR_SKILL_PRESETS } from './ui-config.js';

const plain = value => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value)));

export const infiniteHorrorRuleset = declareRuleProfile(prepareRuleset({
  apiVersion: 1,
  id: 'infinite-horror',
  runtimeCapabilities: ['resources', 'forms', 'items'],
  initiative: legacyInitiative,
  title: '无限跑团',
  version: '1.1.0',
  catalogue: { tools: Object.freeze({ createSystem: createManualSystem }),
    compendium:{ title:'无限恐怖', home:'RULES', books:{ RULES:'无限恐怖', OTHER:'其他资料' },
      checks:horrorSheetChecks(buildInfiniteHorrorRollSpec),
      battle:{attack:{badge:'无限恐怖',weaponTitle:'攻击方式',singleLabel:'单次攻击'},
        unranked:true,spellTab:'能力',spellLabel:'超常能力',spellHint:'超常能力 · 按招式使用'},
      inspect({ item, collection, derived }) {
        if (collection==='skills') {
          const data = derived?.checks?.skills?.find(s=>s.id===item.id || s.name===item.name);
          const roll=buildInfiniteHorrorRollSpec(data?.checkValue,item.name+'检定','skill');
          return { type:'技能', mode:'assisted', requirements:'按当前形态的技能记录检定',
            check:Number.isFinite(data?.checkValue) ? '检定值 ' + data.checkValue : item.name,
            skill:{id:data?.id || item.id, label:'检定值', value:data?.checkValue,
              detail:roll?.expression || '当前形态没有可用骰池', fields:[['当前形态',derived?.form?.name],
                ['检定状态',roll ? '可检定' : data ? '无可用骰池' : '未习得'],
                ['技能等级',data?.level],['附加',data?.bonus],['专业',data?.specialties]]} };
        }
        if (['actions','spells'].includes(collection) && item?.targeting && item.check && item.effects) {
          const builtin=INFINITE_HORROR_ACTION_PRESETS.some(a=>a.id===item.id) ? item.id : undefined;
          return { type:'招式与攻击', action:item, mode:'assisted', builtin };
        }
        return {};
      },
      shelf:row=>row.book || (['builtin','ruleset'].includes(row.source) ? 'RULES' : 'OTHER'),
      folders:{
        features:{label:'血统与特质',description:'基因锁与特质'},
        items:{label:'装备',description:'武器、弹药与随身装备'},
        magic:{label:'补给道具',description:'消耗品与恢复药剂',icon:'backpack'},
        actions:{label:'招式与攻击',description:'战斗与支援动作'},
        actors:{label:'轮回者',description:'可导入的角色'},
        monsters:{label:'怪物',description:'怪物与遭遇'},
        skills:{description:'属性与技能检定'},
      },
      folder(row) {
        if (row.category==='spells') return 'actions';
        if (row.category==='items' && ['magic','consumable'].includes(row.kind)) return 'magic';
      },
      skills:INFINITE_HORROR_SKILL_PRESETS.map(skill=>({
        ...skill, description:'关联属性为'+INFINITE_HORROR_STATUS_CHANGE_LABELS['system.attributes.'+skill.ability]+
          '。登记只影响当前形态，初始等级和附加均为 0。已有等级和专长会保留。',
      })),
      skillPlan, actionPlan:catalogueActionPlan } },
  actor: INFINITE_HORROR_ACTOR,
  health: INFINITE_HORROR_HEALTH,
  statuses: {
    definitions: INFINITE_HORROR_STATUS_DEFINITIONS,
    derive: deriveInfiniteHorrorStatuses,
    canonicalizeChangeTarget: (_actor, path) => canonicalizeInfiniteHorrorAttributePath(path),
  },
  vision: {
    visionModel: 'infinite-horror',
    describe(actor, context = {}) {
      return INFINITE_HORROR_ACTOR.derive(actor, context)?.detection
        || Object.freeze({ enabled: false, rangeMeters: 0, preciseRangeMeters: 0, vagueRangeMeters: 0, senses: {} });
    },
  },
  movement: {
    describe(actor, context = {}) {
      const granted = {
        ...(actor?.system?.runtime?.movementCapabilities || {}),
        ...(context.token?.movement?.capabilities || {}),
      };
      return Object.freeze({
        walk: granted.walk !== false,
        swim: granted.swim !== false,
        waterWalk: granted.waterWalk === true,
        fly: granted.fly === true,
        swimCostMultiplier: Number.isFinite(Number(granted.swimSpeedMeters)) ? 1 : 2,
      });
    },
    calculateCost({ defaultCostMeters }) {
      return defaultCostMeters;
    },
  },
  calculations: {
    explain: INFINITE_HORROR_ACTOR.explainCalculation,
  },
  dice: {
    defaultMode: 'infinite-horror',
    defaultThreshold: 7,
    evaluateCheck(rollResult, options = {}) {
      return evaluateDiceCheck(rollResult, {
        ...options,
        mode: 'infinite-horror',
        threshold: options.threshold ?? 7,
      });
    },
  },
  actions: {
    presets: INFINITE_HORROR_ACTION_PRESETS,
    resolveActionModifier: resolveInfiniteHorrorActionModifier,
    evaluateActionCheck: evaluateInfiniteHorrorActionCheck,
  },
  ui: INFINITE_HORROR_UI_CONFIG,
  importers: {
    xlsx: {
      id: 'character-card-v1',
      title: '无限跑团 Excel 角色卡',
      guessFormName: guessInfiniteHorrorFormName,
      parse: parseInfiniteHorrorActorSheets,
      importFile: importInfiniteHorrorActorXlsx,
    },
  },
  metadata: {
    builtIn: true,
    description: 'RPGmap 内置无限跑团规则包。',
  },
}), {
  actorOnlyVision: true,
  readOnlyMovement: true,
  // Runtime grants survive normalization only for canonical linked actors.
  canReuseMovementActor(actor) {
    const system = actor.system;
    return !['forms', 'currentFormId', 'runtime'].some(key => Object.hasOwn(actor, key))
      && plain(system) && system.schemaVersion === INFINITE_HORROR_ACTOR_SYSTEM_VERSION
      && plain(system.runtime) && Array.isArray(system.forms)
      && (system.runtime.movementCapabilities == null || plain(system.runtime.movementCapabilities));
  },
  // Legacy forms without IDs acquire fresh generated IDs on normalization.
  canReuseAfterEffects(actor) {
    const forms = Array.isArray(actor.forms) ? actor.forms : actor.system?.forms;
    return !Array.isArray(forms) || !forms.some(form => form && (typeof form.id !== 'string' || !form.id.trim()));
  },
  validationTables: Object.freeze([INFINITE_HORROR_RESOURCE_DEFS, INFINITE_HORROR_BAD_STATUS_DEFS]),
});

export default infiniteHorrorRuleset;
