import { splitCardPack } from '../../src/actions/rule-card-pack.js';
import { isLibraryPack } from '../../src/rule-cards/format.js';
import { holdings } from '../../src/rule-cards/links.js';
import { describeCard } from '../../src/rule-cards/presentation.js';
import { actorUsesIndependentInstances } from '../../src/actor/classification.js';
import { previewAbilityCast, previewSpellCast } from '../../src/actions/spell-cast.js';
import { previewWeaponAttack } from '../../src/actions/weapon-attack.js';
import { previewSceneManeuver } from '../../src/actions/combat-maneuver.js';
import { previewKey, requirePreview, spellOutcomes } from './rules-tools.mjs';

function requireArg(value, message, code = 'mcp_invalid_params') {
  if (!value) throw Object.assign(new Error(message), { code });
}

function requireKeys(args, options) {
  for (const key of Object.keys(args))
    requireArg(
      ['action', 'actorId', 'tokenId', 'sceneId', 'previewId', ...options].includes(key),
      '该操作不接受参数 ' + key
    );
}

function catalogForActor(pack, actor, args) {
  requireKeys(args, ['kind', 'query', 'ref', 'offset', 'limit', 'preset']);
  const { kind, ref, offset = 0, limit = 20 } = args;
  const types = ['spell', 'weapon', 'maneuver'];
  requireArg(
    args.preset === undefined || (kind === 'spell' && ['effect', 'helper', 'record'].includes(args.preset)),
    'preset 仅限法术，可选 effect、helper 或 record'
  );
  requireArg(
    kind === undefined || [...types, 'feat', 'trait', 'classFeature'].includes(kind),
    '请选择有效的资源类型'
  );
  requireArg(
    Number.isSafeInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= 50,
    '分页参数无效'
  );
  requireArg(ref === undefined || (typeof ref === 'string' && ref.length > 0 && ref.length <= 180), '卡片引用无效');
  requireArg(
    args.query === undefined || (typeof args.query === 'string' && args.query.length <= 100),
    '检索文本过长'
  );
  const key = (args.query || '').trim().toLowerCase();
  const match = (id, name) => !key || (id + ' ' + name).toLowerCase().includes(key);
  const page = (rows) => ({
    total: rows.length,
    offset,
    ...(rows.length > offset + limit && { nextOffset: offset + limit }),
    rows: rows.slice(offset, offset + limit),
  });
  const rows = [
    ...pack.builtIn.catalog({ includeClasses: true }).filter((r) => !kind || r.category === kind),
    ...types
      .filter((t) => !kind || kind === t)
      .flatMap((t) => pack.active.catalog(t).map((r) => ({ ...r, category: t }))),
  ].filter((row) => !args.preset || row.preset === args.preset);
  const present = new Set([
    ...(actor.system.actions || []).map((a) => a.id),
    ...(actor.system.features || []).map((f) => f.ruleId || f.id),
  ]);
  const describe = ({ ref, category, name, automation, hint, enabled, preset }) => ({
    ref,
    kind: category,
    name,
    automation,
    ...(preset && { preset }),
    hint,
    learned: present.has(ref),
    ...(category === 'classFeature'
      ? { via: '随职业等级取得，不能独立授予' }
      : {
          card: types.includes(category)
            ? { mode: 'active', type: category, ref }
            : { mode: 'passive', ref, enabled },
        }),
  });
  if (!ref) {
    const result = page(rows.filter((row) => match(row.ref, row.name)));
    result.rows = result.rows.map(describe);
    return result;
  }
  const row = rows.find((r) => r.ref === ref);
  requireArg(row, '当前合集没有此规则卡', 'rule_card_not_found');
  const spell = row.category === 'spell';
  const choices = spell
    ? {
        key: 'castingSourceId',
        label: '施法职业',
        options: pack.active.spellSources(actor, ref).map((s) => [s.id, s.name]),
      }
    : pack.builtIn.choice(actor, ref);
  return {
    ...describe(row),
    ...(choices && {
      choice: {
        key: choices.key,
        label: choices.label,
        ...page(choices.options.filter(([id, name]) => match(id, name)).map(([value, name]) => ({ value, name }))),
      },
    }),
  };
}

export function packPlan({ args, applying, snapshot, service, library, target, actor, token, effects }) {
  const pack = service?.pack;
  requireArg(pack, '该规则集尚未启用规则卡包', 'rule_cards_unavailable');
  requireArg(token || !actorUsesIndependentInstances(actor), '独立实例须指定 tokenId', 'instance_target_required');
  const identity = {
    ...target,
    revision: snapshot.revision,
    scope: token?.actorLink === false ? 'syntheticActor' : 'actor',
  };
  if (args.action === 'catalog') {
    requireArg(!applying && args.previewId === undefined, '目录仅使用 preview_rule_card');
    return { summary: { ...identity, ...catalogForActor(pack, actor, args) } };
  }
  if (args.action === 'held') {
    requireArg(library && !applying && args.previewId === undefined,'持有目录仅使用 preview_rule_card');
    if (args.instanceId !== undefined) {
      requireKeys(args,['instanceId']);
      const entry = library.get(actor,args.instanceId);
      return {summary:{...identity,...entry,detail:describeCard(library,{actor,instanceId:args.instanceId})}};
    }
    requireKeys(args,['offset','limit']);
    const {offset=0,limit=20} = args;
    requireArg(Number.isInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit > 0 && limit <= 60,'分页范围无效');
    const list = [...holdings(actor.system)];
    return {summary:{...identity,total:list.length,offset,items:list.slice(offset,offset+limit).map(({instance})=>{
      const {packId,revision,card,template} = library.get(actor,instance.id);
      return {instanceId:instance.id,cardId:card.id,name:card.name,packId,revision,enabled:instance.enabled,
        modules:template.modules,actionId:instance.links.find(l=>l.collection==='actions')?.id};
    })}};
  }
  if (args.action === 'export') {
    requireKeys(args, ['part']);
    requireArg(!applying, '导出仅使用 preview_rule_card');
    const exported = library?.exportActor(actor);
    const { pack: file, unsupported } = exported || pack.exportActor(actor);
    const parts = exported ? (exported.packs.length ? exported.packs : [pack.wrap([])]) : splitCardPack(file);
    const part = args.part ?? 1;
    requireArg(Number.isInteger(part) && part >= 1 && part <= parts.length, '分包编号超出范围');
    return {
      summary: {
        ...identity,
        pack: parts[part - 1],
        unsupported,
        ...(parts.length > 1 && { part, partCount: parts.length, totalCards: parts.reduce((n,p)=>n+p.cards.length,0) }),
      },
    };
  }
  const manage = args.action === 'manage';
  if (manage || args.action === 'update' || args.action === 'import' && isLibraryPack(args.pack)) {
    requireArg(library,'该规则集尚未启用通用规则卡','rule_cards_unavailable');
    requireKeys(args, manage ? ['instanceId','change','overrides'] : args.action === 'import' ? ['pack','selections'] : ['pack']);
    const trial = manage ? library.change(actor,args.instanceId,args.change,args.overrides) :
      args.action === 'update' ? library.update(actor,args.pack) :
      library.preview(actor,args.pack,args.selections === undefined ? {} : {selections:args.selections});
    const previewId = previewKey(snapshot,['library',target,args.action,manage ? trial.operation : trial.pack,args.selections]);
    if (applying) {
      requirePreview(args,previewId);
      requireArg(trial.changed,'角色已持有相同规则卡','duplicate_rule_card');
    }
    const {rows=[],changed,skipped=0} = trial;
    return {summary:{...identity,status:'preview',action:args.action,previewId,changed,skipped,
      ...(manage ? {name:trial.name,details:trial.details} : {packId:trial.pack.packId,version:trial.pack.revision,
        rows:rows.slice(0,60).map(({id,...row})=>row),omitted:Math.max(0,rows.length-60)})},
      ...(applying && {operation:{type:'actor.runtime.perform',payload:{...target,operation:trial.operation}}})};
  }
  const editing = ['replace', 'remove'].includes(args.action);
  const remove = args.action === 'remove';
  requireKeys(args, [...(editing ? ['actionId'] : []), ...(remove ? [] : ['pack'])]);
  const old = editing && actor.system.actions?.find((a) => a.id === args.actionId);
  const expected = old ? pack.active.fromAction(old) : undefined;
  if (editing)
    requireArg(expected?.type === 'ability' && !expected.grantedBy, '只能修改自定义主动卡', 'rule_card_not_found');
  const trial = pack.preview(actor, remove ? pack.wrap([expected]) : args.pack, { expected, remove, effects });
  const previewId = previewKey(snapshot, ['pack', target, args.action, expected, trial.pack]);
  if (applying) {
    requirePreview(args, previewId);
    requireArg(trial.changed, '这些卡片已存在，没有重复添加', 'duplicate_rule_card');
  }
  const { rows, changed, skipped } = trial;
  const summary = {
    ...identity,
    status: 'preview',
    action: args.action,
    changed,
    skipped,
    previewId,
    rows: rows.slice(0, 60),
    ...(rows.length > 60 && { omitted: rows.length - 60 }),
    ...(expected && { previous: expected }),
  };
  return {
    summary,
    ...(applying && {
      operation: {
        type: 'actor.runtime.perform',
        payload: {
          ...target,
          operation: pack.operation(trial.pack, { expected, remove }),
        },
      },
    }),
  };
}

const findRecord = (snapshot, id) =>
  snapshot.state.preferences.chatSystem?.messages?.find((m) => m.data?.resolutionId === id)?.data;
const reportType = (data) =>
  data?.quickSpell
    ? 'scene.spell.undo'
    : data?.activeCard
      ? 'scene.ability'
      : data?.directWeapon
        ? 'scene.weapon'
        : data?.directManeuver
          ? 'scene.maneuver'
          : null;
export function cardReceipt(snapshot, id) {
  const data = findRecord(snapshot, id);
  if (!data) return {};
  return {
    resolutionId: id,
    status: data.status,
    revision: snapshot.revision,
    actionId: data.action.id,
    targetIds: data.targets.map((t) => t.tokenId),
    results: spellOutcomes(data),
    resourceConsumed: data.resourceConsumed,
    resourcesRefunded: data.resourcesRefunded,
    ...(data.gmNotes && { gmNotes: data.gmNotes }),
    ...(data.targets[0]?.maneuver && { outcome: data.targets[0].maneuver }),
  };
}

// A single pair of tools routes learned cards back to their existing world
// operations. No client-supplied action definition, DC, damage or cost is used.
export function useCardPlan({ args, applying, actor, token, snapshot, target, context }) {
  const active = context.ruleset?.actor?.ruleCards?.pack?.active;
  requireArg(active, '当前规则不支持主动卡', 'rule_cards_unavailable');
  requireArg(
    token && target.sceneId === snapshot.state.preferences.worldV2.activeSceneId,
    '请从当前场景指定 tokenId'
  );
  const { sceneId, tokenId: casterTokenId } = target;
  if (args.action === 'undo') {
    requireKeys(args, ['resolutionId']);
    const resolutionId = args.resolutionId;
    const data = findRecord(snapshot, resolutionId);
    const type = reportType(data);
    requireArg(
      type && data.caster?.tokenId === casterTokenId && data.sceneId === sceneId,
      '找不到该棋子的结算记录',
      'resolution_not_found'
    );
    requireArg(data.status === 'applied', '只可撤销已结算的战报', 'resolution_not_applied');
    const previewId = previewKey(snapshot, ['undo-card', target, resolutionId]);
    if (applying) requirePreview(args, previewId);
    return {
      summary: { ...cardReceipt(snapshot, resolutionId), status: 'preview', previewId, sceneId, casterTokenId },
      operation: { type, payload: { sceneId, action: 'undo', resolutionId } },
    };
  }

  const { actionId, targetIds = [], headingDeg, castingSourceId, preparedSlotId, energyType, effectChoice } = args;
  requireArg(typeof actionId === 'string' && !!actionId, '请指定已学主动卡的 actionId');
  const item = actor.system.actions?.find((a) => a.id === actionId);
  if (!item) {
    const held = [...holdings(actor.system)].find(({instance})=>instance.id===actionId);
    if (held) requireArg(false, !held.instance.enabled ? '此卡已停用' :
      held.instance.links.some(l=>l.collection==='actions') ? '请使用 held 返回的 actionId' : '此卡没有可施放的动作','card_not_ready');
  }
  const card = item && active.fromAction(item);
  requireArg(card, '角色未学习该主动卡，或为旧自定义动作', 'rule_card_not_found');
  const kind = card.type;
  const single = ['weapon', 'maneuver'].includes(kind);
  requireKeys(args, [
    'actionId',
    'targetIds',
    ...(kind === 'ability' ? ['powerValues'] : []),
    ...(!single ? ['targetPoint', 'headingDeg', 'effectChoice'] : []),
    ...(kind === 'spell'
      ? [
          'castingSourceId',
          'preparedSlotId',
          'energyType',
          'projectiles',
          'meteors',
          'sharpDiscs',
          'focusedTargetId',
          'excludedTargetIds',
          'repeatOf',
          'slotLevel',
          'heighten',
          'prepareOnCast',
          'metamagic',
        ]
      : []),
  ]);
  requireArg(
    Array.isArray(targetIds) &&
      targetIds.length <= 64 &&
      targetIds.every((id) => typeof id === 'string' && !!id) &&
      targetIds.length === new Set(targetIds).size &&
      (!single || targetIds.length === 1),
    '请核对目标棋子列表，武器与战技各需一个目标'
  );
  const point = args.targetPoint;
  if (point !== undefined)
    requireArg(point && Number.isFinite(point.x) && Number.isFinite(point.y), '请指定有效落点');
  if (headingDeg !== undefined) requireArg(Number.isFinite(headingDeg), '请指定有效方向');
  for (const value of [castingSourceId, preparedSlotId, energyType, effectChoice]) {
    if (value !== undefined) requireArg(typeof value === 'string' && value.trim(), '请核对施法来源或准备位');
  }
  const request = {
    sceneId,
    casterTokenId,
    actionId,
    targetIds,
    targetPoint: point && { x: point.x, y: point.y },
    headingDeg,
    castingSourceId,
    preparedSlotId,
    energyType,
    effectChoice,
    ...(args.powerValues !== undefined && { powerValues: args.powerValues }),
    repeatOf: args.repeatOf,
    projectiles: args.projectiles,
    meteors: args.meteors,
    sharpDiscs: args.sharpDiscs,
    focusedTargetId: args.focusedTargetId,
    excludedTargetIds: args.excludedTargetIds,
    metamagic: args.metamagic,
    slotLevel: args.slotLevel,
    heighten: args.heighten,
    prepareOnCast: args.prepareOnCast,
  };
  const key = (revision) => revision + '.' + previewKey({ ...snapshot, revision }, ['use-card', target, request]);
  const previewId = key(snapshot.revision);
  if (applying) {
    const revision = Number(String(args.previewId).split('.')[0]);
    if (Number.isSafeInteger(revision) && key(revision) === args.previewId) {
      const id = 'card-' + args.previewId;
      const data = findRecord(snapshot, id);
      if (data?.sceneId === sceneId && data.caster?.tokenId === casterTokenId)
        return {
          summary: { ...cardReceipt(snapshot, id), repeated: true },
          replay: true,
        };
    }
    requirePreview(args, previewId);
  }
  const resolutionId = 'card-' + previewId;
  let preview, operation;
  if (single) {
    const weapon = kind === 'weapon';
    const payload = {
      sceneId,
      casterTokenId,
      targetTokenId: targetIds[0],
      action: 'resolve',
      resolutionId,
      ...(weapon ? { actionId } : { maneuver: active.maneuverKey(actionId) }),
    };
    preview = (weapon ? previewWeaponAttack : previewSceneManeuver)(snapshot.state, payload, context);
    operation = { type: weapon ? 'scene.weapon' : 'scene.maneuver', payload };
  } else {
    const spell = kind === 'spell';
    const payload = { ...request, resolutionId, action: 'resolve' };
    if (spell) {
      delete payload.actionId;
      payload.spellId = actionId;
    }
    const { action, ...info } = (spell ? previewSpellCast : previewAbilityCast)(snapshot.state, payload, context);
    preview = { ...info, effects: action.effects, check: action.check };
    operation = { type: spell ? 'scene.spell.cast' : 'scene.ability', payload };
  }
  if (applying) requireArg(!preview.errors?.length, preview.errors?.[0], 'card_not_ready');
  return {
    summary: {
      ...preview,
      sceneId,
      casterTokenId,
      actionId,
      kind,
      name: item.name,
      previewId,
      status: 'preview',
      revision: snapshot.revision,
    },
    operation,
  };
}
