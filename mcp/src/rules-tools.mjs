import { CARD_PACK_LIMIT, CARD_FORMAT_VERSION } from '../../src/actions/rule-card-pack.js';
import { registeredPf1eRuleset } from '../../src/ruleset/index.js';
import { createHash, randomUUID } from 'node:crypto';
import { actorUsesIndependentInstances } from '../../src/actor/classification.js';

function reject(message, code = 'mcp_invalid_params') {
  throw Object.assign(new Error(message), { code });
}

export function previewKey(snapshot, operation) {
  // A content key for optimistic concurrency, never an authorization credential.
  return createHash('sha256')
    .update(JSON.stringify([snapshot.worldId, snapshot.revision, operation]))
    .digest('hex')
    .slice(0, 32);
}

export function requirePreview(args, expected) {
  if (args.previewId !== expected) reject('预览已过期或参数已变化，请重新预览。', 'stale_preview');
}

export const spellTargetFields = {
  focusedTargetId: { type: 'string', description: '使用集中法术时选择一个生效目标，只有其豁免 DC +2。' },
  excludedTargetIds: {
    type: 'array',
    uniqueItems: true,
    maxItems: 64,
    items: { type: 'string' },
    description: '使用甄选法术时从 eligibleTargetIds 排除至多 exclusionLimit 个目标。',
  },
  repeatOf: {
    type: 'string',
    description: '预览的 repeat.repeatOf。续用已有法术且仅消耗次数，不同时传新环位、准备位或超魔。',
  },
  meteors: {
    type: 'array',
    minItems: 4,
    maxItems: 4,
    description: '流星爆四处落点。每颗指定地图坐标或直接瞄准一个可见的 tokenId。省略时四颗均用 targetPoint。',
    items: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' }, tokenId: { type: 'string' } },
      additionalProperties: false,
    },
  },
  projectiles: {
    type: 'array',
    minItems: 1,
    maxItems: 5,
    items: { type: 'integer', minimum: 1, maximum: 5 },
    description:
      '按 targetIds 顺序分配飞弹、射线或石盘，总数为 volley.count。省略时尽量均分，余数从首个目标开始分配。',
  },
  sharpDiscs: {
    type: 'array',
    uniqueItems: true,
    maxItems: 3,
    items: { type: 'integer', minimum: 1, maximum: 3 },
    description: '石盘中选用挥砍的序号，从 1 开始，其余为钝击。',
  },
};
const sourceSchema = registeredPf1eRuleset?.catalogue.tools;
export function castingOptions(schema = sourceSchema) {
  const choices = schema?.metamagic;
  return {
  metamagic: {
    type: 'array',
    uniqueItems: true,
    ...(choices?.length && { maxItems: choices.length }),
    items: { type: 'string', ...(choices?.length && { enum: choices }) },
    description: '原样传入选择的 slotOptions 中的 metamagic 与 slotLevel。',
  },
  slotLevel: {
    type: 'integer',
    minimum: 0,
    maximum: 9,
    description: '默认只用本环。高环代付须先经玩家确认，按 slotOptions 重新预览。',
  },
  heighten: { type: 'boolean', description: '法术升阶专长。明确选择才提高有效环级及 DC，普通代付不填。' },
  prepareOnCast: {
    type: 'boolean',
    description: '准备型职业在玩家确认满足准备条件后，使用指定的高环空位补准备并施放。',
  },
};

}

export const castingFields = castingOptions();

export function ruleCardTools(target, anyOf, schema = sourceSchema) {
  const castingFields = castingOptions(schema);
  const properties = {
    ...target,
    action: {
      type: 'string',
      enum: ['save', 'toggle', 'delete', 'import', 'export', 'replace', 'remove', 'use', 'undo', 'catalog','held','update','manage'],
      default: 'save',
      description:
        'catalog 只读浏览资源、绑定卡与可选项。save/toggle/delete 管理自定义被动。import 导入混合卡包，export 只读导出。replace/remove 修改或移除自定义技能。use 释放已学主动卡，undo 撤销战报。',
    },
    preset: {
      type: 'string',
      enum: ['effect', 'helper', 'record'],
      description:
        '仅 catalog 且 kind=spell。effect 含数值或状态，helper 仅检定、范围或计时，record 仅登记施法，效果待做。',
    },
    kind: {
      type: 'string',
      enum: ['spell', 'weapon', 'maneuver', 'feat', 'trait', 'classFeature'],
      description: '仅 catalog。按资源类型筛选。',
    },
    query: { type: 'string', maxLength: 100, description: '仅 catalog。搜索名称或标识。指定 ref 后用于搜索可选项。' },
    ref: { type: 'string', maxLength: 180, description: '仅 catalog。查询一张内置卡，按 choice.key 填写其选项。' },
    offset: { type: 'integer', minimum: 0, description: '仅 catalog。下一页请传 nextOffset。' },
    limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
    part: {
      type: 'integer',
      minimum: 1,
      description: '仅 export 使用。若返回 partCount，从 1 开始逐份读取独立卡包。',
    },
    actionId: { type: 'string', description: '使用 get_actor_sheet 里 actions 的 id。释放时还须传 tokenId。' },
    resolutionId: { type: 'string', description: '要撤销的战报 ID。' },
    targetIds: { type: 'array', items: { type: 'string' }, uniqueItems: true, maxItems: 64 },
    targetPoint: {
      type: 'object',
      required: ['x', 'y'],
      additionalProperties: false,
      properties: { x: { type: 'number' }, y: { type: 'number' } },
    },
    ...castingFields,
    ...spellTargetFields,
    headingDeg: { type: 'number' },
    castingSourceId: { type: 'string' },
    preparedSlotId: { type: 'string' },
    powerValues: {
      type: 'object',
      maxProperties: 16,
      additionalProperties: { type: 'number' },
      description: '仅限 use。对照预览返回的 powerInputs 按 id 填数值，例：制作卡的 level、rank。',
    },
    effectChoice: { type: 'string', description: '法术效果或主动卡的检定选项，取自预览的 effectOptions。' },
    energyType: { type: 'string', enum: ['fire', 'cold', 'electricity', 'acid', 'sonic'] },
    instanceId: {type:'string',description:'held 查单卡详情。manage 管理角色持有记录。'},
    change: {type:'string',enum:['enable','disable','customize','remove'],description:'仅用于 manage。'},
    overrides: {type:'object',description:'仅 customize，可覆盖 name、description 和 values。'},
    selections: {type:'array',maxItems:CARD_PACK_LIMIT,items:{type:'object'},
      description:'仅 v3 import。与包内卡片逐一对应，可传 bindings、enabled、overrides。'},
    pack: {
      type: 'object',
      anyOf:[{
        type:'object',required:['kind','version','ruleset','packId','revision','cards'],
        properties:{kind:{const:'rule-card-pack'},version:{const:3},ruleset:{type:'string'},packId:{type:'string'},
          revision:{type:'string'},cards:{type:'array',minItems:1,maxItems:CARD_PACK_LIMIT,items:{type:'object'}}},
      },{
        type:'object',
      required: ['version', 'ruleset', 'cards'],
      additionalProperties: false,
      properties: {
        version: { type: 'integer', enum: [CARD_FORMAT_VERSION] },
        ruleset: { type: 'string' },
        cards: {
          type: 'array',
          minItems: 1,
          maxItems: CARD_PACK_LIMIT,
          items: {
            type: 'object',
            required: ['mode'],
            properties: {
              mode: { type: 'string', enum: ['passive', 'active'] },
              type: { type: 'string' },
              ref: { type: 'string' },
              name: { type: 'string' },
              id: { type: 'string' },
              choice: { type: 'string' },
              weaponActionId: { type: 'string' },
              castingSourceId: { type: 'string' },
            },
          },
        },
      },
      }],
      description:'v3 共享定义包传 import 或 update。更新须含已持有的全部卡片。v2 混合包沿用原有 mode、type、ref。',
    },
    cardId: { type: 'string', description: '修改、启停或删除时传 get_actor_sheet 返回的自定义卡 ID。' },
    card: {
      type: 'object',
      additionalProperties: false,
      required: ['version', 'ruleset', 'name', 'source', 'enabled', 'when', 'changes'],
      properties: {
        version: { type: 'integer', enum: [1] },
        ruleset: { type: 'string', enum: ['pf1e'] },
        name: { type: 'string', minLength: 1, maxLength: 36 },
        source: { type: 'string', ...(schema?.sources && { enum: schema.sources }) },
        itemId: {
          type: 'string',
          minLength: 1,
          maxLength: 160,
          description: '仅限 item 来源。绑定背包物品后，须已装备且未耗尽。',
        },
        enabled: { type: 'boolean' },
        when: {
          type: 'string',
          ...(schema?.conditions && { enum: schema.conditions }),
          description: 'fear 仅限豁免。武器条件仅限匹配的攻击和伤害。',
        },
        changes: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['target', 'mode', 'value', 'bonusType'],
            properties: {
              target: {
                type: 'string',
                maxLength: 127,
                description: '只传目标调用 preview_rule_card，按返回的 targets 选择属性。',
              },
              mode: { type: 'string', enum: ['add'] },
              value: { type: 'integer', minimum: -99, maximum: 99, description: '抗力与减伤只接受非负无类型数值。' },
              bonusType: { type: 'string', ...(schema?.bonuses && { enum: schema.bonuses }) },
            },
          },
        },
      },
    },
    enabled: { type: 'boolean', description: 'toggle 的目标状态。' },
    attackType: { type: 'string', enum: ['melee', 'ranged'] },
    meters: { type: 'number', minimum: 0, description: '仅供条件试算，不写入角色。' },
    fear: { type: 'boolean' },
  };
  return [
    {
      name: 'preview_rule_card',
      description:
        'catalog 查资源，传 ref 查角色选项。held 列已持有通用卡，传 instanceId 读详情。import 学习，update 更新已持有包，manage 管理持有记录，export 按 part 导出。use 以 tokenId、actionId 和目标预览主动卡，undo 预览撤销。仅传目标可查字典与示例。',
      inputSchema: { type: 'object', additionalProperties: false, anyOf, properties },
    },
    {
      name: 'apply_rule_card',
      description:
        'GM 确认导入、编辑、释放或撤销。原样传入 preview_rule_card 的参数并附加 previewId。释放已自动扣费，不要重复消耗。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        anyOf,
        required: ['previewId'],
        properties: { ...properties, previewId: { type: 'string' } },
      },
    },
  ];
}

export function planCard({ args, snapshot, service, actor, token, target, effects, applying }) {
  if (!service) reject('当前规则集不支持 PF1e 规则卡', 'rule_cards_unavailable');
  if (!token && actorUsesIndependentInstances(actor)) reject('独立实例须指定 tokenId', 'instance_target_required');
  const scope = token?.actorLink === false ? 'syntheticActor' : 'actor';
  const identity = { revision: snapshot.revision, ...target, scope, actorName: actor.name };
  if (
    !applying &&
    args.card === undefined &&
    args.cardId === undefined &&
    (args.action === undefined || args.action === 'save')
  ) {
    return {
      summary: {
        ...identity,
        sources: service.sources,
        conditions: service.conditions,
        targets: Object.fromEntries(service.targets(actor)),
        bonusTypes: Object.fromEntries(service.bonusTypes),
        ...(service.pack && {
          activeTypes: service.pack.active.types,
          catalog: { action: 'catalog', kind: 'feat', query: '专攻' },
          damageTypes: service.pack.active.elements,
          scaling: {
            targets: service.pack.active.scalingLabels,
            ability: service.pack.active.scalingAbilities,
            level: service.pack.active.scalingLevels,
            example: {
              dc: { ability: 'int', level: 'half' },
              damage: { dice: { perLevels: 1, sides: 6, maxDice: 10 } },
            },
            healingExample: { healing: { level: 'full', levelCap: 5 } },
          },
          timedModifier: {
            trigger: 'always',
            rounds: 3,
            changes: [{ target: 'system.defense.ac', mode: 'add', value: 2, bonusType: 'deflection' }],
          },
          costs: service.pack.active.resources(actor).map(({ id, name }) => ({ resourceId: id, name })),
          statuses: Object.fromEntries(service.pack.active.statuses),
          packExample: service.pack.wrap([
            { mode: 'active', type: 'weapon', ref: 'pf1e-longsword' },
            { mode: 'active', type: 'maneuver', ref: 'pf1e-trip' },
            { mode: 'active', type: 'spell', ref: 'pf1e-burning-hands' },
            {
              mode: 'active',
              type: 'ability',
              id: 'rc-heal',
              name: '自疗',
              rangeMeters: 0,
              targeting: { mode: 'self' },
              check: { kind: 'none' },
              effects: { healing: '1d8+1' },
            },
          ]),
        }),
        example: {
          version: 1,
          ruleset: 'pf1e',
          name: '沉着出手',
          source: 'feat',
          enabled: true,
          when: 'always',
          changes: [{ target: 'system.combat.attack', mode: 'add', value: 1, bonusType: 'morale' }],
        },
      },
    };
  }
  const action = args.action ?? 'save';
  if (!['save', 'toggle', 'delete'].includes(action)) reject('action 应为 save、toggle 或 delete');
  if (args.attackType !== undefined && !['melee', 'ranged'].includes(args.attackType)) reject('无效的攻击方式');
  if (args.meters !== undefined && !(Number.isFinite(args.meters) && args.meters >= 0)) reject('距离须为非负数');
  if (args.fear !== undefined && typeof args.fear !== 'boolean') reject('fear 须为布尔值');
  if (action === 'toggle' ? typeof args.enabled !== 'boolean' : args.enabled !== undefined)
    reject('仅 toggle 需要布尔值 enabled');
  if (action !== 'save' && args.card !== undefined) reject('仅 save 可指定 card');
  const old = actor.system.features?.find((f) => f.id === args.cardId && f.ruleCard);
  if ((action !== 'save' || args.cardId !== undefined) && !old) reject('找不到自定义规则卡', 'rule_card_not_found');
  const previous = old && service.export(old);
  const candidate = action === 'save' ? args.card : { ...previous, enabled: action === 'toggle' && args.enabled };
  const { attackType, meters, fear } = args;
  const result = service.preview(actor, candidate, {
    cardId: old?.id,
    effects,
    attackType,
    meters,
    fear,
    remove: action === 'delete',
  });
  const previewId = previewKey(snapshot, [
    'ruleCard',
    target,
    action,
    old?.id,
    previous,
    result.card,
    attackType,
    meters,
    fear,
  ]);
  if (applying) requirePreview(args, previewId);
  const cardId = old?.id || (applying ? 'card-' + randomUUID() : undefined);
  const operation =
    action === 'delete'
      ? { type: 'ruleCard.delete', cardId, expectedCard: previous }
      : {
          type: 'ruleCard.upsert',
          cardId,
          card: result.card,
          ...(old ? { expectedCard: previous } : { create: true }),
        };
  return {
    summary: { ...identity, action, cardId, ...result, previous, previewId, status: 'preview' },
    operation: { type: 'actor.runtime.perform', payload: { ...target, operation } },
  };
}

export const weaponTool = {
  name: 'weapon_attack',
  description:
    'PF1e 单体武器动作，含战斗栏首格和徒手。先 preview 得到命中、目标 AC、伤害、弹药与 previewId，再原样带 previewId 改用 resolve。undo 只需 resolutionId。每击自动结算，不重复扣费。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['action'],
    properties: {
      action: { type: 'string', enum: ['preview', 'resolve', 'undo'] },
      sceneId: { type: 'string' },
      casterTokenId: { type: 'string' },
      targetTokenId: { type: 'string' },
      actionId: {
        type: 'string',
        description: '取自 get_actor_sheet 的 primaryAttack.id 或标有 weaponAttack 的 actions[].id。',
      },
      followMode: {
        type: 'string',
        enum: ['cleave', 'finish'],
        description: 'cleave 顺势斩，finish 终势斩。与全回合、借机和要害打击互斥。',
      },
      followTargets: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 63,
        minItems: 1,
        uniqueItems: true,
        description: '按追加攻击顺序列出后续目标，不含 targetTokenId。每击均重新检定，条件不满足时停止。',
      },
      fullAttack: { type: 'boolean', description: '按 BAB 进行同武器连续攻击。' },
      hand: { type: 'string', enum: ['main', 'two', 'off'], description: '近战持用方式，默认按武器判断。' },
      weaponDamageType: {
        type: 'string',
        description: '可选其一时从预览的 weaponDamageTypes 选择。默认第一项。变更后重新预览。',
      },
      flurry: { type: 'boolean', description: '武僧疾风连击，须启用 fullAttack 且使用徒手或武僧武器。' },
      offhandActionId: { type: 'string', description: '双持全回合攻击的副手近战武器 ID，需与 fullAttack 一起提供。' },
      criticalFeats: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 2,
        uniqueItems: true,
        description: '确认重击时触发的专长中文名。默认第一项，有重击熟稔时默认前两项。传 [] 停用。',
      },
      vitalStrike: { type: 'boolean', description: '单次攻击动作启用已登记的最高要害打击。' },
      movementSquare: {
        type: 'integer',
        minimum: 1,
        description: '因撤退移动引发借机时，正在离开的格数，从 1 开始。',
      },
      mounted: {
        type: 'string',
        enum: ['double', 'run'],
        description: '骑乘远程射击，倍速移动或奔跑。按已启用专长计算。',
      },
      singleAdjacent: { type: 'boolean', description: '目标仅邻接一个敌人，检查决斗专家。' },
      nonlethal: { type: 'boolean', description: '使用近战武器造成非致命伤害，按武器与已学特性计算。' },
      lethalUnarmed: { type: 'boolean', description: '具备精通徒手打击时选择致命伤害。' },
      movingOpportunity: { type: 'boolean', description: '因移动引发的借机攻击，与 opportunity 一起设为 true。' },
      opportunity: { type: 'boolean', description: '本次为借机攻击，仅单击。' },
      duel: { type: 'boolean', description: '仅该攻击者威胁目标。' },
      surprise: { type: 'boolean', description: '突袭轮。' },
      flanking: { type: 'boolean', description: '已确认近战夹击。系统加命中并触发相应规则。' },
      targetInMelee: { type: 'boolean', description: '是否射入近战。' },
      powerAttack: { type: 'boolean', description: '本次近战是否使用猛力攻击。省略时沿用卡片。' },
      deadlyAim: { type: 'boolean', description: '本次远程是否使用致命瞄准。省略时沿用卡片。' },
      previewId: { type: 'string' },
      resolutionId: { type: 'string' },
    },
  },
};

export function weaponRequest(args, sceneId) {
  const { action, casterTokenId, targetTokenId, actionId, hand, fullAttack = false, targetInMelee = false } = args;
  if (action === 'undo') return { sceneId, action, resolutionId: args.resolutionId };
  if (!['preview', 'resolve'].includes(action)) reject('请先预览再确认武器攻击');
  if (
    ![casterTokenId, targetTokenId, actionId].every((id) => typeof id === 'string' && id.trim() && id.length <= 160)
  ) {
    reject('请提供攻击者、目标棋子与武器动作 ID');
  }
  const { weaponDamageType, powerAttack, deadlyAim } = args;
  if (weaponDamageType !== undefined && (typeof weaponDamageType !== 'string' || !weaponDamageType.trim())) {
    reject('请选择有效的武器伤害类型');
  }
  return {
    sceneId,
    casterTokenId,
    targetTokenId,
    actionId,
    hand,
    fullAttack,
    targetInMelee,
    ...(args.offhandActionId !== undefined && { offhandActionId: args.offhandActionId }),
    ...Object.fromEntries(
      [
        'followMode',
        'followTargets',
        'flanking',
        'flurry',
        'opportunity',
        'duel',
        'surprise',
        'criticalFeats',
        'vitalStrike',
        'lethalUnarmed',
        'singleAdjacent',
        'nonlethal',
        'mounted',
        'movementSquare',
        'movingOpportunity',
      ]
        .filter((k) => args[k] !== undefined)
        .map((k) => [k, args[k]])
    ),
    weaponDamageType,
    powerAttack,
    deadlyAim,
  };
}

export function weaponReplay(snapshot, args, request) {
  if (args.action !== 'resolve' || !/^[0-9a-f]{32}$/.test(args.previewId)) return null;
  const id = 'weapon-' + args.previewId;
  const data = snapshot.state.preferences.chatSystem?.messages?.find((m) => m.data?.resolutionId === id)?.data;
  if (!data?.directWeapon) return null;
  if (previewKey({ ...snapshot, revision: data.previewRevision }, ['weapon', request]) !== args.previewId) {
    reject('攻击者、动作或目标已变化，请重新预览。', 'stale_preview');
  }
  const t = data.targets[0];
  return {
    ...request,
    resolutionId: id,
    repeated: true,
    revision: snapshot.revision,
    status: data.status,
    ...(data.followMode && {
      followMode: data.followMode,
      followLabel: data.followLabel,
      followTargets: data.targets
        .slice(1)
        .filter((t) => t.tokenId !== request.casterTokenId)
        .map(({ tokenId, check, appliedDamage, damageSegments }) => ({
          tokenId,
          check,
          appliedDamage,
          damageSegments,
        })),
    }),
    checks: t.attackChecks || [t.check],
    appliedDamage: t.appliedDamage,
    damageSegments: t.damageSegments,
    unresolvedDR: t.unresolvedDR,
    tacticalSources: t.tacticalSources || [],
    tacticalNotes: t.tacticalNotes || [],
    resourceConsumed: data.resourceConsumed,
    resourcesRefunded: data.resourcesRefunded,
  };
}

// The preview binds the normalized request, including the caller's optional
// resolution ID. New callers can leave it out and retry using just previewId.
export function spellPlan(snapshot, args, payload) {
  const request = { ...payload };
  if (args.resolutionId === undefined) delete request.resolutionId;
  const key = (revision) => previewKey({ worldId: snapshot.worldId, revision }, ['spell', request]);
  if (args.action === 'preview') return { previewId: key(snapshot.revision) };
  const { previewId } = args;
  if (typeof previewId !== 'string' || !/^[0-9a-f]{32}$/.test(previewId)) reject('请先预览法术', 'stale_preview');
  const resolutionId = request.resolutionId || 'spell-' + previewId;
  const entry = snapshot.state.preferences.chatSystem?.messages?.find(
    (m) => m.data?.resolutionId === resolutionId
  )?.data;
  if (entry?.quickSpell && entry.spellPreviewId === previewId && key(entry.previewRevision) === previewId) {
    const { sceneId, spellId, casterTokenId } = request;
    return {
      replay: {
        tool: 'cast_spell',
        action: 'scene.spell.cast',
        sceneId,
        spellId,
        casterTokenId,
        resolutionId,
        repeated: true,
        revision: snapshot.revision,
        status: entry.status,
        targetIds: entry.targets.map((t) => t.tokenId),
        resourceConsumed: entry.resourceConsumed,
        resourcesRefunded: entry.resourcesRefunded,
        automation: entry.automation,
        gmNotes: entry.gmNotes,
        spellLevel: entry.spellLevel,
        slotLevel: entry.slotLevel,
        effectiveLevel: entry.effectiveLevel,
        casterLevel: entry.casterLevel,
        dc: entry.dc,
        sourceName: entry.sourceName,
        results: spellOutcomes(entry),
      },
    };
  }
  requirePreview(args, key(snapshot.revision));
  return { payload: { ...request, resolutionId, spellPreviewId: previewId, previewRevision: snapshot.revision } };
}

export function spellOutcomes(data) {
  return data.targets.map(
    ({ tokenId, check, srCheck, immune, damageSegments, appliedDamage, appliedHealing, appliedStatuses }) => ({
      tokenId,
      check,
      srCheck,
      immune,
      damageSegments,
      appliedDamage,
      appliedHealing,
      appliedStatuses,
    })
  );
}

export const reviewTool = {
  name: 'review_actor_edit',
  description:
    '按角色或棋子列出待审批改卡，get 查看具体申请。GM 通过 requestId 和 expectedRevision 批准或驳回，不能替换原申请。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['action'],
    properties: {
      action: { type: 'string', enum: ['list', 'get', 'approve', 'reject'] },
      actorId: { type: 'string' },
      tokenId: { type: 'string' },
      requestId: { type: 'string' },
      sceneId: { type: 'string' },
      expectedRevision: { type: 'integer', minimum: 0 },
      note: { type: 'string', maxLength: 300 },
    },
  },
};

export function reviewRequest(snapshot, args) {
  const { action, actorId, tokenId, sceneId, requestId, expectedRevision, note } = args;
  if (!['list', 'get', 'approve', 'reject'].includes(action)) reject('未知审批动作');
  const requests = (snapshot.state.preferences.chatSystem?.messages || [])
    .map((m) => m.data)
    .filter(
      (d) =>
        d?.kind === 'actor-edit-request' &&
        (!actorId || d.actorId === actorId) &&
        (!tokenId || d.tokenId === tokenId) &&
        (!sceneId || d.sceneId === sceneId)
    );
  const revision = snapshot.revision;
  if (action === 'list')
    return {
      summary: {
        revision,
        requests: requests
          .filter((r) => r.status === 'pending')
          .map((r) => ({
            requestId: r.requestId,
            actorId: r.actorId,
            tokenId: r.tokenId,
            sceneId: r.sceneId,
            actorName: r.actorName,
            requester: r.requester?.name,
            createdAt: r.createdAt,
            diffLines: r.diffLines,
          })),
      },
    };
  const request = requestId && requests.find((r) => r.requestId === requestId);
  if (!request) reject('找不到匹配角色和棋子的申请', 'edit_request_not_found');
  if (action === 'get') return { summary: { revision, request } };
  if (request.status !== 'pending') reject('该申请已经处理', 'edit_request_already_finalized');
  if (note != null && (typeof note !== 'string' || note.length > 300)) reject('审批意见限 300 字');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== revision)
    reject('世界已更新，请重新查看申请', 'stale_preview');
  return {
    operation: { type: 'actor.edit.review', payload: { requestId, decision: action, note: note?.trim() || '' } },
  };
}
