import { performActorOperation } from './model.js';
import { bindWorldRules } from '../ruleset/context.js';
import { createActorDelta, resolveTokenActorDocuments } from '../token/actor.js';
import { resolveStatuses } from '../status/model.js';
import { allowsLinkedEdit } from '../rule-cards/links.js';

const clone = structuredClone;

function plainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function fail(message, code = 'invalid_actor_edit') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function sanitizeSummaryLines(summaryLines) {
  if (!Array.isArray(summaryLines)) return [];
  return summaryLines
    .map(item => String(item ?? '').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 40);
}

const cardChanges = { enable: '启用', disable: '停用', remove: '移除', customize: '修改个人设置' };

export function summarizeActorEditPatch(patch, summaryLines = [], ruleset = null) {
  const explicit = sanitizeSummaryLines(summaryLines);
  const cards = ruleset?.actor?.ruleCards;
  const hasCard = patch?.operations?.some?.(op => String(op?.type).startsWith('ruleCard.') || op?.feature?.ruleCard);
  if (explicit.length && !hasCard) return explicit;
  if (!plainObject(patch)) return ['角色卡修改'];
  const lines = [];
  if (typeof patch.name === 'string' && patch.name.trim()) {
    lines.push(`角色名 → ${patch.name.trim()}`);
  }
  if (plainObject(patch.identity)) {
    for (const [key, value] of Object.entries(patch.identity)) {
      lines.push(`资料.${key} → ${String(value ?? '')}`);
    }
  }
  if (plainObject(patch.attributes)) {
    for (const [key, value] of Object.entries(patch.attributes)) {
      lines.push(`属性.${key} → ${value}`);
    }
  }
  if (plainObject(patch.health) && Object.hasOwn(patch.health, 'max')) {
    lines.push(`生命上限 → ${patch.health.max}`);
  }
  if (plainObject(patch.defense)) {
    for (const [key, value] of Object.entries(patch.defense)) {
      if (typeof value === 'object' && value !== null) lines.push(`防御.${key} 已更新`);
      else lines.push(`防御.${key} → ${value}`);
    }
  }
  if (plainObject(patch.combat)) {
    for (const [key, value] of Object.entries(patch.combat)) {
      if (typeof value === 'object' && value !== null) lines.push(`战斗.${key} 已更新`);
      else lines.push(`战斗.${key} → ${value}`);
    }
  }
  if (plainObject(patch.saves)) {
    for (const [key, value] of Object.entries(patch.saves)) {
      lines.push(`豁免.${key} → ${value}`);
    }
  }
  if (plainObject(patch.currency)) {
    const parts = Object.entries(patch.currency).map(([k, v]) => `${k.toUpperCase()} ${v}`);
    if (parts.length) lines.push(`货币 → ${parts.join(' / ')}`);
  }
  if (Array.isArray(patch.operations)) {
    for (const op of patch.operations) {
      if (!plainObject(op)) continue;
      const t = String(op.type || '');
      if (ruleset?.actor?.cardLibrary?.handles(op)) {
        lines.push(t === 'ruleCard.update' ? '更新通用规则卡 · ' + op.pack.packId + ' · ' + op.expected.revision + ' → ' + op.pack.revision :
          t === 'ruleCard.import' ? '导入通用规则卡 · ' + op.pack.cards.length + ' 张' :
          '通用规则卡 · ' + cardChanges[op.action]);
        continue;
      }
      if (cards?.pack && t === 'ruleCard.import') {
        lines.push((op.remove ? '移除主动卡' : op.expected ? '编辑主动卡' : '导入规则卡包') + ' · ' + op.pack.cards.length + ' 张');
        continue;
      }
      if (cards && t === 'ruleCard.delete') {
        lines.push(`删除规则卡「${op.expectedCard.name}」 · ${cards.describe(op.expectedCard)}`);
        continue;
      }
      if (cards && (t === 'ruleCard.upsert' || op.feature?.ruleCard)) {
        const card = op.card || cards.export(op.feature);
        lines.push(`规则卡「${card.name}」 · ${cards.describe(card)}`);
        continue;
      }
      const label = op.item?.name || op.feature?.name || op.classEntry?.name || op.skill?.name || op.name || op.itemId || op.featureId || op.classId || op.skillId || '';
      lines.push(label ? `${t}：${label}` : t);
    }
  }
  return lines.length ? lines.slice(0, 40) : ['角色卡数据变更'];
}

function applyPatchToActorObject(actor, patch, ruleset, { token, world, cardLines }) {
  if (!plainObject(patch)) fail('patch must be an object', 'invalid_patch');
  const actorApi = ruleset?.actor || ruleset?.actors;
  const scope = world.ruleset && bindWorldRules(world, ruleset);
  if (typeof actorApi?.applyRuntimeOperation !== 'function') {
    fail('Ruleset does not support actor operations', 'ruleset_unsupported');
  }

  let appliedAny = false;
  const runOp = (op) => {
    const cards = actorApi.ruleCards;
    // A player edit may be approved much later. Require the exact previous
    // card for updates and removals, including legacy feature operations.
    if (cards && ['feature.upsert', 'feature.delete'].includes(op.type)) {
      const id = op.type === 'feature.delete' ? op.featureId ?? op.id : (op.feature ?? op.item ?? op).id;
      if (actor.system.features.some(f => f.ruleCard && f.id === String(id || '').trim())) {
        fail('请通过规则卡编辑或删除，并重新核对原卡', 'document_field_conflict');
      }
    }
    const library = actorApi.cardLibrary;
    if (library?.handles(op) && op.type === 'ruleCard.change') {
      const result = library.previewOperation(actor, op);
      cardLines.push(['通用规则卡', cardChanges[op.action], result.name, ...result.details].join(' · '));
    } else if ((op.type === 'ruleCard.import' || op.type === 'ruleCard.update') && (cards?.pack || library?.handles(op))) {
      const result = library?.handles(op) ? library.previewOperation(actor, op) : cards.pack.preview(actor, op.pack, op);
      const changed = result.rows.filter(r => r.disposition !== 'skip');
      if (changed.length > 38) cardLines.push('共 ' + changed.length + ' 张变更，下方仅列前 38 张，请核对完整申请内容');
      for (const row of changed.slice(0, 38)) {
        const kind = row.mode === 'passive' ? '被动' : row.mode === 'active' ? '主动' : '通用规则卡';
        cardLines.push([kind, row.name, row.detail, ...row.notes].join(' · '));
      }
    }
    if (cards && ['ruleCard.upsert', 'ruleCard.delete'].includes(op.type)) {
      const remove = op.type === 'ruleCard.delete';
      if ((remove || op.cardId && !op.create) && !op.expectedCard) fail('请重新核对原卡', 'document_field_conflict');
      const { statuses: effects } = resolveStatuses({
        schemaVersion: 4, actors: [actor], tokens: token ? [token] : [], statusDefinitions: world.statusDefinitions || [],
      }, { actor, token, ruleset });
      const card = cards.parse(remove ? op.expectedCard : op.card, actor);
      const trial = cards.preview(actor, card, { effects, remove, cardId: op.create ? undefined : op.cardId,
        attackType: card.when === 'pointBlank' ? 'ranged' : card.when, meters: 9, fear: card.when === 'fear' });
      const delta = trial.changes.map(row => `${row.label} ${row.before} → ${row.after}`);
      if (delta.length) cardLines.push(`${card.name} · ${cards.conditions[card.when]} · ${delta.join('，')}`);
      for (const row of trial.coverage) cardLines.push(`${row.label} · ${row.winner} 覆盖 ${row.ignored}`);
      if (trial.equipment) cardLines.push(`绑定装备 · ${trial.equipment.label} · ${trial.equipment.reason || '已穿戴'}`);
      if (trial.missing.length) cardLines.push('尚缺技能 · ' + trial.missing.join('、'));
    }
    const res = performActorOperation(actor, op, { ruleset, scope, token });
    if (res && res.blocked && !res.changed) {
      fail(res.message || `Actor operation ${op.type} blocked: ${res.blocked}`, res.blocked);
    }
    if (res?.changed) appliedAny = true;
  };

  // 1. Declarative fields (profile / stats / collections)
  const hasStatsOrProfileFields = [
    'name', 'identity', 'notes', 'description', 'attributes', 'health', 'healthBase',
    'defense', 'combat', 'saves', 'spellcasting', 'currency', 'resources',
  ].some(key => Object.hasOwn(patch, key));

  if (hasStatsOrProfileFields) {
    runOp({ type: 'stats.patch', patch });
  }

  if (actorApi.cardLibrary && actor.system.cardLibrary?.length) {
    for (const key of ['skills','features']) {
      if (!Array.isArray(patch[key])) continue;
      const byId = new Map(patch[key].map(row => [row?.id,row]));
      if (byId.size !== patch[key].length ||
        (actor.system[key] || []).some(row => !allowsLinkedEdit(actor.system,key,row,byId.get(row.id)))) {
        fail('请先停用或移除关联的规则卡，再调整此条目', 'card_edit_required');
      }
    }
  }
  if (Array.isArray(patch.skills)) {
    actor.system.skills = clone(patch.skills);
    appliedAny = true;
  }
  if (Array.isArray(patch.classes)) {
    actor.system.classes = clone(patch.classes);
    appliedAny = true;
  }
  if (Array.isArray(patch.features)) {
    if (actorApi.ruleCards && (patch.features.some(f => f?.ruleCard) || actor.system.features?.some(f => f.ruleCard))) {
      const cards = rows => rows.filter(f => f?.ruleCard);
      if (JSON.stringify(cards(patch.features)) !== JSON.stringify(cards(actor.system.features || []))) {
        fail('请逐张提交规则卡变更', 'invalid_rule_card');
      }
    }
    actor.system.features = clone(patch.features);
    appliedAny = true;
  }
  if (Array.isArray(patch.inventory)) {
    actor.system.inventory = clone(patch.inventory);
    appliedAny = true;
  }

  // 2. Explicit operations list
  if (Array.isArray(patch.operations)) {
    if (patch.operations.length > 64) fail('Too many operations in actor edit patch', 'patch_limit');
    for (const op of patch.operations) {
      if (!plainObject(op) || !op.type) fail('Each patch operation must have a type', 'invalid_patch');
      runOp(op);
    }
  }

  if (typeof actorApi?.normalizeSystem === 'function') {
    actor.system = actorApi.normalizeSystem(actor.system);
  }
  return appliedAny;
}

export function applyActorEditPatchToState(state, { sceneId = null, actorId = null, tokenId = null, patch } = {}, { ruleset } = {}) {
  const nextState = clone(state);
  const world = nextState?.preferences?.worldV2;
  if (!plainObject(world)) fail('World V2 is not initialized', 'world_v2_required');
  const actors = Array.isArray(world.actors) ? world.actors : [];
  const scenes = Array.isArray(world.scenes) ? world.scenes : [];

  let targetToken = null;
  let targetScene = null;
  if (tokenId) {
    for (const scene of scenes) {
      if (sceneId && scene.id !== sceneId) continue;
      const found = (scene?.tokens || []).find(item => String(item?.id) === String(tokenId));
      if (found) {
        targetToken = found;
        targetScene = scene;
        break;
      }
    }
    if (!targetToken) fail(`Token not found: ${tokenId}`, 'token_not_found');
    if (actorId && targetToken.actorId !== actorId) fail('棋子对应的角色已变化', 'actor_token_mismatch');
  }

  const resolvedActorId = String(actorId || targetToken?.actorId || '').trim();
  if (!resolvedActorId) fail('actorId is required', 'actor_not_found');
  const actorIndex = actors.findIndex(item => String(item?.id) === resolvedActorId);
  if (actorIndex < 0) fail(`Actor not found: ${resolvedActorId}`, 'actor_not_found');
  const baseActor = actors[actorIndex];

  const cardLines = [];
  const details = { token: targetToken, world, cardLines };
  if (targetToken && targetToken.actorLink === false) {
    const resolved = resolveTokenActorDocuments(baseActor, targetToken, { ruleset }).actor;
    applyPatchToActorObject(resolved, patch, ruleset, details);
    targetToken.actorDelta = createActorDelta(baseActor, resolved, { ruleset, currentDelta: targetToken.actorDelta });
    if (typeof patch?.name === 'string' && patch.name.trim()) {
      targetToken.name = patch.name.trim().slice(0, 120);
    }
    return {
      state: nextState,
      actorId: resolvedActorId,
      tokenId: String(targetToken.id),
      sceneId: targetScene ? String(targetScene.id) : null,
      actorName: String(targetToken.name || baseActor.name || '未命名角色'),
      targetKind: 'unlinked-token', cardLines,
    };
  }

  const nextActor = clone(baseActor);
  applyPatchToActorObject(nextActor, patch, ruleset, details);
  actors[actorIndex] = nextActor;
  if (targetToken && typeof patch?.name === 'string' && patch.name.trim()) {
    targetToken.name = nextActor.name;
  }

  return {
    state: nextState,
    actorId: resolvedActorId,
    tokenId: targetToken ? String(targetToken.id) : null,
    sceneId: targetScene ? String(targetScene.id) : null,
    actorName: String(nextActor.name || '未命名角色'),
    targetKind: 'linked-actor', cardLines,
  };
}
