import { bindMovementId, movementKind } from '../../src/movement/operation-id.js';
import { MAX_STATUS_DURATION } from '../../src/status/limits.js';
import { packPlan, useCardPlan, cardReceipt } from './card-operations.mjs';
import { affiliationTool, affiliationPlan } from './affiliation.mjs';
import { listProfile, profileInstructions } from './tool-profiles.mjs';
import { listSceneDoors, interactionsForToken, audienceSummary, doorFeatures, playerInteractions } from './map-inspection.mjs';
import { READ_QUERIES, validQuery, readOnlyTool } from './read-only.mjs';
import { resolvePrimaryWeaponAction } from '../../src/actions/primary-weapon.js';
import { inspectActionResourceCost } from '../../src/actions/resolution.js';
import { isWeaponAction, previewWeaponAttack } from '../../src/actions/weapon-attack.js';
import { rulesetRegistry } from '../../src/ruleset/index.js';
import { spellTargetFields, castingOptions, castingFields, ruleCardTools, planCard, previewKey, requirePreview, weaponRequest, weaponReplay, weaponTool, spellPlan, spellOutcomes, reviewTool, reviewRequest } from './rules-tools.mjs';
import { normalizeBonusType, STATUS_BONUS_TYPES, STATUS_CHANGE_MODES } from '../../src/status/bonus-stacking.js';
import { MAX_STATUS_CHANGES } from '../../src/status/model.js';
import { validateStatusDefinitionForActors } from '../../src/status/target-validation.js';
import { activeEffects, actorNumbers } from './actor-rules.mjs';
import { describeLearnedSpell, isSupportedSpell, previewSpellCast } from '../../src/actions/spell-cast.js';
import { careerContext, loadCareerCatalog } from '../../src/progression/career-catalog.js';
import { buildProperties, buildNewPlayer } from './character-builder.mjs';
import { previewActorOperation } from '../../src/actor/model.js';
import { bindWorldRules } from '../../src/ruleset/context.js';
import { planEncounter, MAX_ENCOUNTER_SIZE } from '../../src/encounters/placement.js';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DICE_MODES, formatRollSummary, rollDice, rollWithRules } from '../../src/dice/index.js';
import { CompendiumStore, COMPENDIUM_SUMMARY_MAX_LENGTH } from '../../deployment/local-server/compendium-store.mjs';
import {
  ACTOR_DISPOSITIONS,
  defaultDispositionForActorType,
  parseExplicitDisposition,
  resolveActorDisposition,
} from '../../src/actor/classification.js';
import {
  buildWeaponSummary,
  findPrimaryWeaponItem,
  isInfiniteAmmoEnabled,
} from '../../src/actor/weapon-ammo.js';
import { isAlly } from '../../src/actions/targeting.js';
import { resolveSceneContext } from '../../src/world/scene-context.js';
import { mergeActorDelta } from '../../src/token/actor.js';
import { attackAreaToPolygon, pointInPolygon } from '../../src/engine/geometry.js';
import { calibratedGrid } from '../../src/engine/tactical-grid.js';
import { tokenDiameterMeters } from '../../src/elevation/model.js';
import { previewSceneArea } from '../../src/scene/area-resolution.js';
import { environmentRequest, environmentSchema } from './environment.mjs';
import { allocateSpawnSlots } from '../../src/spatial/kernel.js';
import { collectTokenAuras } from '../../src/aura/engine.js';
import {
  awardActorXp,
  getActorProgressionSummary,
  previewActorLevelUp,
  applyActorLevelUp,
} from '../../src/progression/level-up-engine.js';
import {
  normalizeZRange,
  primaryFloorId,
  resolveTokenFloorId,
} from '../../src/engine/floors.js';
import {
  buildLazyTemplateInstanceScene,
  findExistingTemplateInstance,
  findScenePortal,
  isLazyTemplatePortal,
  isTemplateInstanceScene,
  listScenePortals,
  followsPortalParty,
  planFloorPortalTransfer,
  planTemplateInstanceExit,
  resolvePortalTargetScene,
  resolveRegionBundleTemplateScene,
  validatePortalUse,
} from '../../src/engine/portals.js';
import {
  DEFAULT_LIGHT_COLOR,
  inferLightPreset,
  normalizeLightColor,
  normalizeLightPreset,
  LIGHT_CELL_METERS,
  resolveLightRadiiMeters,
  resolveLightRadiusMeters,
  resolveSceneAmbientMode,
  resolveSceneDefaultMaxVisionMeters,
  resolveEffectiveSceneLights,
} from '../../src/vision/lighting-model.js';
import { listSceneWindows, resolveWindowTraversal } from '../../src/interaction/window-authority.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-03-26', '2024-11-05']);

const AREA_COLORS = ['#d63d32', '#e48a28', '#7652a8', '#258a83', '#3f70c5'];
const STATUS_CATEGORIES = ['buff', 'debuff', 'neutral', 'trait', 'status'];
const STATUS_ICONS = [
  'activity', 'anchor', 'ban', 'bomb', 'building', 'building-2', 'circle-alert',
  'circle-dot', 'circle-slash', 'door-closed', 'droplet', 'eye', 'eye-off',
  'flame', 'footprints', 'ghost', 'heart-pulse', 'lock', 'lock-keyhole', 'moon',
  'shield', 'shield-alert', 'skull', 'snowflake', 'sparkles', 'swords',
  'star', 'triangle-alert', 'unlock', 'unlock-keyhole', 'waves',
];
const MOVE_MODES = ['walk', 'jump', 'fly', 'teleport', 'forced'];
const DESTRUCTION_TARGETS = ['building', 'wall', 'vegetation', 'bridge', 'terrain'];
const ACTOR_TYPES = ['pc', 'npc', 'monster', 'summon', 'other'];
const MARKER_KINDS = ['note', 'trap', 'target', 'area'];
const TOKEN_VISIBILITY_MODES = ['public', 'gm', 'party'];
export const READONLY_TOOLS = Object.freeze([
  'get_map_state',
  'get_actor_sheet',
  'preview_rule_card',
  ...Object.keys(READ_QUERIES),
  'query_area_targets',
  'preview_move_path',
  'roll_dice',
  'search_compendium',
  'get_compendium_item',
  'preview_level_up',
  'list_audio_playlists',
  'list_scene_portals',
]);
const READONLY_TOOL_SET = new Set(READONLY_TOOLS);
// Only tools compiled into World operations can participate in an atomic batch.
const WRITE_TOOLS = [
  'combat_maneuver',
  'manage_party',
  'cast_spell',
  'manage_trigger',
  'set_party_movement_locked',
  'undo_move',
  'group_check',
  'move_token',
  'cast_area_attack',
  'clear_area_attacks',
  'add_buff',
  'update_buff',
  'remove_buff',
  'apply_hp_change',
  'start_combat',
  'next_turn',
  'end_combat',
  'spawn_token',
  'remove_token',
  'use_door',
  'switch_scene',
  'post_narration',
  'spend_resource',
  'rest_actor',
  'set_token_visibility',
  'add_marker',
  'remove_marker',
  'set_actor_disposition',
  'transition_scene_tokens',
  'use_portal',
  'manage_lights',
  'traverse_window',
  'set_window_shutter',
];

function fail(message, code = 'mcp_invalid_params') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function asObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw fail(`${label} 必须是对象`);
  }
  return value;
}

function asString(value, label, { required = true, maxLength = 4000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw fail(`${label} 不能为空`);
    return '';
  }
  if (typeof value !== 'string') throw fail(`${label} 必须是字符串`);
  const trimmed = value.trim();
  if (required && !trimmed) throw fail(`${label} 不能为空`);
  if (trimmed.length > maxLength) throw fail(`${label} 长度超出限制`);
  return trimmed;
}

function asFiniteNumber(value, label, { min = -Infinity, max = Infinity } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw fail(`${label} 必须是有限数值`);
  }
  if (value < min || value > max) {
    throw fail(`${label} 超出允许范围 [${min}, ${max}]`);
  }
  return value;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeHexColor(value, fallback = AREA_COLORS[0]) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
}

export function computeAreaPolygon(area, segments) {
  return attackAreaToPolygon(area, { segments }).slice(0, -1);
}

export const isPointInPolygon = pointInPolygon;

function activeWorldV2(state) {
  const worldV2 = state?.preferences?.worldV2;
  if (!worldV2 || !Array.isArray(worldV2.scenes)) {
    throw fail('当前世界尚未初始化，请先在 RPGmap 中创建或启动世界', 'world_uninitialized');
  }
  return worldV2;
}

// The MCP endpoint is GM-authorized at the transport boundary. A caller may
// select another scene, but cannot assign itself a different identity.
const MCP_VIEWER = Object.freeze({ role: 'gm', userId: 'mcp-agent' });
function findScene(state, sceneId = null, draftState = null, activeOnly = false) {
  return resolveSceneContext(activeWorldV2(state), MCP_VIEWER, {
    sceneId, activeOnly, draftSceneId: draftState?.activeSceneId,
  }).scene;
}

// These reducers still operate on the current scene's turn order or status
// collection. switch_scene first (including earlier in the same batch).
const ACTIVE_SCENE_TOOLS = new Set([
  'combat_maneuver',
  'cast_spell',
  'manage_trigger',
  'set_party_movement_locked', 'undo_move', 'group_check',
  'add_buff', 'update_buff', 'remove_buff', 'start_combat', 'next_turn', 'end_combat',
  'cast_area_attack', 'clear_area_attacks',
]);

function sceneTokensWithDraft(scene, draftState = null) {
  const sid = String(scene.id);
  const removed = draftState?.removedTokenIdsByScene?.get(sid) || null;
  const moved = draftState?.movedTokensByScene?.get(sid) || null;
  const spawned = (draftState?.spawnedTokens || [])
    .filter(item => String(item.sceneId) === sid)
    .map(item => item.token);
  const merged = [...(scene.tokens || []), ...spawned]
    .filter(item => !removed || !removed.has(String(item.id)));
  if (!moved || !moved.size) return merged;
  return merged.map(token => {
    const pos = moved.get(String(token.id));
    if (!pos) return token;
    return {
      ...token,
      placement: 'map',
      x: pos.x,
      y: pos.y,
      ...(pos.floorId ? { floorId: pos.floorId } : {}),
      elevationMeters: pos.elevationMeters,
      featureId: null,
    };
  });
}

function findToken(scene, tokenId, draftState = null) {
  const allTokens = sceneTokensWithDraft(scene, draftState);
  const token = allTokens.find(item => String(item.id) === String(tokenId));
  if (!token) throw fail(`在场景「${scene.name || scene.id}」中找不到棋子：${tokenId}`, 'token_not_found');
  return token;
}

function findActor(worldV2, actorId, draftState = null) {
  const allActors = [
    ...(worldV2.actors || []),
    ...(draftState?.spawnedActors || []),
  ];
  return allActors.find(item => String(item.id) === String(actorId)) || null;
}

// Resolve the same owner for reads, item lookups and writes. Detached tokens
// share an actor ID but may have entirely different inventory and spell lists.
function actorTarget(world, scene, args, draftState = null) {
  const token = args.tokenId == null ? null
    : findToken(scene, asString(args.tokenId, 'tokenId', { maxLength: 160 }), draftState);
  const actorId = args.actorId == null && token ? String(token.actorId)
    : asString(args.actorId, 'actorId', { maxLength: 160 });
  if (token && String(token.actorId) !== actorId) {
    throw fail('actorId 与棋子关联角色不符', 'actor_token_mismatch');
  }
  const base = findActor(world, actorId, draftState);
  if (!base) throw fail(`找不到角色：${actorId}`, 'actor_not_found');
  return {
    actor: token?.actorLink === false ? mergeActorDelta(base, token.actorDelta) : base,
    token,
    target: { actorId, ...(token ? { sceneId: String(scene.id), tokenId: String(token.id) } : {}) },
  };
}

const ACTOR_TARGET_PROPERTIES = {
  actorId: { type: 'string', description: '角色 ID。与 tokenId 同传时必须匹配。' },
  tokenId: { type: 'string', description: '棋子 ID。独立怪物、NPC、召唤物应指定此项以操作该实例。' },
  sceneId: { type: 'string', description: '可选，棋子所在场景，默认当前活动场景。' },
};
const ACTOR_TARGET_REQUIRED = [{ required: ['actorId'] }, { required: ['tokenId'] }];

// Preserve earlier consumption when a later step in the same transaction
// needs to upsert the complete item (restore charges or change unlimited).
function recordDraftConsumption(draftState, key, previous, amount) {
  if (!draftState || !previous || previous.unlimited) return;
  const item = structuredClone(previous);
  if (item.charges?.max > 0) item.charges.current = Math.max(0, item.charges.current - amount);
  else {
    item.quantity = Math.max(0, item.quantity - amount);
    if (!item.quantity && item.category !== 'ammo') item.equipped = false;
  }
  draftState.inventory.set(key, item);
}

function draftSceneAttackAreas(scene, draftState = null) {
  if (!draftState) return scene.attackAreas || [];
  const sid = String(scene.id);
  if (!draftState.attackAreasByScene.has(sid)) {
    draftState.attackAreasByScene.set(sid, structuredClone(scene.attackAreas || []));
  }
  return draftState.attackAreasByScene.get(sid);
}

function draftSceneEvents(scene, draftState = null) {
  if (!draftState) return scene.sceneEvents || [];
  const sid = String(scene.id);
  if (!draftState.sceneEventsByScene.has(sid)) {
    draftState.sceneEventsByScene.set(sid, structuredClone(scene.sceneEvents || []));
  }
  return draftState.sceneEventsByScene.get(sid);
}

function normalizeDamageType(rawType) {
  const text = String(rawType ?? '').trim();
  if (!text) return { canonical: 'L', requested: null };
  const lower = text.toLowerCase();
  if (lower === 'nonlethal' || text.includes('非致命')) {
    return { canonical: 'nonlethal', requested: text };
  }
  if (lower === 'temp' || lower === 'temphp' || lower === 'temp_hp' || text.includes('临时')) {
    return { canonical: 'temp', requested: text };
  }
  if (lower === 'b' || lower === 'bashing' || lower === 'blunt' || text.includes('冲击')) {
    return { canonical: 'B', requested: text };
  }
  if (lower === 'l' || lower === 'lethal' || text.includes('严重')) {
    return { canonical: 'L', requested: text };
  }
  if (lower === 'a' || lower === 'aggravated' || text.includes('恶性')) {
    return { canonical: 'A', requested: text };
  }
  // Flavor damage types (e.g. fire/physical/psychic) default to Lethal ('L')
  // so wound-track actors always apply damage cleanly.
  return { canonical: 'L', requested: text };
}

export function rollDiceExpression(rawExpression, rng = randomInt) {
  const rolled = rollDice(rawExpression, { rng });
  return {
    expression: rolled.expression,
    normalized: rolled.normalized,
    terms: rolled.terms,
    rolls: rolled.rolls,
    keptRolls: rolled.keptRolls,
    isSuccessCount: rolled.isSuccessCount,
    total: rolled.total,
  };
}

function formatCombatSummary(combat, scene, worldV2) {
  if (!combat || typeof combat !== 'object') {
    return { active: false, state: 'inactive', round: 0, turnIndex: 0, currentCombatant: null, combatants: [] };
  }
  const tokensById = new Map((scene?.tokens || []).map(item => [String(item.id), item]));
  const actorsById = new Map((worldV2?.actors || []).map(item => [String(item.id), item]));
  const combatants = (combat.combatants || []).map((entry, idx) => {
    const token = entry.tokenId ? tokensById.get(String(entry.tokenId)) : null;
    const actor = entry.actorId ? actorsById.get(String(entry.actorId)) : null;
    return {
      id: String(entry.id),
      tokenId: entry.tokenId ? String(entry.tokenId) : null,
      actorId: entry.actorId ? String(entry.actorId) : null,
      name: token?.name || actor?.name || String(entry.tokenId || entry.id),
      initiative: Number(entry.initiative) || 0,
      order: Number.isFinite(Number(entry.order)) ? Number(entry.order) : idx,
    };
  });
  const turnIndex = Math.max(0, Math.min(Math.max(0, combatants.length - 1), Number(combat.turnIndex) || 0));
  return {
    active: combat.state === 'active',
    id: combat.id || null,
    state: combat.state || 'setup',
    round: Number(combat.round) || 1,
    turnIndex,
    currentCombatant: combatants[turnIndex] || null,
    combatants,
  };
}

function formatSpawnPoints(map) {
  const list = Array.isArray(map?.spawnPoints) ? map.spawnPoints : [];
  return list
    .filter(pt => pt && typeof pt === 'object' && pt.id != null)
    .map(pt => {
      const name = typeof pt.name === 'string' && pt.name.trim() ? pt.name.trim() : String(pt.id);
      const label = typeof pt.label === 'string' && pt.label.trim() ? pt.label.trim() : name;
      const radiusMeters = Number.isFinite(Number(pt.radiusMeters)) && Number(pt.radiusMeters) > 0
        ? Number(pt.radiusMeters)
        : 4.5;
      const defaultFormation = pt.defaultFormation === 'spread' ? 'spread' : 'compact';
      const facingDeg = Number.isFinite(Number(pt.facingDeg))
        ? ((Number(pt.facingDeg) % 360) + 360) % 360
        : undefined;
      return {
        id: String(pt.id),
        name,
        label,
        x: Number(pt.x) || 0,
        y: Number(pt.y) || 0,
        ...(pt.elevationMeters !== undefined && pt.elevationMeters !== null && Number.isFinite(Number(pt.elevationMeters))
          ? { elevationMeters: Number(pt.elevationMeters) }
          : {}),
        radiusMeters,
        defaultFormation,
        ...(facingDeg !== undefined ? { facingDeg } : {}),
      };
    });
}

function resolveTransitionSpawnPoint(targetMap, args) {
  const spawns = formatSpawnPoints(targetMap);
  if (args.spawnPointId !== undefined && args.spawnPointId !== null && String(args.spawnPointId).trim() !== '') {
    const requestedId = asString(args.spawnPointId, 'spawnPointId', { maxLength: 160 });
    const matched = spawns.find(pt => pt.id === requestedId);
    if (!matched) throw fail(`目标地图找不到出生点：${requestedId}`, 'spawn_point_not_found');
    return matched;
  }
  if (args.x !== undefined && args.y !== undefined) {
    const x = asFiniteNumber(Number(args.x), 'x');
    const y = asFiniteNumber(Number(args.y), 'y');
    const elevationMeters = args.elevationMeters !== undefined
      ? asFiniteNumber(Number(args.elevationMeters), 'elevationMeters')
      : undefined;
    return {
      id: null,
      name: '自定义落点',
      label: '自定义落点',
      x,
      y,
      ...(elevationMeters !== undefined ? { elevationMeters } : {}),
      radiusMeters: 4.5,
      defaultFormation: 'compact',
    };
  }
  if (spawns.length > 0) return spawns[0];
  const viewpoints = Array.isArray(targetMap?.viewpoints) ? targetMap.viewpoints : [];
  const vp = viewpoints[0];
  if (vp && Array.isArray(vp.bounds) && vp.bounds.length >= 4) {
    const [minX, minY, maxX, maxY] = vp.bounds.map(Number);
    if ([minX, minY, maxX, maxY].every(Number.isFinite)) {
      return {
        id: vp.id ? String(vp.id) : null,
        name: vp.name || vp.label || '默认视角中心',
        label: vp.label || vp.name || '默认视角中心',
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        radiusMeters: 4.5,
        defaultFormation: 'compact',
      };
    }
  }
  const w = Number(targetMap?.width) || 1000;
  const h = Number(targetMap?.height) || 1000;
  return {
    id: null,
    name: '地图中心',
    label: '地图中心',
    x: w / 2,
    y: h / 2,
    radiusMeters: 4.5,
    defaultFormation: 'compact',
  };
}

function effectSourceString(effect) {
  if (!effect || typeof effect !== 'object') return '';
  if (typeof effect.source === 'string') return effect.source;
  if (effect.source && typeof effect.source === 'object') {
    return String(effect.source.sourceKey ?? effect.source.key ?? effect.source.id ?? '');
  }
  return '';
}

function isAuraEffectFromMovedSource(effect, movedTokenIds) {
  const src = effectSourceString(effect);
  if (!src.startsWith('aura:')) return false;
  const parts = src.split(':');
  return parts.length >= 2 && movedTokenIds.has(parts[1]);
}

function applyTempBuffPolicyToList(list, { policy, deltaRounds, targetType, targetId, clearedBuffs, movedTokenIds = null }) {
  if (!Array.isArray(list) || !list.length) return { changed: false, next: list };
  let changed = false;
  const next = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      next.push(raw);
      continue;
    }
    const effect = structuredClone(raw);
    const src = effectSourceString(effect);
    const isAura = src.startsWith('aura:') || effect.isAura === true;
    const isOrphanAura = Boolean(movedTokenIds && movedTokenIds.size > 0 && isAuraEffectFromMovedSource(effect, movedTokenIds));

    if (isOrphanAura) {
      changed = true;
      clearedBuffs.push({
        targetType,
        targetId,
        effectId: effect.id != null ? String(effect.id) : null,
        definitionId: effect.definitionId ?? effect.statusId ?? null,
        name: effect.name || effect.definitionId || effect.statusId || effect.id || 'aura',
        reason: 'aura_source_left_scene',
      });
      continue;
    }

    if (policy === 'clear_encounter') {
      const unit = String(effect.duration?.unit || '');
      const hasShortDuration = effect.encounterOnly === true
        || (Number.isFinite(Number(effect.durationRounds)) && Number(effect.durationRounds) > 0)
        || (Number.isFinite(Number(effect.remainingRounds)) && Number(effect.remainingRounds) > 0)
        || unit === 'rounds'
        || unit === 'turns';
      if (isAura || hasShortDuration) {
        changed = true;
        clearedBuffs.push({
          targetType,
          targetId,
          effectId: effect.id != null ? String(effect.id) : null,
          definitionId: effect.definitionId ?? effect.statusId ?? null,
          name: effect.name || effect.definitionId || effect.statusId || effect.id || 'effect',
          reason: isAura ? 'aura_cleared' : 'encounter_ended',
        });
        continue;
      }
    } else if (policy === 'advance_minutes' && deltaRounds > 0) {
      const unit = String(effect.duration?.unit || '');
      if (effect.duration && (unit === 'rounds' || unit === 'turns')) {
        const currentRemaining = Number(effect.duration.remaining);
        if (Number.isFinite(currentRemaining) && currentRemaining > 0) {
          const nextRemaining = currentRemaining - deltaRounds;
          changed = true;
          if (nextRemaining <= 0) {
            clearedBuffs.push({
              targetType,
              targetId,
              effectId: effect.id != null ? String(effect.id) : null,
              definitionId: effect.definitionId ?? effect.statusId ?? null,
              name: effect.name || effect.definitionId || effect.statusId || effect.id || 'effect',
              reason: 'duration_expired',
            });
            continue;
          }
          effect.duration = { ...effect.duration, remaining: nextRemaining };
        }
      } else if (effect.remainingRounds !== undefined && Number.isFinite(Number(effect.remainingRounds))) {
        const nextRemaining = Number(effect.remainingRounds) - deltaRounds;
        changed = true;
        if (nextRemaining <= 0) {
          clearedBuffs.push({
            targetType,
            targetId,
            effectId: effect.id != null ? String(effect.id) : null,
            definitionId: effect.definitionId ?? effect.statusId ?? null,
            name: effect.name || effect.definitionId || effect.statusId || effect.id || 'effect',
            reason: 'duration_expired',
          });
          continue;
        }
        effect.remainingRounds = nextRemaining;
      } else if (effect.durationRounds !== undefined && Number.isFinite(Number(effect.durationRounds))) {
        const nextRemaining = Number(effect.durationRounds) - deltaRounds;
        changed = true;
        if (nextRemaining <= 0) {
          clearedBuffs.push({
            targetType,
            targetId,
            effectId: effect.id != null ? String(effect.id) : null,
            definitionId: effect.definitionId ?? effect.statusId ?? null,
            name: effect.name || effect.definitionId || effect.statusId || effect.id || 'effect',
            reason: 'duration_expired',
          });
          continue;
        }
        effect.remainingRounds = nextRemaining;
      }
    }

    next.push(effect);
  }
  return { changed, next };
}

function tokenPosition(token, map) {
  if (token.placement === 'map' && Number.isFinite(Number(token.x)) && Number.isFinite(Number(token.y))) {
    return { x: Number(token.x), y: Number(token.y), elevationMeters: Number(token.elevationMeters) || 0 };
  }
  if (token.placement === 'feature' && map?.features) {
    const feature = map.features.find(item => String(item.id) === String(token.featureId));
    if (Array.isArray(feature?.center) && feature.center.length >= 2) {
      return { x: Number(feature.center[0]), y: Number(feature.center[1]), elevationMeters: Number(token.elevationMeters) || 0 };
    }
  }
  return null;
}

function extractHealthSummary(actor, token, activeRuleset = null, resolved = null) {
  const deltaSystem = token?.actorLink === false ? token?.actorDelta?.system : null;
  const baseSystem = actor?.system && typeof actor.system === 'object' ? actor.system : null;

  if (actor && typeof activeRuleset?.actor?.derive === 'function' && (resolved || token?.actorLink !== false)) {
    try {
      const derived = resolved || activeRuleset.actor.derive(actor);
      const h = derived?.health;
      if (h && typeof h === 'object' && (h.current !== undefined || h.max !== undefined)) {
        return {
          ...(h.mode ? { mode: h.mode } : {}),
          current: Number(h.current ?? 0),
          max: Number(h.max ?? 0),
          ...(h.temp !== undefined ? { temp: Number(h.temp) || 0 } : {}),
          ...(h.nonlethal !== undefined ? { nonlethal: Number(h.nonlethal) || 0 } : {}),
          ...(h.mode === 'wound-track' ? {
            healthy: Number(h.healthy ?? h.current ?? 0),
            bashing: Number(h.bashing ?? 0),
            lethal: Number(h.lethal ?? 0),
            aggravated: Number(h.aggravated ?? 0),
          } : {}),
          ...(h.statusLabel ? { statusLabel: h.statusLabel } : {}),
        };
      }
    } catch {
      // Fall through to structural extraction
    }
  }

  // Form-based health runtime (supports wound-track & simple HP)
  if (Array.isArray(baseSystem?.forms)) {
    const forms = baseSystem.forms;
    const formId = deltaSystem?.currentFormId || baseSystem?.currentFormId;
    const form = forms.find(item => String(item?.id) === String(formId)) || forms[0] || null;
    const healthRuntime = deltaSystem?.runtime?.health || baseSystem?.runtime?.health || {};
    const mode = healthRuntime.mode === 'wound-track' ? 'wound-track' : 'simple';
    const rawMax = healthRuntime.maxOverride !== undefined && healthRuntime.maxOverride !== null
      ? Number(healthRuntime.maxOverride)
      : Number(form?.healthBase?.baseMax ?? 0);
    const max = Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : 0;
    if (mode === 'wound-track') {
      const wounds = healthRuntime.wounds && typeof healthRuntime.wounds === 'object' ? healthRuntime.wounds : {};
      const aggravated = Math.min(max, Math.max(0, Math.floor(Number(wounds.aggravated) || 0)));
      const lethal = Math.min(Math.max(0, max - aggravated), Math.max(0, Math.floor(Number(wounds.lethal) || 0)));
      const bashing = Math.min(Math.max(0, max - aggravated - lethal), Math.max(0, Math.floor(Number(wounds.bashing) || 0)));
      const healthy = Math.max(0, max - aggravated - lethal - bashing);
      return {
        mode,
        current: healthy,
        max,
        healthy,
        bashing,
        lethal,
        aggravated,
      };
    }
    const rawCurrent = healthRuntime.current !== undefined && healthRuntime.current !== null
      ? Number(healthRuntime.current)
      : max;
    const current = Number.isFinite(rawCurrent) ? clamp(Math.floor(rawCurrent), 0, max) : max;
    return {
      mode,
      current,
      max,
    };
  }

  // Standard HP runtime (HP + optional temp + nonlethal)
  const runtimeHealth = deltaSystem?.runtime?.health || baseSystem?.runtime?.health || null;
  if (runtimeHealth && typeof runtimeHealth === 'object') {
    const rawMax = runtimeHealth.maxOverride !== undefined && runtimeHealth.maxOverride !== null
      ? Number(runtimeHealth.maxOverride)
      : Number(baseSystem?.health?.max ?? baseSystem?.health?.maxHp ?? runtimeHealth.max ?? 0);
    const max = Number.isFinite(rawMax) ? Math.max(0, Math.floor(rawMax)) : 0;
    const current = runtimeHealth.current !== undefined && runtimeHealth.current !== null
      ? Math.trunc(Number(runtimeHealth.current))
      : max;
    return {
      mode: runtimeHealth.mode || 'hp',
      current,
      max,
      ...(runtimeHealth.temp !== undefined ? { temp: Math.max(0, Math.trunc(Number(runtimeHealth.temp) || 0)) } : {}),
      ...(runtimeHealth.nonlethal !== undefined ? { nonlethal: Math.max(0, Math.trunc(Number(runtimeHealth.nonlethal) || 0)) } : {}),
    };
  }

  // Fallback for generic/custom rulesets storing system.health directly
  const deltaHealth = token?.actorLink === false ? (deltaSystem?.health || token?.actorDelta?.health) : null;
  const baseHealth = baseSystem?.health || actor?.health || null;
  const source = deltaHealth || baseHealth;
  if (!source || typeof source !== 'object') return null;
  const current = source.current ?? source.value ?? source.hp;
  const max = source.max ?? source.maxHp;
  if (current === undefined && max === undefined) return null;
  return {
    ...(current !== undefined ? { current: Number(current) } : {}),
    ...(max !== undefined ? { max: Number(max) } : {}),
    ...(source.temp !== undefined ? { temp: Number(source.temp) } : {}),
    ...(source.nonlethal !== undefined ? { nonlethal: Number(source.nonlethal) } : {}),
  };
}

function buildActorSheetSummary(actor, token, activeRuleset, byId, { worldSettings = null, includeSources = false, fear = false } = {}) {
  let derived = null;
  if (actor && typeof activeRuleset?.actor?.derive === 'function') {
    try {
      derived = activeRuleset.actor.derive(actor, { effects: activeEffects(actor, token, activeRuleset, byId), fear });
    } catch {
      derived = null;
    }
  }
  const system = actor?.system && typeof actor.system === 'object' ? actor.system : {};
  const runtime = system.runtime && typeof system.runtime === 'object' ? system.runtime : {};

  // Attributes / Abilities
  const attributes = [];
  if (derived?.abilities && typeof derived.abilities === 'object') {
    for (const [id, entry] of Object.entries(derived.abilities)) {
      if (!entry || typeof entry !== 'object') continue;
      attributes.push({
        id,
        name: entry.label || entry.name || id,
        score: Number(entry.score ?? entry.value ?? 0),
        ...(entry.mod !== undefined ? { mod: Number(entry.mod) } : {}),
        ...(entry.checkMod !== undefined && { checkMod: Number(entry.checkMod) }),
        ...(entry.damage && { damage: Number(entry.damage) }),
        ...(entry.drain && { drain: Number(entry.drain) }),
      });
    }
  } else if (Array.isArray(derived?.attributes)) {
    for (const entry of derived.attributes) {
      attributes.push({
        id: String(entry.id || entry.name || ''),
        name: entry.name || entry.label || String(entry.id || ''),
        value: Number(entry.total ?? entry.value ?? entry.score ?? 0),
      });
    }
  } else if (Array.isArray(system.forms)) {
    const form = system.forms.find(f => String(f?.id) === String(system.currentFormId)) || system.forms[0];
    for (const entry of form?.attributes || []) {
      attributes.push({
        id: String(entry.id || entry.name || ''),
        name: entry.name || entry.label || String(entry.id || ''),
        value: Number(entry.value ?? entry.base ?? 0),
      });
    }
  }

  // Saving Throws
  const saves = [];
  if (derived?.saves && typeof derived.saves === 'object' && !Array.isArray(derived.saves)) {
    for (const [id, entry] of Object.entries(derived.saves)) {
      if (id === 'details') continue;
      const detail = typeof entry === 'number' ? derived.saves.details?.[id] : entry;
      const total = typeof entry === 'number' ? entry : detail?.total ?? detail?.value ?? detail?.totalBonus;
      if (total != null && Number.isFinite(Number(total))) {
        saves.push({ id, name: detail?.label || detail?.name || id, total: Number(total) });
      }
    }
  } else {
    const forms = Array.isArray(system.forms) ? system.forms : [];
    const form = forms.find(f => String(f?.id) === String(system.currentFormId)) || forms[0];
    const rows = Array.isArray(derived?.checks?.saves) ? derived.checks.saves : form?.checks?.saves;
    for (const entry of rows || []) {
      if (!entry || typeof entry !== 'object') continue;
      saves.push({
        id: String(entry.id || entry.name || ''),
        name: entry.name || String(entry.id || ''),
        total: Number(entry.total ?? entry.value ?? entry.totalBonus ?? entry.bonus ?? 0),
        ...(entry.checkValue != null ? { checkValue: entry.checkValue } : {}),
      });
    }
  }

  // Keep the default response short. Explicit source review must include late
  // additions to a large inventory, feat list, skill list or spellbook.
  const omitted = {};
  const section = (key, list, limit) => {
    if (!Array.isArray(list)) return [];
    if (includeSources || list.length <= limit) return list;
    omitted[key] = list.length - limit;
    return list.slice(0, limit);
  };
  // Skills
  const skills = [];
  const rawSkills = Array.isArray(derived?.skills)
    ? derived.skills
    : (Array.isArray(derived?.checks?.skills)
      ? derived.checks.skills
      : (Array.isArray(system.skills) ? system.skills : []));
  for (const entry of section('skills', rawSkills, 60)) {
    if (!entry || typeof entry !== 'object') continue;
    skills.push({
      id: String(entry.id || entry.name || ''),
      name: entry.name || entry.label || String(entry.id || ''),
      total: Number(entry.total ?? entry.value ?? entry.checkValue ?? entry.bonus ?? 0),
      ...(entry.ranks !== undefined ? { ranks: Number(entry.ranks) } : {}),
      ...(entry.uses?.length && {uses:entry.uses.map(({id,label,total})=>({id,label,total}))}),
    });
  }

  // Spell Slots
  const castingSources = (derived?.spellcasting?.sources || []).map(source => ({
    ...source, castingSourceId: source.id,
    preparedSlots: source.preparedSlots.map(slot => ({ ...slot, preparedSlotId: slot.id })),
  }));
  const spellSlots = [];
  const rawSlots = derived?.spellcasting?.spellSlots || system.spellcasting?.spellSlots || null;
  if (rawSlots && typeof rawSlots === 'object') {
    for (let lvl = 0; lvl <= 9; lvl += 1) {
      const key = String(lvl);
      const base = rawSlots[key];
      const rt = runtime.spellSlots?.[key];
      const max = Number(rt?.maxOverride ?? base?.max ?? 0);
      const current = Number(rt?.current ?? base?.current ?? max);
      if (max > 0 || current > 0) {
        spellSlots.push({ level: lvl, current, max });
      }
    }
  }

  // Resources (built-in + custom)
  const resources = [];
  const seenRes = new Set();
  if (Array.isArray(derived?.resources)) {
    for (const res of derived.resources) {
      if (!res?.id || seenRes.has(String(res.id))) continue;
      seenRes.add(String(res.id));
      resources.push({
        id: String(res.id),
        name: res.name || res.label || String(res.id),
        current: Number(res.current ?? 0),
        max: Number(res.max ?? 0),
      });
    }
  } else {
    for (const res of system.resources || []) {
      if (!res?.id || seenRes.has(String(res.id))) continue;
      seenRes.add(String(res.id));
      const rt = runtime.resources?.[res.id];
      const max = Number(rt?.maxOverride ?? res.max ?? 0);
      const current = Number(rt?.current ?? res.current ?? max);
      resources.push({ id: String(res.id), name: res.name || String(res.id), current, max });
    }
    for (const custom of runtime.customResources || []) {
      if (!custom?.id || seenRes.has(String(custom.id))) continue;
      seenRes.add(String(custom.id));
      resources.push({
        id: String(custom.id),
        name: custom.name || String(custom.id),
        current: Number(custom.current ?? 0),
        max: Number(custom.max ?? 0),
      });
    }
  }

  // Inventory & Charges
  const rawInventory = Array.isArray(system.inventory) ? system.inventory : [];
  const inventory = section('inventory', rawInventory, 80).map(item => ({
    id: String(item.id || ''),
    name: item.name || String(item.id || '未命名物品'),
    ...(item.category ? { category: String(item.category) } : {}),
    quantity: Number(item.quantity ?? 1),
    ...(Number(item.weight) > 0 ? { weight: Number(item.weight) } : {}),
    equipped: Boolean(item.equipped),
    ...(includeSources && item.modifiers?.length ? { modifiers: item.modifiers } : {}),
    ...(item.weaponActionId ? { weaponActionId: item.weaponActionId } : {}),
    ...(item.unlimited === true ? { unlimited: true } : {}),
    ...(item.isPrimary === true ? { isPrimary: true } : {}),
    ...(item.charges && Number(item.charges.max) > 0
      ? { charges: { current: Number(item.charges.current ?? 0), max: Number(item.charges.max) } }
      : {}),
  }));
  const primaryItem = findPrimaryWeaponItem(actor);
  const primaryWeapon = primaryItem ? buildWeaponSummary(primaryItem, actor, { worldSettings }) : null;
  let primaryAttack;
  if (activeRuleset?.combat?.planWeapon) {
    const primary = resolvePrimaryWeaponAction(actor, { ruleset: activeRuleset, worldSettings });
    if (isWeaponAction(primary)) {
      const resource = inspectActionResourceCost(primary, actor, { ruleset: activeRuleset, worldSettings });
      primaryAttack = {
        id: primary.id, name: primary.name, attackType: primary.check.attackType, rangeMeters: primary.rangeMeters,
        ...(primaryItem ? { itemId: primaryItem.id } : { unarmed: true }),
        ...(resource ? { resource } : {}),
      };
      if (primaryWeapon) Object.assign(primaryWeapon, {
        attackType: primary.check.attackType, rangeMeters: primary.rangeMeters,
        damageType: primary.effects.damage[0].damageType, damageFormula: primary.effects.damage[0].formula,
      });
      if (primaryWeapon && resource?.type === 'ammo') Object.assign(primaryWeapon, {
        ammoItemId: resource.itemId, ammoName: resource.itemName, ammoPerShot: resource.amount,
        ammoRemaining: resource.current, infiniteAmmo: resource.infinite, ammoSufficient: resource.sufficient,
      });
    }
  }
  const ammo = section('ammo', rawInventory.filter(item => item && String(item.category) === 'ammo'), 40)
    .map(item => {
      const qty = Math.max(0, Number(item.quantity ?? 0));
      const w = Math.max(0, Number(item.weight ?? 0));
      return {
        id: String(item.id || ''),
        name: item.name || String(item.id || '弹药'),
        quantity: qty,
        weight: w,
        totalWeight: Math.round(qty * w * 100) / 100,
      };
    });
  const encumbrance = derived?.encumbrance && typeof derived.encumbrance === 'object'
    ? {
      totalWeight: Number(derived.encumbrance.totalWeight ?? 0),
      loadLevel: String(derived.encumbrance.loadLevel || 'light'),
      ...(derived.encumbrance.lightMax != null ? { lightMax: Number(derived.encumbrance.lightMax) } : {}),
      ...(derived.encumbrance.mediumMax != null ? { mediumMax: Number(derived.encumbrance.mediumMax) } : {}),
      ...(derived.encumbrance.heavyMax != null ? { heavyMax: Number(derived.encumbrance.heavyMax) } : {}),
    }
    : null;

  // Features
  const cards = activeRuleset?.actor?.ruleCards;
  const traits = derived?.features || system.features || [];
  const features = section('features', traits, 60).map(feat => ({
    ...(cards ? {
      enabled: feat.enabled !== false,
      ...(feat.ruleId ? { ruleId: feat.ruleId } : {}),
      ...(feat.weaponActionId ? { weaponActionId: feat.weaponActionId } : {}),
      ...(feat.choice ? { choice: feat.choice } : {}),
      ...(feat.ruleId && cards.pack?.builtIn ? { card: cards.pack.builtIn.reference(feat) } : {}),
      ...(feat.ruleCard ? { card: cards.export(feat) } : feat.modifiers?.length ? { modifiers: feat.modifiers } : {}),
    } : {}),
    id: String(feat.id || ''),
    name: feat.name || String(feat.id || '未命名专长'),
    ...(feat.category || feat.type ? { category: feat.category || feat.type } : {}),
  }));

  // Actions & Spells
  const rawActions = Array.isArray(system.actions) ? system.actions : actor?.actions;
  const actions = section('actions', rawActions, 128).map(action => {
    const spell = action.category === 'spell' && isSupportedSpell(action, activeRuleset)
      ? describeLearnedSpell(action, derived?.spellcasting, activeRuleset) : null;
    const display = spell?.action || action;
    const activeCard = cards?.pack?.active.fromAction(action);
    return {
    id: String(action.id || ''),
    name: action.name || String(action.id || '未命名动作'),
    ...(activeCard ? { activeType: activeCard.type, ...(includeSources && { activeCard }) } : {}),
    ...(activeRuleset?.combat?.planWeapon && activeCard?.type !== 'ability' && isWeaponAction(action) ? { weaponAttack: true, attackType: action.check.attackType } : {}),
    ...(action.category || action.kind ? { category: action.category || action.kind } : {}),
    ...(spell ? { mode: spell.mode, casting: spell.choices, hint: spell.hint } : {}),
    ...(display.cost?.spellLevel != null ? { spellLevel: Number(display.cost.spellLevel) } : {}),
    ...(display.cost?.actionType ? { actionType: display.cost.actionType } : {}),
    ...((display.rangeMeters ?? display.targeting?.rangeMeters) != null
      ? { rangeMeters: Number(display.rangeMeters ?? display.targeting.rangeMeters) } : {}),
    };
  });

  const actorEffects = token?.actorLink === false
    ? (token?.actorDelta?.effects || [])
    : (actor?.effects || []);

  return {
    actorId: String(actor.id),
    ...(token ? { tokenId: String(token.id) } : {}),
    name: actor.name || token?.name || String(actor.id),
    type: actor.type || 'other',
    actorType: actor.type || 'other',
    disposition: resolveActorDisposition(actor, token),
    health: extractHealthSummary(actor, token, activeRuleset, derived),
    ...actorNumbers(derived, includeSources),
    ...(includeSources && cards ? { featureReview: cards.review(actor) } : {}),
    ...(traits.length > features.length ? { featureCount: traits.length } : {}),
    ...(Object.keys(omitted).length ? { omitted, truncated: true } : {}),
    ...(derived?.combat?.ac !== undefined ? { ac: derived.combat.ac } : {}),
    ...(derived?.combat?.initiative !== undefined ? { initiative: derived.combat.initiative } : {}),
    attributes,
    saves,
    skills,
    spellSlots: castingSources.length > 1 ? [] : spellSlots,
    ...(castingSources.length ? { castingSources } : {}),
    ...(derived?.spellcasting?.migrationRequired ? { castingMigrationRequired: true,
      castingCandidates: derived.spellcasting.candidates } : {}),
    resources,
    inventory,
    primaryWeapon,
    ...(primaryAttack ? { primaryAttack } : {}),
    ammo,
    ...(encumbrance ? { encumbrance } : {}),
    ...(worldSettings?.infiniteAmmo === true ? { infiniteAmmoMode: true } : {}),
    features,
    actions,
    statuses: [
      ...formatEffects(actorEffects, byId),
      ...(token ? formatEffects(token.effects || [], byId) : []),
    ],
  };
}

function resolveStatusCatalog(state, draftState = null) {
  const worldDefs = state?.preferences?.worldV2?.statusDefinitions;
  const entityDefs = state?.preferences?.entitySystem?.statusDefinitions;
  const baseDefs = Array.isArray(worldDefs) && worldDefs.length
    ? worldDefs
    : (Array.isArray(entityDefs) ? entityDefs : []);
  const byId = new Map(baseDefs.map(def => [String(def.id), def]));
  if (draftState?.createdStatusDefinitions) {
    for (const [id, def] of draftState.createdStatusDefinitions.entries()) {
      if (!byId.has(id)) byId.set(id, def);
    }
  }
  return { definitions: [...byId.values()], byId };
}

function formatEffects(effects = [], byId = new Map()) {
  return (effects || []).map(effect => {
    const def = byId.get(String(effect.definitionId));
    return {
      id: effect.id,
      statusId: effect.definitionId,
      name: def?.name || effect.definitionId,
      category: def?.category || 'status',
      stacks: Number(effect.stacks) || 1,
      enabled: effect.enabled !== false,
      ...(effect.indefinite && { indefinite: true }),
      ...(effect.duration ? { duration: effect.duration } : {}),
      ...(effect.expiredAt ? { expiredAt: effect.expiredAt } : {}),
      note: effect.note || '',
    };
  });
}

function resolveBuffTarget(state, scene, args, draftState = null) {
  const worldV2 = activeWorldV2(state);
  const explicitScope = args.scope ? String(args.scope) : null;
  if (args.tokenId) {
    const token = findToken(scene, args.tokenId, draftState);
    if (explicitScope === 'token') {
      return { scope: 'token', targetId: String(token.id), token, actor: findActor(worldV2, token.actorId, draftState) };
    }
    if (explicitScope === 'syntheticActor' || (token.actorLink === false && explicitScope !== 'actor')) {
      return { scope: 'syntheticActor', targetId: String(token.id), token, actor: findActor(worldV2, token.actorId, draftState) };
    }
    if (token.actorId) {
      return { scope: 'actor', targetId: String(token.actorId), token, actor: findActor(worldV2, token.actorId, draftState) };
    }
    return { scope: 'token', targetId: String(token.id), token, actor: null };
  }
  if (args.actorId) {
    const actor = findActor(worldV2, args.actorId, draftState);
    if (!actor) throw fail(`找不到角色：${args.actorId}`, 'actor_not_found');
    return { scope: 'actor', targetId: String(actor.id), token: null, actor };
  }
  throw fail('请提供 tokenId 或 actorId');
}

function resolveAreaSpec(state, scene, map, args, existingCount = 0, draftState = null) {
  const scale = Number(map?.metersPerUnit) > 0 ? Number(map.metersPerUnit) : 1;
  const shapeRaw = asString(args.shape || 'circle', 'shape').toLowerCase();
  const shape = shapeRaw === 'rectangle' ? 'rect' : shapeRaw;
  if (!['circle', 'sector', 'rect'].includes(shape)) {
    throw fail(`shape 必须是 circle、sector 或 rect，收到：${shapeRaw}`);
  }

  let origin = null;
  let anchor = { type: 'free', markerId: null };
  if (args.anchorTokenId) {
    const anchorToken = findToken(scene, args.anchorTokenId, draftState);
    const pos = tokenPosition(anchorToken, map);
    if (!pos) throw fail(`锚点棋子 ${args.anchorTokenId} 当前没有地图坐标`);
    origin = { x: pos.x, y: pos.y };
    if (args.attachToToken === true) {
      anchor = { type: 'token', tokenId: String(anchorToken.id) };
    }
  } else if (args.origin && typeof args.origin === 'object') {
    origin = {
      x: asFiniteNumber(Number(args.origin.x), 'origin.x'),
      y: asFiniteNumber(Number(args.origin.y), 'origin.y'),
    };
  } else if (args.x !== undefined && args.y !== undefined) {
    origin = {
      x: asFiniteNumber(Number(args.x), 'x'),
      y: asFiniteNumber(Number(args.y), 'y'),
    };
  } else {
    throw fail('请提供范围起点 origin ({ x, y }) 或 anchorTokenId');
  }

  const toUnits = (metersValue, unitsValue, fallbackUnits, label) => {
    if (metersValue !== undefined) {
      return asFiniteNumber(Number(metersValue), `${label}Meters`, { min: 0.01 }) / scale;
    }
    if (unitsValue !== undefined) {
      return asFiniteNumber(Number(unitsValue), label, { min: 0.01 });
    }
    return fallbackUnits;
  };

  const radius = toUnits(args.radiusMeters, args.radius, 100 / scale, 'radius');
  const range = toUnits(args.rangeMeters ?? args.radiusMeters, args.range ?? args.radius, radius, 'range');
  const length = toUnits(args.lengthMeters ?? args.rangeMeters, args.length ?? args.range, 200 / scale, 'length');
  const width = toUnits(args.widthMeters, args.width, 60 / scale, 'width');
  const headingDeg = args.headingDeg !== undefined
    ? ((asFiniteNumber(Number(args.headingDeg), 'headingDeg') % 360) + 360) % 360
    : 0;
  const angleDeg = args.angleDeg !== undefined
    ? asFiniteNumber(Number(args.angleDeg), 'angleDeg', { min: 1, max: 360 })
    : 60;

  // If a targetPoint is provided for sector/rect and headingDeg was omitted, compute compass bearing automatically.
  let computedHeading = headingDeg;
  if (args.headingDeg === undefined && args.targetPoint && typeof args.targetPoint === 'object') {
    const tx = asFiniteNumber(Number(args.targetPoint.x), 'targetPoint.x');
    const ty = asFiniteNumber(Number(args.targetPoint.y), 'targetPoint.y');
    const dx = tx - origin.x;
    const dy = ty - origin.y;
    if (Math.hypot(dx, dy) > 1e-6) {
      computedHeading = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    }
  }

  const defaultName = shape === 'circle' ? '圆形范围攻击' : shape === 'sector' ? '扇形范围攻击' : '矩形范围攻击';
  const area = {
    id: `area-${randomUUID()}`,
    name: asString(args.name || defaultName, 'name', { required: false, maxLength: 120 }) || defaultName,
    shape,
    origin,
    anchor,
    radius,
    range,
    angleDeg,
    length,
    width,
    headingDeg: computedHeading,
    color: safeHexColor(args.color, AREA_COLORS[existingCount % AREA_COLORS.length]),
    opacity: clamp(Number(args.opacity ?? 0.22), 0.05, 0.55),
    visible: args.visible !== false,
    destructionEnabled: args.destructionEnabled === true,
    severeDamage: args.severeDamage === true,
    craterEnabled: args.craterEnabled === true,
    destructionTargets: Array.isArray(args.destructionTargets)
      ? args.destructionTargets.filter(item => DESTRUCTION_TARGETS.includes(item))
      : [...DESTRUCTION_TARGETS],
  };

  if (area.shape === 'rect') area.shape = 'rectangle';
  if (area.shape === 'sector' && angleDeg === 360) {
    area.shape = 'circle';
    area.radius = area.range;
    area.angleDeg = 60;
  }
  if (args.zRange) {
    area.zRange = normalizeZRange(args.zRange);
    area.damageFloorMode = 'custom';
  }
  const sourceId = args.casterTokenId || args.anchorTokenId;
  const source = sourceId ? findToken(scene, sourceId, draftState) : null;
  if (!area.zRange && ['all','auto','local'].includes(args.damageFloorMode)) area.damageFloorMode = args.damageFloorMode;
  if (args.floorId || source?.floorId || map?.floors?.length > 1) {
    area.sourceFloorId = args.floorId ? asString(args.floorId, 'floorId', { maxLength: 160 })
      : source?.floorId || primaryFloorId(map);
  }
  const requestedDestructionMode = typeof args.destructionMode === 'string' && ['none', 'progressive', 'to_rubble', 'obliterate'].includes(args.destructionMode.trim().toLowerCase())
    ? args.destructionMode.trim().toLowerCase()
    : undefined;
  const envDamageTypes = new Set(['fire', 'bludgeoning', 'force', 'acid', 'cold', 'lightning']);
  const requestedEnvDamageType = typeof args.damageType === 'string' && envDamageTypes.has(args.damageType.trim().toLowerCase())
    ? args.damageType.trim().toLowerCase()
    : undefined;
  if (requestedDestructionMode) area.destructionMode = requestedDestructionMode;
  if (requestedEnvDamageType) area.damageType = requestedEnvDamageType;
  if (args.maxMaterialTier !== undefined && args.maxMaterialTier !== null && args.maxMaterialTier !== '') {
    area.maxMaterialTier = args.maxMaterialTier;
  }
  if (area.destructionEnabled && area.maxMaterialTier == null) {
    area.destructionVersion = 2;
    if (args.destructionLayers != null) area.destructionLayers = args.destructionLayers;
    if (args.deepenMeters != null) area.deepenMeters = args.deepenMeters;
  }
  return { area, scale };
}

function findTokensInArea(state, scene, map, area, {
  excludeTokenIds = [],
  casterTokenId = null,
  includeAllies = true,
  includeSelf = false,
  draftState = null,
} = {}) {
  const worldV2 = activeWorldV2(state);
  const { byId } = resolveStatusCatalog(state, draftState);
  const scale = Number(map?.metersPerUnit) > 0 ? Number(map.metersPerUnit) : 1;
  const snapshot = { ...scene, tokens: sceneTokensWithDraft(scene, draftState), sceneEvents: draftSceneEvents(scene, draftState) };
  const preview = previewSceneArea(snapshot, map, area, area.sourceFloorId);
  const allowed = new Set(preview.targetIds.map(String));
  const excluded = new Set((excludeTokenIds || []).map(String));
  const tokens = snapshot.tokens;
  const casterToken = casterTokenId
    ? (tokens.find(t => String(t.id) === String(casterTokenId)) || null)
    : null;
  const casterActor = casterToken ? findActor(worldV2, casterToken.actorId, draftState) : null;
  const applyDisposition = (obj, overrideMap, key) => {
    const disp = overrideMap?.get(String(key));
    return disp && obj ? { ...obj, disposition: disp } : obj;
  };
  const effectiveCasterToken = applyDisposition(casterToken, draftState?.tokenDispositions, casterToken?.id);
  const effectiveCasterActor = applyDisposition(casterActor, draftState?.actorDispositions, casterActor?.id);
  const effectiveIncludeAllies = includeAllies !== false;
  const effectiveIncludeSelf = includeSelf === true;
  const hits = [];
  const excludedAllyTokenIds = [];

  for (const token of tokens) {
    const tid = String(token.id);
    if (excluded.has(tid)) continue;
    const pos = tokenPosition(token, map);
    if (!pos || !allowed.has(tid)) continue;
    const rawActor = findActor(worldV2, token.actorId, draftState);
    const effectiveToken = applyDisposition(token, draftState?.tokenDispositions, tid);
    const effectiveActor = applyDisposition(rawActor, draftState?.actorDispositions, rawActor?.id);
    const isSelf = Boolean(effectiveCasterToken && tid === String(effectiveCasterToken.id));
    if (isSelf && !effectiveIncludeSelf) {
      continue;
    }
    if (!isSelf && !effectiveIncludeAllies && effectiveCasterActor && effectiveActor
      && isAlly(effectiveCasterActor, effectiveActor, effectiveCasterToken, effectiveToken)) {
      excludedAllyTokenIds.push(tid);
      continue;
    }
    const distUnits = Math.hypot(pos.x - area.origin.x, pos.y - area.origin.y);
    const actorEffects = token.actorLink === false
      ? (token.actorDelta?.effects || [])
      : (rawActor?.effects || []);
    hits.push({
      tokenId: tid,
      actorId: token.actorId ? String(token.actorId) : null,
      name: token.name || rawActor?.name || '未命名棋子',
      actorType: rawActor?.type || null,
      disposition: resolveActorDisposition(effectiveActor, effectiveToken),
      position: pos,
      distanceMeters: Number((distUnits * scale).toFixed(2)),
      health: extractHealthSummary(rawActor, token),
      statuses: [
        ...formatEffects(actorEffects, byId),
        ...formatEffects(token.effects || [], byId),
      ],
    });
  }
  hits.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return {
    preview, snapshot,
    hits,
    includeAllies: effectiveIncludeAllies,
    includeSelf: effectiveIncludeSelf,
    excludedAllyTokenIds,
  };
}

function slugifyStatusId(name, byId) {
  const normalized = String(name || '').trim();
  const ascii = normalized
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const legacy = ascii && 'mcp-' + ascii;
  if (legacy && byId.get(legacy)?.name === normalized) return legacy;
  if (legacy && /^[a-zA-Z0-9 -]+$/.test(normalized) && !byId.has(legacy)) return legacy;
  const digest = createHash('sha256').update(normalized || 'custom').digest('hex').slice(0, 10);
  return `mcp-buff-${digest}`;
}

function buffTiming(args) {
  const duration = buffDuration(args.remainingRounds);
  if (args.indefinite !== undefined && (typeof args.indefinite !== 'boolean' || args.indefinite && duration))
    throw fail('持续时间请选择剩余轮数或直到解除', 'invalid_arguments');
  return args.indefinite ? { indefinite: true } : duration ? { duration } : {};
}

function buffDuration(rounds) {
  if (rounds === undefined || rounds === null) return undefined;
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > MAX_STATUS_DURATION) {
    throw fail('remainingRounds 必须是 1 到 ' + MAX_STATUS_DURATION + ' 的整数。要立即停用请传 enabled: false。', 'invalid_arguments');
  }
  return { unit: 'rounds', initial: rounds, remaining: rounds };
}

function buildBuffOperations(state, scene, args, draftState, ruleset) {
  const target = resolveBuffTarget(state, scene, args, draftState);
  const { byId } = resolveStatusCatalog(state, draftState);
  const ops = [];

  let statusId = args.statusId ? asString(args.statusId, 'statusId', { maxLength: 160 }) : '';
  let definition = statusId ? byId.get(statusId) : null;

  if (!definition) {
    const name = asString(args.name || statusId, 'name', { maxLength: 120 });
    statusId = statusId || slugifyStatusId(name, byId);
    definition = byId.get(statusId);
    if (!definition) {
      const category = STATUS_CATEGORIES.includes(args.category) ? args.category : 'buff';
      const icon = STATUS_ICONS.includes(args.icon) ? args.icon : (category === 'debuff' ? 'flame' : 'sparkles');
      const color = safeHexColor(args.color, category === 'debuff' ? '#d63d32' : '#258a83');
      if (args.changes !== undefined && (!Array.isArray(args.changes) || args.changes.length > MAX_STATUS_CHANGES)) {
        throw fail(`changes 须为不超过 ${MAX_STATUS_CHANGES} 项的数组`);
      }
      const changes = Array.isArray(args.changes)
        ? args.changes.map(item => {
          const raw = asString(item?.target ?? item?.attribute, 'changes[].target', { maxLength: 240 });
          const target = ruleset?.ui?.canonicalizeModifierTarget?.(raw) || raw;
          const bonusType = normalizeBonusType(item?.bonusType);
          if (item?.bonusType != null && !bonusType) throw fail('未知的加值类型', 'invalid_arguments');
          const mode = item?.mode ?? 'add';
          if (!STATUS_CHANGE_MODES.has(mode)) throw fail('未知的修正模式', 'invalid_arguments');
          return { target, mode, value: asFiniteNumber(Number(item?.value), 'changes[].value'), ...(bonusType ? { bonusType } : {}) };
        })
        : [];
      const hasNonAdditiveChange = changes.some(item => item.mode !== 'add');
      const maxStacks = hasNonAdditiveChange
        ? 1
        : (args.maxStacks !== undefined
          ? Math.round(asFiniteNumber(Number(args.maxStacks), 'maxStacks', { min: 1, max: 99 }))
          : 99);
      const scopes = changes.length ? ['actor'] : ['actor', 'token'];
      const newDefinition = {
        id: statusId,
        name,
        description: asString(args.description || '', 'description', { required: false, maxLength: 1000 }),
        category,
        icon,
        color,
        scopes,
        maxStacks,
        changes,
        capabilities: args.capabilities && typeof args.capabilities === 'object' ? args.capabilities : {},
      };
      ops.push({
        type: 'status.definition.upsert',
        payload: {
          definition: newDefinition,
        },
      });
      definition = newDefinition;
      if (draftState?.createdStatusDefinitions) {
        draftState.createdStatusDefinitions.set(statusId, newDefinition);
      }
    }
  }

  if (ruleset?.statuses?.bonusStacking && definition?.changes?.length && target.actor) {
    const instance = target.token?.actorLink === false ? mergeActorDelta(target.actor, target.token.actorDelta) : target.actor;
    validateStatusDefinitionForActors(definition, [instance], ruleset);
  }
  const maxAllowedStacks = Math.max(1, Number(definition?.maxStacks) || 99);
  const requestedStacks = args.stacks !== undefined
    ? Math.round(asFiniteNumber(Number(args.stacks), 'stacks', { min: 1, max: 99 }))
    : 1;
  const stacks = Math.min(requestedStacks, maxAllowedStacks);
  const timing = buffTiming(args);
  const note = asString(args.note ?? '', 'note', { required: false, maxLength: 1000 });

  ops.push({
    type: 'status.apply',
    payload: {
      scope: target.scope,
      targetId: target.targetId,
      statusId,
      stacks,
      ...timing,
      ...(note ? { note } : {}),
      ...(args.sourceName ? { source: { label: asString(args.sourceName, 'sourceName', { required: false, maxLength: 120 }) } } : {}),
    },
  });

  return { ops, target, statusId, stacks };
}

function buildToolList(schema) {
  const castingFields = castingOptions(schema);
  return [
  ...ruleCardTools(ACTOR_TARGET_PROPERTIES, ACTOR_TARGET_REQUIRED, schema),
  weaponTool,
  reviewTool,
  affiliationTool,
  {
    name: 'get_map_state',
    description: '读取当前 RPGmap 世界与活动场景的完整态势：地图尺寸与比例尺、场景列表、角色目录、所有棋子（坐标/生命值/当前 Buff 状态）、当前战斗回合与先攻顺序、可交互门列表、现有范围攻击覆盖层以及可用状态定义目录。执行移动、攻击、召唤、开门或回合推进前应先调用此工具获取准确 ID。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: 'GM 查询场景。其他视角只看其所在场景。' },
        compact: { type: 'boolean', description: 'GM 精简为棋子、位置、战斗和焦点交互，省略完整目录。' },
        focusTokenId: { type: 'string', description: 'GM 查询该棋子可用的门窗、门户、机关与同层目标。玩家视角仅可选其可控制的视野来源。' },
        view: { type: 'string', enum: ['gm', 'public', 'player'], description: '默认 gm 全图。公开和指定玩家视角只返回服务器投影中的地图棋子。' },
        viewerUserId: { type: 'string', description: 'player 视角必填，取自 manage_party 的 list。' },
      },
    },
  },
  {
    name: 'preview_move_path',
    description: '只读移动路径预演：复用服务端真实碰撞、阻挡、地形代价与行动预算校验，判断指定棋子能否按目标坐标或 waypoints 路线到达终点，返回是否可达、完整路径点、直线与地形距离以及受阻原因，不修改世界状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tokenId'],
      properties: {
        tokenId: { type: 'string', description: '要预演移动的棋子 ID。' },
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        x: { type: 'number', description: '目标横坐标（地图单位）。未传 waypoints 时必填。' },
        y: { type: 'number', description: '目标纵坐标（地图单位）。未传 waypoints 时必填。' },
        elevationMeters: { type: 'number', description: '可选，目标高度（米）。' },
        waypoints: {
          type: 'array',
          description: '可选，多段路径途经点数组 [{ x, y, elevationMeters? }]。',
          items: {
            type: 'object',
            required: ['x', 'y'],
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              elevationMeters: { type: 'number' },
            },
          },
        },
        movementMode: {
          type: 'string',
          enum: MOVE_MODES,
          description: '移动方式：walk（默认）、jump、fly、teleport、forced。',
        },
      },
    },
  },
  {
    name: 'roll_dice',
    description: '掷骰检定：支持标准与进阶骰子表达式（如 1d20+5、5d5、2d20kh1、2d20kl1、10d10cs>=7、10d10x=10、括号与加减乘除）或批量多组表达式，返回每颗骰子明细、规则判定与总值。可选将掷骰结果写入跑团聊天栏（只读模式下仅允许纯计算，禁止写入聊天栏）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...ACTOR_TARGET_PROPERTIES,
        skillId: {type:'string',description:'传角色或棋子和 get_actor_sheet 返回的技能 ID，自动读取 PF1e 加值。与骰子表达式互斥。'},
        skillUse: {type:'string',description:'可选，技能指定用途 uses[].id，如 jump。仅能选择角色当前已有的用途。'},
        expression: { type: 'string', description: '单条骰子表达式，例如 "1d20+5"、"2d20kh1+7" 或 "8d10cs>=7"。与 expressions 二选一。' },
        expressions: {
          type: 'array',
          minItems: 1,
          maxItems: 16,
          description: '多组掷骰表达式数组（元素可为字符串或 { label, expression }）。',
          items: {
            oneOf: [
              { type: 'string' },
              {
                type: 'object',
                required: ['expression'],
                properties: {
                  label: { type: 'string' },
                  expression: { type: 'string' },
                },
              },
            ],
          },
        },
        label: { type: 'string', description: '可选，本次掷骰用途说明（如「先攻检定」「火球术伤害」）。' },
        mode: { type: 'string', enum: ['auto', ...DICE_MODES], description: '可选，结算模式：auto（默认沿用当前规则集）、raw、high-roll、low-roll、infinite-horror。' },
        target: { type: 'number', description: '可选，目标值（DC / AC / 技能值 / 所需成功数）。' },
        threshold: { type: 'number', description: '可选，无限成功数模式下单颗 d10 成功阈值，默认按世界规则版本。' },
        explodeOnTen: { type: 'boolean', description: '可选，无限成功数模式下是否启用 10 重骰。' },
        extraSuccessOnTen: { type: 'boolean', description: '可选，无限成功数模式下是否启用 10 附加 1 成功。' },
        postToChat: { type: 'boolean', description: '为 true 时将掷骰结果写入跑团聊天栏（event=roll）；默认 false。只读模式下不可为 true。' },
        blind: { type: 'boolean', description: '可选，为 true 时作为 GM 暗骰写入聊天栏（仅 GM 可见真实点数，非 GM 玩家仅见脱敏幽灵骰动画）；默认 false。' },
        visibility: { type: 'string', enum: ['public', 'gm', 'blind'], description: '可选，掷骰可见性：public（公开，默认）或 gm / blind（GM 暗骰）。' },
      },
    },
  },
  {
    name: 'move_token',
    description: '将指定棋子移动到地图上的目标坐标 (x, y)，并实时同步给所有已连接的浏览器与桌面地图客户端。支持普通移动（走权威路径校验）或传送/强行位移（reposition=true，跳过碰撞阻挡），也支持多段 waypoints 路径移动。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tokenId'],
      properties: {
        tokenId: { type: 'string', description: '要移动的棋子 ID（可从 get_map_state 获取）。' },
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        x: { type: 'number', description: '目标横坐标（地图单位）。未传 waypoints 时必填。' },
        y: { type: 'number', description: '目标纵坐标（地图单位）。未传 waypoints 时必填。' },
        elevationMeters: { type: 'number', description: '可选，目标高度（米）。' },
        waypoints: {
          type: 'array',
          description: '可选，多段路径途经点数组 [{ x, y, elevationMeters? }]；提供时按路径移动。',
          items: {
            type: 'object',
            required: ['x', 'y'],
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              elevationMeters: { type: 'number' },
            },
          },
        },
        movementMode: {
          type: 'string',
          enum: MOVE_MODES,
          description: '移动方式：walk（默认步行）、jump（跳跃）、fly（飞行）、teleport（传送）、forced（击退/强制位移）。',
        },
        reposition: {
          type: 'boolean',
          description: '为 true 时使用 GM 直接重定位（跳过碰撞/阻挡校验，适合 teleport / forced 或自由摆位）。',
        },
        narration: { type: 'string', description: '可选，移动后写入跑团聊天记录的简短战报。' },
      },
    },
  },
  {
    name: 'combat_maneuver',
    description: '当前场景中用战技检定对抗战技防御。查看 outcome.note 处理 GM 裁定。通过 resolutionId 撤销。',
    inputSchema: {
      type:'object', additionalProperties:false,
      properties:{
        action:{ type:'string', enum:['resolve','undo'], default:'resolve' },
        casterTokenId:{ type:'string' }, targetTokenId:{ type:'string' }, sceneId:{ type:'string' },
        resolutionId:{ type:'string' },
        maneuver:{ type:'string', enum:['trip','bull-rush','grapple','disarm','overrun','dirty-trick','sunder','drag','reposition','steal'] },
      },
    },
  },
  {
    name: 'cast_spell',
    description: '按当前场景施法者已学法术结算，提供 spellId 和 casterTokenId。使用单体目标或模板坐标，自动检定、扣法术位并处理效果。先 preview，再原样传入 previewId 改用 cast 防止误扣。undo 以 resolutionId 撤销并默认返还资源。请读取 gmNotes 裁定剩余部分，不再额外扣费。',
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['cast', 'preview', 'undo', 'learn', 'prepare', 'unprepare'], default: 'cast' },
        castingSourceId: { type: 'string', description: '取自 get_actor_sheet 的 castingSources，兼职必填。learn 将已学动作登记到所选法术表。' },
        ...castingFields, ...spellTargetFields,
        preparedSlotId: { type: 'string', description: '选用或取消准备位，取自该职业的 preparedSlots。' },
        effectChoice: { type:'string', description:'选择本次法术的生效方式，取自 effectOptions。' },
        energyType: { type: 'string', enum: ['fire', 'cold', 'electricity', 'acid', 'sonic'], description: '抵抗能量伤害时选择，取自预览的 energyOptions。' },
        poolId: { type: 'string', description: '准备专属法术时才指定，如领域位。' },
        casterTokenId: { type: 'string' }, spellId: { type: 'string' }, sceneId: { type: 'string' },
        targetIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64, uniqueItems: true },
        targetPoint: { type: 'object', required: ['x', 'y'], properties: { x: { type: 'number' }, y: { type: 'number' } } },
        headingDeg: { type: 'number' }, areaId: { type: 'string' }, terrainEnabled: { type: 'boolean' },
        includeAllies: { type: 'boolean', description: '攻击范围法术是否波及友军。预览和实际施放必须一致。' },
        previewId: { type: 'string', description: '单独施放时传预览返回值。保持原参数，重复请求可读回同一战报。' },
        resolutionId: { type: 'string', description: '可选的结算标识。自定时从预览开始使用同一个。撤销时必填。' },
        refundResources: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'query_area_targets',
    description: '只读范围查询：按 RPGmap 几何规则（circle 圆形 / sector 扇形 / rect 矩形）预览某个范围攻击会覆盖哪些棋子，返回命中棋子列表、距离与当前血量状态，不修改世界状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['shape'],
      properties: {
        floorId: { type: 'string', description: '目标楼层，默认使用施法者或锚点所在楼层。' },
        destructionEnabled: { type: 'boolean', description: '预演同次破坏对命中的影响，不写入世界。' },
        destructionMode: { type: 'string', enum: ['none','progressive','to_rubble','obliterate'] },
        maxMaterialTier: { description: '兼容旧版材质门槛。' },
        damageFloorMode: { type: 'string', enum: ['auto','local','all'], description: '默认 auto 按开口跨层，local 限当前层，all 由 GM 强制跨层。' },
        destructionLayers: { type: 'integer', minimum: 1, description: '从施放楼层向下破坏的层数，默认 1，到达一楼则整列化为废墟。' },
        deepenMeters: { type: 'number', minimum: 0, maximum: 1000, description: '完全摧毁时已有坑洞的加深量（米），新区域深度为零。' },
        zRange: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '限制可命中的垂直高度区间（米），仍需有楼板开口。' },
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        shape: { type: 'string', enum: ['circle', 'sector', 'rect', 'environment'], description: 'circle 圆形、sector 扇形、rect 矩形。纯环境预览选 environment 并填写同名参数。' },
        environment: environmentSchema,
        origin: {
          type: 'object',
          required: ['x', 'y'],
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          description: '范围起点坐标 { x, y }（与 anchorTokenId 二选一）。',
        },
        anchorTokenId: { type: 'string', description: '以指定棋子当前位置作为起点（与 origin 二选一）。' },
        targetPoint: {
          type: 'object',
          required: ['x', 'y'],
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          description: '可选，扇形/矩形的朝向目标点；未传 headingDeg 时自动计算朝向角。',
        },
        headingDeg: { type: 'number', description: '朝向方位角（度，0=正北/-y，90=正东/+x，180=正南/+y，270=正西/-x）。' },
        radiusMeters: { type: 'number', description: '圆形半径（米）。' },
        radius: { type: 'number', description: '圆形半径（地图坐标单位，若已传 radiusMeters 则以米为准）。' },
        rangeMeters: { type: 'number', description: '扇形射程（米）。' },
        angleDeg: { type: 'number', description: '扇形张角（度，1–360，默认 60）。' },
        lengthMeters: { type: 'number', description: '矩形长度（米）。' },
        widthMeters: { type: 'number', description: '矩形宽度（米）。' },
        casterTokenId: { type: 'string', description: '可选，施法者棋子 ID（未传时若传了 anchorTokenId 则自动回退使用）。' },
        includeAllies: { type: 'boolean', description: '可选，是否开启友伤（包含施法者友军）；未传时保持兼容（true），传 false 时自动排除友军并返回 excludedAllyTokenIds。' },
        includeSelf: { type: 'boolean', description: '可选，是否包含施法者本人（默认 false）。' },
        excludeTokenIds: { type: 'array', items: { type: 'string' }, description: '可选，排除在命中名单外的棋子 ID（如施法者自己）。' },
      },
    },
  },
  {
    name: 'cast_area_attack',
    description: '在地图上释放范围攻击（AOE）：绘制可视化范围覆盖层（circle / sector / rect），自动判定范围内命中的棋子，并可在同一次原子提交中对命中目标造成伤害、附加 Buff/Debuff 状态、可选触发地形破坏，以及发送战报到聊天栏。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['shape'],
      properties: {
        floorId: { type: 'string', description: '目标楼层，默认使用施法者或锚点所在楼层。' },
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        name: { type: 'string', description: '技能或范围攻击名称，例如「火球术」「烈焰吐息」。' },
        shape: { type: 'string', enum: ['circle', 'sector', 'rect', 'environment'], description: '范围攻击使用 circle / sector / rect。纯环境编辑使用 environment。' },
        environment: environmentSchema,
        previewId: { type: 'string', description: '纯环境编辑须附 query_area_targets 返回的 previewId，并保留相同参数。' },
        origin: {
          type: 'object',
          required: ['x', 'y'],
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          description: '范围起点坐标 { x, y }（与 anchorTokenId 二选一）。',
        },
        anchorTokenId: { type: 'string', description: '以指定棋子作为范围起点（如施法者）。' },
        attachToToken: { type: 'boolean', description: '为 true 时将范围锚定跟随该棋子（适合光环类效果）。' },
        targetPoint: {
          type: 'object',
          required: ['x', 'y'],
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          description: '可选，扇形/矩形指向的目标点坐标；未提供 headingDeg 时自动计算朝向。',
        },
        headingDeg: { type: 'number', description: '朝向角（度，0=北，90=东，180=南，270=西）。' },
        radiusMeters: { type: 'number', description: '圆形半径（米）。' },
        radius: { type: 'number', description: '圆形半径（地图坐标单位）。' },
        rangeMeters: { type: 'number', description: '扇形射程（米）。' },
        angleDeg: { type: 'number', description: '扇形角度（度，默认 60）。' },
        lengthMeters: { type: 'number', description: '矩形长度（米）。' },
        widthMeters: { type: 'number', description: '矩形宽度（米）。' },
        color: { type: 'string', description: '可选十六进制颜色，例如 #d63d32。' },
        opacity: { type: 'number', description: '可选填充透明度（0.05–0.55）。' },
        casterTokenId: { type: 'string', description: '可选，施法者棋子 ID（未传时若传了 anchorTokenId 则自动回退使用）。' },
        includeAllies: { type: 'boolean', description: '可选，是否开启友伤（包含施法者友军）；未传时保持兼容（true），传 false 时自动排除友军并记录 excludedAllyTokenIds。' },
        includeSelf: { type: 'boolean', description: '可选，是否包含施法者本人（默认 false）。' },
        excludeTokenIds: { type: 'array', items: { type: 'string' }, description: '排除不受影响的棋子 ID 列表。' },
        targetTokenIds: { type: 'array', items: { type: 'string' }, description: '可选，手动覆盖受伤害/状态的棋子 ID 列表；省略时自动取几何范围内所有命中棋子。' },
        damageAmount: { type: 'integer', minimum: 0, description: '固定棋子伤害，不能与 damageFormula 同时使用。' },
        damageFormula: { type: 'string', description: '如 3d6+5，全体共用一次结果。返回 resolutionId 时可用 clear_area_attacks 的 undoResolutionId 撤销。' },
        damageType: { type: 'string', description: '可选，伤害类型。无限规则伤势槽模式支持 B（冲击）/ L（严重，默认）/ A（恶性）；传其他风味名将自动按 L 结算。' },
        applyStatus: {
          type: 'object',
          description: '可选，对每个命中目标附加的状态/Debuff（如灼烧、减速、眩晕）。',
          properties: {
            statusId: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            category: { type: 'string', enum: STATUS_CATEGORIES },
            icon: { type: 'string', enum: STATUS_ICONS },
            color: { type: 'string' },
            stacks: { type: 'integer', minimum: 1, maximum: 99 },
            remainingRounds: { type: 'integer', minimum: 1, maximum: MAX_STATUS_DURATION },
            note: { type: 'string' },
          },
        },
        destructionEnabled: { type: 'boolean', description: '为 true 时尝试对范围内地物施加破坏事件。' },
        destructionMode: { type: 'string', enum: ['none', 'progressive', 'to_rubble', 'obliterate'], description: '可选，4 档环境破坏模式：none（不破坏环境）/ progressive（破坏指定层数，默认一层）/ to_rubble（轰成废墟不炸深坑）/ obliterate（完全破坏直达 L0 深坑并贯通楼板）。' },
        maxMaterialTier: { description: '可选，材质破坏门槛（fragile / wood / stone / cliff 或数字 0-3），超出门槛的实体不受破坏。' },
        severeDamage: { type: 'boolean', description: '配合 destructionEnabled 使用，是否重度破坏。' },
        craterEnabled: { type: 'boolean', description: '配合 destructionEnabled 使用，是否生成弹坑。' },
        damageFloorMode: { type: 'string', enum: ['auto','local','all'], description: '默认 auto 按开口跨层，local 限当前层，all 由 GM 强制跨层。' },
        destructionLayers: { type: 'integer', minimum: 1, description: '从施放楼层向下破坏的层数，默认 1，到达一楼则整列化为废墟。' },
        deepenMeters: { type: 'number', minimum: 0, maximum: 1000, description: '完全摧毁时已有坑洞的加深量（米），新区域深度为零。' },
        zRange: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '限制可命中的垂直高度区间（米），仍需有楼板开口。' },
        narration: { type: 'string', description: '可选，写入聊天栏的战斗描述。' },
      },
    },
  },
  {
    name: 'clear_area_attacks',
    description: '移除当前场景中指定 ID 的范围攻击覆盖层，或清空全部范围攻击标记。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        areaId: { type: 'string', description: '要删除的单个范围 ID，省略时清空当前场景的所有范围覆盖层。' },
        undoResolutionId: { type: 'string', description: '仅撤销指定战报的扣血、破坏与坠落，保留范围覆盖层。不能同时传 areaId。' },
      },
    },
  },
  {
    name: 'add_buff',
    description: '为棋子或角色添加/叠加 Buff 或 Debuff 状态。如果 statusId 尚未定义，会自动创建自定义状态定义并立即生效，同时广播到前端地图与状态栏。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        tokenId: { type: 'string', description: '目标棋子 ID（与 actorId 二选一，推荐传 tokenId）。' },
        actorId: { type: 'string', description: '目标角色 ID（与 tokenId 二选一）。' },
        scope: { type: 'string', enum: ['actor', 'token', 'syntheticActor'], description: '可选作用域；省略时根据棋子是否独立实例自动判断。' },
        statusId: { type: 'string', description: '状态定义 ID（已有内置或自定义 ID；省略时按 name 自动生成）。' },
        name: { type: 'string', description: '状态显示名称（新状态必填，如「加速」「灼烧」「护盾」）。' },
        description: { type: 'string', description: '状态效果说明。' },
        category: { type: 'string', enum: STATUS_CATEGORIES, description: '分类：buff / debuff / neutral / trait / status，默认 buff。' },
        icon: { type: 'string', enum: STATUS_ICONS, description: '可选状态图标名称（如 flame、shield、sparkles、snowflake、skull）。' },
        color: { type: 'string', description: '可选状态颜色（#RRGGBB）。' },
        stacks: { type: 'integer', minimum: 1, maximum: 99, description: '添加层数，默认 1。' },
        maxStacks: { type: 'integer', minimum: 1, maximum: 99, description: '新状态最大叠层数，默认 99。' },
        indefinite: { type: 'boolean', description: '直到解除，不能同时指定 remainingRounds。' },
        remainingRounds: { type: 'integer', minimum: 1, maximum: MAX_STATUS_DURATION, description: '仅参战时按轮倒计时，归零停用。' },
        note: { type: 'string', description: '可选，附加说明或来源备注。' },
        changes: {
          type: 'array',
          maxItems: MAX_STATUS_CHANGES,
          description: '可选，新状态的数值修正项列表 [{ target, mode, value }]（兼容旧字段名 attribute）。若包含非 add 模式，maxStacks 将自动限制为 1。',
          items: {
            type: 'object',
            required: ['value'],
            properties: {
              target: { type: 'string', description: '目标属性路径（如 system.health.max、system.attributes.str）。' },
              attribute: { type: 'string', description: '兼容旧写法，等同于 target。' },
              bonusType: { type: 'string', enum: STATUS_BONUS_TYPES },
              mode: { type: 'string', enum: ['add', 'set', 'multiply', 'min', 'max'] },
              value: { type: 'number' },
            },
          },
        },
        narration: { type: 'string', description: '可选，写入聊天栏的状态附加说明。' },
      },
    },
  },
  {
    name: 'update_buff',
    description: '更新棋子或角色上已存在 Buff/Debuff 的层数、启用状态或备注/剩余轮数。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['statusId'],
      properties: {
        sceneId: { type: 'string' },
        tokenId: { type: 'string', description: '目标棋子 ID（与 actorId 二选一）。' },
        actorId: { type: 'string', description: '目标角色 ID（与 tokenId 二选一）。' },
        scope: { type: 'string', enum: ['actor', 'token', 'syntheticActor'] },
        statusId: { type: 'string', description: '已存在的状态定义 ID。' },
        stacks: { type: 'integer', minimum: 1, maximum: 99, description: '更新后的目标层数。' },
        enabled: { type: 'boolean', description: '可选，是否启用该状态。' },
        indefinite: { type: 'boolean', description: '改为直到解除，不能同时指定 remainingRounds。' },
        remainingRounds: { type: 'integer', minimum: 1, maximum: MAX_STATUS_DURATION, description: '重设剩余轮数。要重新启用已到期的状态，同时传 enabled: true。' },
        note: { type: 'string', description: '可选，新的状态备注。' },
      },
    },
  },
  {
    name: 'remove_buff',
    description: '移除棋子或角色上指定的 Buff/Debuff 状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['statusId'],
      properties: {
        sceneId: { type: 'string' },
        tokenId: { type: 'string', description: '目标棋子 ID（与 actorId 二选一）。' },
        actorId: { type: 'string', description: '目标角色 ID（与 tokenId 二选一）。' },
        scope: { type: 'string', enum: ['actor', 'token', 'syntheticActor'] },
        statusId: { type: 'string', description: '要移除的状态定义 ID。' },
        narration: { type: 'string', description: '可选，写入聊天栏的解除说明。' },
      },
    },
  },
  {
    name: 'apply_hp_change',
    description: '对一个或多个棋子造成致命/非致命伤害、治疗恢复或赋予/覆盖临时生命值，并同步更新生命条（兼容多规则生命模型与 B/L/A 伤势类型）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tokenIds', 'mode', 'amount'],
      properties: {
        sceneId: { type: 'string' },
        tokenIds: { type: 'array', minItems: 1, items: { type: 'string' }, description: '目标棋子 ID 数组。' },
        mode: { type: 'string', enum: ['damage', 'heal', 'tempHp', 'nonlethal'], description: 'damage（造成伤害）、heal（治疗恢复）、tempHp（临时生命值）或 nonlethal（非致命伤害）。' },
        amount: { type: 'number', minimum: 0, description: '伤害、治疗或临时生命数值（除 tempHp+set 可为 0 外需为正数）。' },
        tempHpMode: { type: 'string', enum: ['add', 'set'], description: '仅 mode=tempHp 时有效：add（按规则取较高值给予，默认）或 set（直接覆盖为指定数值，传 0 可清空）。' },
        damageType: { type: 'string', description: '可选，伤害或恢复类型：B（冲击）/ L（严重，默认）/ A（恶性）/ nonlethal / temp。' },
        narration: { type: 'string', description: '可选，写入聊天栏的战报描述。' },
      },
    },
  },
  {
    name: 'start_combat',
    description: '开启战斗并设置先攻顺序（按 initiative 从高到低自动排序，默认进入第 1 轮第 1 位行动者）。未指定 combatants 或 tokenIds 时，自动将当前场景全部棋子纳入战斗。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        combatants: {
          type: 'array',
          description: '可选，自定义参战棋子与先攻值列表 [{ tokenId, initiative }]；提供后按先攻从高到低排序。',
          items: {
            type: 'object',
            required: ['tokenId'],
            properties: {
              tokenId: { type: 'string' },
              initiative: { type: 'number', description: '先攻值，默认 10。' },
            },
          },
        },
        tokenIds: {
          type: 'array',
          items: { type: 'string' },
          description: '可选，简化指定参战棋子 ID 列表（默认先攻均为 10）。',
        },
        narration: { type: 'string', description: '可选，写入聊天栏的开战播报。' },
      },
    },
  },
  {
    name: 'next_turn',
    description: '推进到战斗中的下一位行动者（到达末尾时自动进入下一轮并触发 RPGmap 轮次状态持续时间结算）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        narration: { type: 'string', description: '可选，写入聊天栏的回合切换说明。' },
      },
    },
  },
  {
    name: 'end_combat',
    description: '结束当前战斗并清空先攻条。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        narration: { type: 'string', description: '可选，写入聊天栏的战斗结束战报。' },
      },
    },
  },
  {
    name: 'spawn_token',
    description: '在地图指定坐标放置新棋子。可用 actorId 复用角色，或提供 encounter 从图鉴批量布置独立生物。批量模式单独调用，默认仅主持人可见。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        tokenId: { type: 'string', description: '可选，自定义新棋子 ID；省略时自动生成。' },
        encounter: { type:'array', minItems:1, maxItems:MAX_ENCOUNTER_SIZE,
          description: '先通过 search_compendium 查怪物分类。每组给出 itemId 和数量，总数最多 16。',
          items:{ type:'object', additionalProperties:false, required:['itemId'],
            properties:{ itemId:{ type:'string' }, packId:{ type:'string' }, count:{ type:'integer', minimum:1, maximum:MAX_ENCOUNTER_SIZE } } } },
        floorId: { type:'string', description:'批量布置的地图楼层。' },
        formation: { type:'string', enum:['compact','spread'] },
        visibility: { type:'string', enum:['gm','public'] },
        affiliationType: { type:'string', enum:['companion','summon'], description:'批量布置为伙伴或召唤物时另传 ownerTokenId。' },
        ownerTokenId: { type:'string' },
        controllerPlayerId: { type:'string', description:'限主人角色的所有者，分配给玩家时需选 public。' },
        preview: { type:'boolean', description:'只预览图鉴遭遇落点，不修改场景。' },
        actorId: { type: 'string', description: '可选，关联已有角色 ID；若该角色不存在则按 name/actorType/maxHp 自动创建。' },
        name: { type: 'string', description: '棋子与新角色名称（创建新角色时推荐填写，如「火元素」「伏兵」）。' },
        actorType: { type: 'string', enum: ACTOR_TYPES, description: '新角色类型：pc / npc / monster / summon / other，默认 summon。' },
        disposition: { type: 'string', enum: ACTOR_DISPOSITIONS, description: '可选，阵营倾向：friendly（友方）/ neutral（中立）/ hostile（敌方）；未传时按 actorType 自动推导（pc/summon→friendly，npc→neutral，monster→hostile）。' },
        x: { type: 'number', description: '放置横坐标（地图单位）。' },
        y: { type: 'number', description: '放置纵坐标（地图单位）。' },
        elevationMeters: { type: 'number', description: '可选，初始高度（米），默认 0。' },
        maxHp: { type: 'number', minimum: 1, description: '可选，新角色最大生命值，默认 20。' },
        currentHp: { type: 'number', minimum: 0, description: '可选，新角色当前生命值，默认等于 maxHp。' },
        actorLink: { type: 'boolean', description: '可选，是否与角色卡联动（pc 默认 true，monster/npc/summon 默认 false）。' },
        narration: { type: 'string', description: '可选，写入聊天栏的召唤/登场描述。' },
      },
    },
  },
  {
    name: 'remove_token',
    description: '从当前场景中移除指定棋子（如召唤物消失、目标退场）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tokenId'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        tokenId: { type: 'string', description: '要移除的棋子 ID。' },
        narration: { type: 'string', description: '可选，写入聊天栏的退场描述。' },
      },
    },
  },
  {
    name: 'use_door',
    description: '打开或关闭场景中指定门/闸门（同步更新视野遮挡与通道状态）。featureId 可从 get_map_state 的 doors 列表获取。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['featureId', 'action'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        featureId: { type: 'string', description: '门的地物 ID（来自 get_map_state.doors）。' },
        action: { type: 'string', enum: ['open', 'close'], description: 'open（开门）或 close（关门）。' },
        tokenId: { type: 'string', description: '可选，执行开门动作的棋子 ID（GM 权限下可省略）。' },
        narration: { type: 'string', description: '可选，写入聊天栏的开关门描述。' },
      },
    },
  },
  {
    name: 'switch_scene',
    description: '切换当前世界的活动场景（sceneId 可从 get_map_state.scenes 获取）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sceneId'],
      properties: {
        sceneId: { type: 'string', description: '目标场景 ID。' },
        narration: { type: 'string', description: '可选，写入聊天栏的场景切换说明。' },
      },
    },
  },
  {
    name: 'execute_operations',
    description: '参考 AIRPCombat 的原子批量执行工具：按顺序在一个原子事务中组合执行多个跑团与地图操控动作（移动、范围攻击、Buff、生命值/临时生命/非致命伤、战斗回合、召唤/移除棋子、开关门、切换场景、旁白、资源消耗、长休、棋子显隐、地图标记），任一步骤失败则整批不提交。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['calls'],
      properties: {
        sceneId: { type: 'string', description: '可选，批次开始时预期的活动场景。场景已变化时整批拒绝。批内可用 switch_scene 切换。' },
        name: { type: 'string', description: '可选，本次组合动作的名称。' },
        narration: { type: 'string', description: '可选，整批动作完成后发送到聊天栏的汇总战报。' },
        calls: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: {
            type: 'object',
            required: ['tool', 'arguments'],
            properties: {
              tool: {
                type: 'string',
                enum: WRITE_TOOLS,
              },
              arguments: { type: 'object' },
            },
          },
        },
      },
    },
  },
  {
    name: 'search_compendium',
    description: '只读按需检索外置与内置技能/法术/物品/专长/角色合集库：仅返回精简摘要（<= 80 字），避免撑爆上下文。查到目标 itemId 后可调用 get_compendium_item 获取完整公式与效果。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '可选，按名称、ID、效果描述或伤害类型匹配的关键词。' },
        includeIndex: { type: 'boolean', description: '附带去重的分类与子类数量。多武器组可交叉，子类数量不可直接相加。' },
        group: { type: 'string', description: '分类下的子类名，如背景特质、重刃或战技。可先用 includeIndex 查询。' },
        cr: { type:'string', description:'精确匹配挑战等级，例如 1/3、5，未评级用 unrated。' },
        creatureType: { type:'string', description:'生物类型，如动物、虫类、类人生物。' },
        bestiaryKind: { type:'string', enum:['creature','companion'] },
        category: {
          type: 'string',
          enum: ['all', 'spells', 'actions', 'items', 'features', 'statuses', 'actors', 'monsters', 'actors_monsters', 'classes', 'archetypes', 'classes_archetypes'],
          description: '可按法术、动作、物品、专长、状态、角色、怪物、职业或职业变体过滤。',
        },
        spellLevel: { type: 'integer', minimum: 0, maximum: 9, description: '可选，按法术环位（0–9）精准过滤。' },
        spellClass: { type: 'string', description: '职业中文名，与 spellLevel 一起指定该职业的实际环位。' },
        spellMode: { type: 'string', enum: ['automatic', 'assisted', 'manual'], description: '自动、辅助或手动裁定。' },
        school: { type: 'string', description: '法术学派前缀，如塑能。' },
        element: { type: 'string', description: '匹配任一明确标注的元素，如火、寒冷、酸、电、音波、力场，支持英文名称。' },
        book: { type: 'string', description: '规则书来源代码或书名，如 CRB、核心规则书、APG。限定合集包请使用 packId。' },
        offset: { type: 'integer', minimum: 0, description: '跳过已读取的条目数。' },
        packId: { type: 'string', description: '可选，限定在指定合集包 ID 内检索。' },
        rulesetId: { type: 'string', description: '可选，规则集 ID；省略时自动使用当前世界的规则集。' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: '返回条数上限（默认 20，最大 50）。' },
      },
    },
  },
  {
    name: 'get_compendium_item',
    description: '只读按需读取合集库中单条技能/法术/物品/专长/角色的完整结构化定义（含 description、cost、targeting、check、effects、rangeMeters 等），便于衔接 roll_dice / cast_area_attack / add_buff。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['itemId'],
      properties: {
        itemId: { type: 'string', description: '合集条目 ID（可由 search_compendium 获取）。' },
        packId: { type: 'string', description: '可选，条目所属合集包 ID；省略时按外置优先顺序在当前规则全库检索。' },
        rulesetId: { type: 'string', description: '可选，规则集 ID；省略时默认当前世界规则集。' },
      },
    },
  },
  {
    name: 'grant_compendium_item',
    description: '将合集库中指定的法术、动作、物品或专长（或可选传入 customItem 临时剧情小道具）直接复制赋予目标角色，并提交权威世界变更（只读模式禁用）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      anyOf: ACTOR_TARGET_REQUIRED,
      properties: {
        ...ACTOR_TARGET_PROPERTIES,
        itemId: { type: 'string', description: '要赋予的合集条目 ID（与 customItem 二选一）。' },
        choice: { type: 'string', description: '内置被动的选项，如技能名称、塑能、火焰、法术 ID 或施法来源 ID。' },
        weaponActionId: { type: 'string', description: '武器专攻、专精等选择的武器动作 ID。' },
        castingSourceId: { type: 'string', description: '多职业时指定登记该法术的施法来源。' },
        packId: { type: 'string', description: '可选，条目所属合集包 ID。' },
        rulesetId: { type: 'string', description: '可选，必须与当前世界的规则集相同。' },
        category: {
          type: 'string',
          enum: ['spells', 'actions', 'items', 'features'],
          description: '可选，搭配 customItem 使用时指定归属分类（默认 items）。',
        },
        customItem: {
          type: 'object',
          description: '可选，直接赋予的临时剧情物品/技能/专长对象（至少包含 name，无需先入合集库）。',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            category: { type: 'string', description: '指定子类时，请同时传外层 category，例如 items 配 ammo、features 配 feat。' },
            equipped: { type: 'boolean' }, enabled: { type: 'boolean' },
            weaponActionId: { type: 'string', description: '背包武器相应的武器动作 ID。' },
            modifiers: { type: 'array', description: '装备或特性自带的静态修正。条件被动请用 preview_rule_card 试算。', items: {
              type: 'object', required: ['target', 'value'], properties: {
                id: { type: 'string' }, label: { type: 'string' }, target: { type: 'string' }, value: { type: 'number' },
                mode: { type: 'string', enum: ['add', 'set', 'multiply', 'min', 'max'] }, bonusType: { type: 'string' },
              },
            } },
            description: { type: 'string' },
            quantity: { type: 'number' },
            charges: {
              type: 'object',
              properties: {
                current: { type: 'number' },
                max: { type: 'number' },
              },
            },
          },
        },
        narration: { type: 'string', description: '可选，赋予完成后写入跑团聊天栏的说明。' },
      },
    },
  },
  {
    name: 'get_actor_sheet',
    description: '只读按需读取单张角色卡核心数值摘要：包含生命值、属性、豁免、技能、法术位、职业与自定义资源、背包物品与充能、专长特性、动作/法术列表及当前状态，便于精准判定而不拉取无关数据。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      anyOf: ACTOR_TARGET_REQUIRED,
      properties: { ...ACTOR_TARGET_PROPERTIES,
        includeSources: { type: 'boolean', description: '返回数值来源与覆盖情况，并展开全部技能、物品、特性和动作。摘要中 omitted 是各部分省略的条数。' },
        fear: { type: 'boolean', description: '按恐惧豁免条件读取。' },
      },
    },
  },
  {
    name: 'manage_party',
    description: 'GM 管理联机分队。list 返回可用玩家、分组和目的场景。assign 指定 groupId、userIds 和 targetSceneId，可带上当前场景 tokenIds 与 spawnPointId。return 归队，disband 结束分组。操作在服务器重新验证身份及落点。',
    inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { type: 'string', enum: ['list','assign','return','disband'] },
      groupId: { type: 'string' }, name: { type: 'string' }, sceneId: { type: 'string' }, targetSceneId: { type: 'string' },
      userIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 64 },
      tokenIds: { type: 'array', items: { type: 'string' }, maxItems: 64 }, spawnPointId: { type: 'string' },
    } },
  },
  {
    name: 'post_narration',
    description: '向跑团聊天栏发送纯剧情旁白、NPC 台词或系统提示（支持指定发言人 speaker 与公开/仅 GM 可见性）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', description: '旁白、台词或系统提示正文（最多 4000 字）。' },
        channel: { type: 'string', enum: ['public','scene','party'], default: 'public' },
        groupId: { type: 'string', description: '限定分队时必填' },
        speaker: { type: 'string', description: '可选，发言人或 NPC 名称（如「酒馆老板」「旁白」）。' },
        visibility: { type: 'string', enum: ['public', 'gm'], description: '可见性：public（全员可见，默认）或 gm（仅 GM 可见）。' },
      },
    },
  },
  {
    name: 'manage_trigger',
    description: 'GM 管理当前场景的矩形触发器。list/get 查询，upsert 新建或替换定义，reset 重置触发记录，delete 删除。查询只能单独调用。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'get', 'upsert', 'delete', 'reset'] },
        sceneId: { type: 'string', description: '可选，预期的当前场景 ID。' },
        triggerId: { type: 'string', description: 'get、delete、reset 的目标 ID。' },
        trigger: {
          type: 'object', additionalProperties: false,
          required: ['id', 'name', 'rect', 'mode', 'effects'],
          properties: {
            id: { type: 'string', maxLength: 160 }, name: { type: 'string', maxLength: 60 }, enabled: { type: 'boolean' },
            mode: { type: 'string', enum: ['once', 'token', 'party', 'repeat'] },
            rect: {
              type: 'object', additionalProperties: false, required: ['x1', 'y1', 'x2', 'y2'],
              properties: { x1: { type: 'number' }, y1: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' } },
            },
            effects: {
              type: 'array', minItems: 1, maxItems: 8,
              items: {
                type: 'object', additionalProperties: false, required: ['type'],
                properties: {
                  type: { type: 'string', enum: ['damage', 'door', 'handout', 'sound', 'reveal'] },
                  amount: { type: 'integer', minimum: 1, maximum: 999 }, save: { type: 'string', maxLength: 60 }, dc: { type: 'integer', minimum: 1, maximum: 99 },
                  featureId: { type: 'string' }, open: { type: 'boolean' }, locked: { type: 'boolean' },
                  text: { type: 'string', maxLength: 1000 }, cue: { type: 'string', enum: ['alarm', 'chime'] }, tokenId: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'set_party_movement_locked',
    description: '锁定或解除当前场景玩家队伍的移动。GM 保留移动权限。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['locked'],
      properties: { sceneId: { type: 'string' }, locked: { type: 'boolean' } },
    },
  },
  {
    name: 'undo_move',
    description: '撤销本 MCP 会话最近一次有效的路线移动，凭据来自 get_map_state.undoMove。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['tokenId', 'moveId'],
      properties: { sceneId: { type: 'string' }, tokenId: { type: 'string' }, moveId: { type: 'string' } },
    },
  },
  {
    name: 'group_check',
    description: 'GM 对一组棋子分别检定并写入聊天。formula 公共骰式与 check 角色卡检定名二选一。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['tokenIds'],
      oneOf: [{ required: ['check'] }, { required: ['formula'] }],
      properties: {
        sceneId: { type: 'string' }, formula: { type: 'string' }, check: { type: 'string' }, fear: { type: 'boolean' },
        dc: { type: 'number' },
        tokenIds: { type: 'array', minItems: 1, maxItems: 32, uniqueItems: true, items: { type: 'string' } },
      },
    },
  },
  {
    name: 'spend_resource',
    description: '扣除或恢复指定角色的法术位（按环位 spellLevel）、职业/自定义资源（resourceId）或物品充能/数量（itemId），并自动写入跑团战报。delta 为负表示消耗（默认 -1），为正表示恢复。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      anyOf: ACTOR_TARGET_REQUIRED,
      properties: {
        ...ACTOR_TARGET_PROPERTIES,
        spellLevel: { type: 'integer', minimum: 0, maximum: 9, description: '要消耗或恢复的法术环位（0–9，与 resourceId/itemId 三选一）。' },
        castingSourceId: { type: 'string', description: '调整哪个职业的法术位，兼职必填。' },
        poolId: { type: 'string', description: '指定该职业的专属位。' },
        resourceId: { type: 'string', description: '要消耗或恢复的职业资源或自定义资源 ID（与 spellLevel/itemId 三选一）。' },
        itemId: { type: 'string', description: '要消耗或恢复充能/数量的背包物品 ID（与 spellLevel/resourceId 三选一）。' },
        unlimited: { type: 'boolean', description: '仅与 itemId 同用。开关物品免耗，不能同时传 delta。' },
        use: { type:'boolean', description:'传 true 可直接使用背包物品，按规则扣费和结算。与 delta、unlimited、equipped 互斥。' },
        equipped: { type:'boolean', description:'装备或卸下物品。与 delta、unlimited、use 互斥。' },
        delta: { type: 'integer', description: '变化量：负数表示消耗（默认 -1），正数表示恢复。' },
        narration: { type: 'string', description: '可选，自定义写入聊天栏的消耗/恢复说明。' },
      },
    },
  },
  {
    name: 'rest_actor',
    description: '按当前规则对一个或多个角色执行短休或长休。恢复项目由规则包决定。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['actorIds'],
      properties: {
        kind: { type: 'string', enum: ['short', 'long'], default: 'long' },
        actorIds: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: '要休息的角色 ID 数组。',
        },
        narration: { type: 'string', description: '可选，写入聊天栏的休息剧情说明。' },
      },
    },
  },
  {
    name: 'set_token_visibility',
    description: '切换场景中指定棋子的可见性（public 公开 / gm 仅 GM 可见 / party 仅同队可见），支持提前埋伏兵一键现形或角色潜行隐身。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['tokenId', 'visibility'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        tokenId: { type: 'string', description: '目标棋子 ID。' },
        visibility: { type: 'string', enum: TOKEN_VISIBILITY_MODES, description: '目标可见性：public / gm / party。' },
        narration: { type: 'string', description: '可选，写入聊天栏的现形/隐匿描述。' },
      },
    },
  },
  {
    name: 'add_marker',
    description: '在地图指定坐标 (x, y) 放置线索点、陷阱、路标或区域标记（支持公开或仅 GM 可见）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['x', 'y', 'label'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        markerId: { type: 'string', description: '可选，自定义标记 ID；省略时自动生成。' },
        x: { type: 'number', description: '横坐标（地图单位）。' },
        y: { type: 'number', description: '纵坐标（地图单位）。' },
        label: { type: 'string', description: '标记显示名称（如「隐秘绊线」「线索：血字」）。' },
        kind: { type: 'string', enum: MARKER_KINDS, description: '标记类型：note（线索/注释，默认）、trap（陷阱）、target（路标/目标点）、area（区域）。' },
        visibility: { type: 'string', enum: TOKEN_VISIBILITY_MODES, description: '可见性：public / gm / party（陷阱默认 gm，其余默认 public）。' },
        description: { type: 'string', description: '可选，标记详细备注。' },
        narration: { type: 'string', description: '可选，写入聊天栏的提示说明。' },
      },
    },
  },
  {
    name: 'remove_marker',
    description: '从当前场景中移除指定 ID 的地图标记（如已触发陷阱或已探索线索点）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['markerId'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        markerId: { type: 'string', description: '要移除的标记 ID。' },
        narration: { type: 'string', description: '可选，写入聊天栏的移除说明。' },
      },
    },
  },
  {
    name: 'award_xp',
    description: '向单个或多个角色（省略 actorIds 时默认全队 PC）发放 XP 或触发里程碑升级，返回各角色最新 XP、当前等级及是否可升级提示，并向聊天栏发布结算卡片。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        actorIds: {
          type: 'array',
          items: { type: 'string' },
          description: '目标角色 ID 数组；省略时自动选取当前世界所有 type=pc 的角色。',
        },
        mode: {
          type: 'string',
          enum: ['xp', 'milestone'],
          description: '发放模式：xp（经验值，默认）或 milestone（里程碑升级）。',
        },
        amount: {
          type: 'number',
          description: '发放的 XP 数值（mode=xp 时使用）或里程碑等级数（mode=milestone 时默认 1）。',
        },
        milestoneLevels: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'mode=milestone 时显式增加的待升级等级数。',
        },
        track: {
          type: 'string',
          enum: ['fast', 'medium', 'slow', 'milestone'],
          description: '可选，同时切换经验轨。',
        },
        reason: { type: 'string', description: '可选，发放原因（如「击败哥布林伏兵」）。' },
        narration: { type: 'string', description: '可选，自定义聊天栏结算说明。' },
      },
    },
  },
  {
    name: 'preview_level_up',
    description: '只读预览指定角色按目标职业（及可选变体）升级后的完整数值差异（HP、BAB、三豁免、法术位、新增特性与待选 N 选 K 列表），方便 AI 与玩家协商升级方案。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['classId'],
      properties: {
        ...buildProperties,
        actorId: { type: 'string', description: '升级已有角色必填。一级建卡时省略。' },
        classId: { type: 'string', description: '目标职业 ID 或名称（如 fighter / wizard）。' },
        archetypeId: { type: 'string', description: '可选，变体（Archetype）ID。' },
        archetypeIds: { type:'array', items:{type:'string'}, uniqueItems:true, description:'本职业同时使用的变体 ID，需保留已有变体。' },
        castingSourceIds: { type:'array', items:{type:'string'}, uniqueItems:true, description:'按预览 castingChoices 的顺序填写进阶受益职业。' },
        prerequisitesConfirmed: { type:'boolean', description:'仅当主持人已核实进阶要求时设为 true。' },
        action: { type:'string', enum:['advance','revert','revertMythic'], description:'普通升级或神话升阶，以及分别撤回最近的普通升级或神话升阶。' },
        hpMode: { type: 'string', enum: ['average', 'max', 'roll', 'fixed'], description: '生命骰取值方式，默认规则均值（1 级满血）。' },
        hpRoll: { type: 'integer', minimum: 1, maximum: 12, description: 'hpMode=roll/fixed 时的生命骰点数。' },
        abilityBump: { type: 'string', enum: ['str', 'dex', 'con', 'int', 'wis', 'cha'], description: '可选，每 4 总等级的 +1 属性加点目标。' },
        favoredBonus: { type: 'string', enum: ['hp', 'skill', 'none'], description: '偏爱职业奖励，默认 hp。' },
        skillAllocations: { type: 'object', description: '技能点分配映射 { skillId: ranksToAdd }。' },
        chosenFeats: { type: 'array', items: { type: 'string' }, description: '已选择的常规专长 ID 或名称列表。' },
        chosenFeatures: { type: 'array', items: { type: 'string' }, description: '已选择的 N 选 K 职业特性选项 ID 或名称列表。' },
        enforceChoices: { type: 'boolean', description: '是否严格校验 N 选 K 必选已填满。' },
      },
    },
  },
  {
    name: 'apply_level_up',
    description: '使用与前端升级向导完全一致的纯核心升级状态机提交并持久化角色升级结果，自动同步房间广播与聊天栏升级公告。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['classId'],
      properties: {
        ...buildProperties,
        actorId: { type: 'string', description: '升级已有角色必填。一级建卡时省略。' },
        classId: { type: 'string', description: '目标职业 ID 或名称（如 fighter / wizard）。' },
        archetypeId: { type: 'string', description: '可选，变体（Archetype）ID。' },
        archetypeIds: { type:'array', items:{type:'string'}, uniqueItems:true, description:'本职业同时使用的变体 ID，需保留已有变体。' },
        castingSourceIds: { type:'array', items:{type:'string'}, uniqueItems:true, description:'按预览 castingChoices 的顺序填写进阶受益职业。' },
        prerequisitesConfirmed: { type:'boolean', description:'仅当主持人已核实进阶要求时设为 true。' },
        action: { type:'string', enum:['advance','revert','revertMythic'], description:'普通升级或神话升阶，以及分别撤回最近的普通升级或神话升阶。' },
        hpMode: { type: 'string', enum: ['average', 'max', 'roll', 'fixed'], description: '生命骰取值方式。' },
        hpRoll: { type: 'integer', minimum: 1, maximum: 12, description: 'hpMode=roll/fixed 时的生命骰点数。' },
        abilityBump: { type: 'string', enum: ['str', 'dex', 'con', 'int', 'wis', 'cha'], description: '可选，每 4 总等级的 +1 属性加点目标。' },
        favoredBonus: { type: 'string', enum: ['hp', 'skill', 'none'], description: '偏爱职业奖励，默认 hp。' },
        skillAllocations: { type: 'object', description: '技能点分配映射 { skillId: ranksToAdd }。' },
        chosenFeats: { type: 'array', items: { type: 'string' }, description: '已选择的常规专长 ID 或名称列表。' },
        chosenFeatures: { type: 'array', items: { type: 'string' }, description: '已选择的 N 选 K 职业特性选项 ID 或名称列表。' },
        enforceChoices: { type: 'boolean', description: '是否严格校验 N 选 K 必选已填满。' },
        narration: { type: 'string', description: '可选，自定义写入聊天栏的升级公告。' },
      },
    },
  },
  {
    name: 'list_audio_playlists',
    description: '只读列出内置零体积 WebAudio 环境底噪（rain/wind/fireplace/tavern）与 UserData/audio-packs/ 下所有外置音频包及曲目 ID。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'play_audio',
    description: '控制全桌同步音频轨（播放/切换/暂停 BGM 曲目或程序化环境底噪、设置音量与循环），并向房间广播同步状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选，预期的活动场景。场景已变化则不播放。' },
        trackId: { type: 'string', description: '可选，外置音频包曲目 ID。' },
        trackUrl: { type: 'string', description: '可选，曲目 URL（如 /api/audio-packs/...）。' },
        ambienceId: { type: 'string', enum: ['rain', 'wind', 'fireplace', 'tavern', ''], description: '可选，内置程序化环境底噪 ID。' },
        volume: { type: 'number', minimum: 0, maximum: 1, description: '音量 0..1。' },
        loop: { type: 'boolean', description: '是否循环播放。' },
        paused: { type: 'boolean', description: '是否暂停。' },
      },
    },
  },
  {
    name: 'push_handout',
    description: '创建并向全员（all）、指定玩家（selected）或仅 GM（gm）推送讲义弹窗，并持久化至房间活跃讲义列表。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'content'],
      properties: {
        sceneId: { type: 'string', description: '可选，预期的活动场景。场景已变化则不推送。' },
        id: { type: 'string', description: '可选，讲义 ID。' },
        title: { type: 'string', description: '讲义标题。' },
        content: { type: 'string', description: '讲义正文（支持纯文本或 Markdown）。' },
        imageUrl: { type: 'string', description: '可选，讲义配图 URL。' },
        visibility: { type: 'string', enum: ['all', 'selected', 'gm'], description: '可见范围，默认 all。' },
        recipientIds: { type: 'array', items: { type: 'string' }, description: 'visibility=selected 时的目标玩家 ID 列表。' },
      },
    },
  },
  {
    name: 'ping_map',
    description: '在指定地图坐标或指定 Token 所在位置发送高亮 Ping 涟漪，可选 pullCamera=true 拉动全员镜头。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选，目标场景 ID。' },
        tokenId: { type: 'string', description: '可选，目标棋子 ID（提供时自动读取其坐标）。' },
        x: { type: 'number', description: '地图 X 坐标。' },
        y: { type: 'number', description: '地图 Y 坐标。' },
        senderName: { type: 'string', description: '发送者名称，默认 GM。' },
        color: { type: 'string', description: '涟漪高亮颜色。' },
        pullCamera: { type: 'boolean', description: '是否拉动全员镜头至该位置。' },
      },
    },
  },
  {
    name: 'set_actor_disposition',
    description: '动态切换角色或棋子的阵营倾向（friendly / neutral / hostile）与可选角色类型（pc / npc / monster / summon），实时影响画布与友伤判定。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['disposition'],
      properties: {
        sceneId: { type: 'string', description: '可选场景 ID，默认当前活动场景。' },
        actorId: { type: 'string', description: '目标角色 ID（与 tokenId 二选一必填）。' },
        tokenId: { type: 'string', description: '目标棋子 ID（与 actorId 二选一必填）。独立实例（actorLink=false）仅更新该棋子实例的阵营。' },
        disposition: { type: 'string', enum: ACTOR_DISPOSITIONS, description: '目标阵营倾向：friendly（友方）/ neutral（中立）/ hostile（敌方）。' },
        actorType: { type: 'string', enum: ['pc', 'npc', 'monster', 'summon'], description: '可选，同时切换角色类型。' },
        narration: { type: 'string', description: '可选，写入聊天栏的剧情描述（如叛变、招安）。' },
      },
    },
  },
  {
    name: 'transition_scene_tokens',
    description: '原子化跨场景迁团：将整队 PC（及可选随行召唤物/动物伙伴）或指定角色迁移至目标场景的命名出生点并自动排布无重叠队形，完整继承 PC 核心状态、自定义资源与光环；重返旧图时自动复用同 actorId 棋子且完整保留旧图破坏、灌水、门状态与探索迷雾。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['targetSceneId'],
      properties: {
        targetSceneId: { type: 'string', description: '目标场景 ID（必填，可从 get_map_state.scenes 获取）。' },
        spawnPointId: { type: 'string', description: '可选，目标地图的命名出生点 ID（可从 get_map_state.spawnPoints 获取）。' },
        x: { type: 'number', description: '可选，兜底目标 X 坐标（仅在未传 spawnPointId 时使用）。' },
        y: { type: 'number', description: '可选，兜底目标 Y 坐标（仅在未传 spawnPointId 时使用）。' },
        elevationMeters: { type: 'number', description: '可选，兜底初始高程（米，支持负值）。' },
        scope: { type: 'string', enum: ['party', 'selected'], description: '迁移范围：party（整队，默认）或 selected（指定分队）。' },
        actorIds: { type: 'array', items: { type: 'string' }, description: 'scope="selected" 时指定迁移的角色 ID 列表。' },
        tokenIds: { type: 'array', items: { type: 'string' }, description: 'scope="selected" 时指定迁移的棋子 ID 列表。' },
        includeCompanions: { type: 'boolean', description: 'scope="party" 时是否自动携带随行召唤物/友方非链接随从，默认 true。' },
        formation: { type: 'string', enum: ['compact', 'spread'], description: '队形间距：compact（紧凑 ~1.5m）或 spread（散开 ~3.0m）；默认取出生点 defaultFormation。' },
        activateTargetScene: { type: 'boolean', description: '是否同步切换当前活动场景到目标场景，默认 true。' },
        endSourceCombat: { type: 'boolean', description: 'scope="party" 且源场景有进行中战斗时是否自动结束战斗，默认 true。' },
        tempBuffPolicy: { type: 'string', enum: ['keep', 'clear_encounter', 'advance_minutes'], description: '临时 Buff 处理策略：keep（默认保留）/ clear_encounter（清理单场/短时与残余光环）/ advance_minutes（按时间推进轮数）。' },
        travelMinutes: { type: 'number', description: 'PF1e 跨图不扣持续轮数。其他规则可按分钟推进。' },
        narration: { type: 'string', description: '可选，写入聊天栏的转场剧情描述。' },
      },
    },
  },
  {
    name: 'list_scene_portals',
    description: '只读列出当前（或指定）场景中指定楼层（或全部楼层）的所有传送门：包括静态声明传送门、双向楼梯自动派生的反向传送门、模板实例动态回程传送门、以及楼板击穿产生的动态垂直跳洞传送门。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sceneId: { type: 'string', description: '可选，指定查询的场景 ID，默认为当前活动场景。' },
        floorId: { type: 'string', description: '可选，仅列出该入口楼层的传送门；省略则列出全部楼层。' },
      },
    },
  },
  {
    name: 'use_portal',
    description: '使用统一传送门进行权威传送（支持同图跨楼层楼梯、破洞跳洞、跨场景迁团及民宅模板懒克隆/干净回收）。返回新坐标、新楼层、目标场景 ID、fallHeightMeters 与模板实例生命周期状态。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['portalId'],
      properties: {
        portalId: { type: 'string', description: '传送门 ID（可从 list_scene_portals 获取）。' },
        sceneId: { type: 'string', description: '可选，源场景 ID，默认为当前活动场景。' },
        tokenIds: { type: 'array', items: { type: 'string' }, description: '可选，指定传送的棋子 ID 列表；省略则默认当前楼层 PC 整队或最近 PC。' },
        includeCompanions: { type: 'boolean', description: '是否携带同楼层随行召唤物/友方非链接随从，默认 true。' },
        targetSceneId: { type: 'string', description: '可选，显式覆盖跨场景传送门的目标场景 ID。' },
        formation: { type: 'string', enum: ['compact', 'spread'], description: '跨场景迁团队形间距。' },
        tempBuffPolicy: { type: 'string', enum: ['keep', 'clear_encounter', 'advance_minutes'], description: '跨场景临时 Buff 策略，默认 keep。' },
        travelMinutes: { type: 'number', description: 'PF1e 跨图不扣持续轮数。其他规则可按分钟推进。' },
        narration: { type: 'string', description: '可选，写入聊天栏的过门/换层描述。' },
      },
    },
  },
  {
    name: 'manage_lights',
    description: '管理场景独立透明光源（放置/批量开关/更新/毁灭/修复/移除）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['place', 'toggle', 'update', 'destroy', 'repair', 'remove'] },
        sceneId: { type: 'string', description: '可选，目标场景 ID，默认当前活动场景。' },
        lightId: { type: 'string', description: '单个光源 ID。' },
        lightIds: { type: 'array', items: { type: 'string' }, description: '批量光源 ID 列表。' },
        x: { type: 'number', description: 'place 时光源 X 坐标。' },
        y: { type: 'number', description: 'place 时光源 Y 坐标。' },
        floorId: { type: 'string', description: '可选，楼层 ID，默认 L4-1。' },
        elevationMeters: { type: 'number', description: '可选，高度（米）。' },
        preset: { type: 'string', enum: ['weak', 'normal', 'strong', 'custom'] },
        radiusMeters: { type: 'number', description: '兼容旧版：自定义昏暗总半径（米）。' },
        brightRadiusMeters: { type: 'number', description: '自定义明亮半径（米）。' },
        dimRadiusMeters: { type: 'number', description: '自定义昏暗总半径（米，需 ≥ brightRadiusMeters）。' },
        brightCells: { type: 'number', description: '自定义明亮格数（1格=1.5m/5ft）。' },
        dimCells: { type: 'number', description: '自定义昏暗总格数（1格=1.5m/5ft，需 ≥ brightCells）。' },
        state: { type: 'string', enum: ['lit', 'extinguished', 'destroyed'],
          description: 'toggle 省略 state 时逐盏切换。指定 lit 或 extinguished 可统一开关。损毁和修复用 destroy 或 repair。' },
        color: { type: 'string', description: '可选十六进制色温，如 #ffcf7a。' },
      },
    },
  },
  {
    name: 'set_window_shutter',
    description: '打开或关闭指定场景中的完好窗板。',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['featureId', 'shuttered'],
      properties: { sceneId: { type: 'string' }, featureId: { type: 'string' }, shuttered: { type: 'boolean' } },
    },
  },
  {
    name: 'traverse_window',
    description: '控制同层、近处的棋子翻窗。完整窗板关闭时先用 set_window_shutter 开窗，破窗按破口处理。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['featureId', 'tokenId'],
      properties: {
        sceneId: { type: 'string', description: '可选，目标场景 ID，默认当前活动场景。' },
        featureId: { type: 'string', description: '窗户地物 ID（来自 get_map_state.windows）。' },
        tokenId: { type: 'string', description: '翻窗角色棋子 ID。' },
      },
    },
  },
  ];
}

export const MCP_TOOLS = buildToolList();

function toolJsonResult(data, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function spellPayload(args, scene) {
  const sceneId = scene.id;
  const id = key => asString(args[key], key, { maxLength: 160 });
  for (const key of ['terrainEnabled', 'refundResources', 'includeAllies']) {
    if (args[key] !== undefined && typeof args[key] !== 'boolean') throw fail(key + ' 必须是布尔值');
  }
  if (args.action === 'undo') return { sceneId, resolutionId: id('resolutionId'), refundResources: args.refundResources !== false };
  if (args.action !== undefined && !['cast', 'preview'].includes(args.action)) throw fail('无效的施法操作');
  const payload = { sceneId, casterTokenId: id('casterTokenId'), spellId: id('spellId'),
    resolutionId: args.resolutionId === undefined ? 'spell-' + randomUUID() : id('resolutionId') };
  for (const key of [...Object.keys(castingFields), ...Object.keys(spellTargetFields)]) if (args[key] !== undefined) payload[key] = args[key];
  for (const key of ['castingSourceId', 'preparedSlotId', 'energyType', 'effectChoice']) if (args[key] !== undefined) payload[key] = id(key);
  if (args.targetIds !== undefined) {
    if (!Array.isArray(args.targetIds) || !args.targetIds.length || args.targetIds.length > 64 || new Set(args.targetIds).size !== args.targetIds.length) {
      throw fail('targetIds 请指定 1 到 64 个不同的棋子。使用自动范围或自身时请省略此字段。', 'invalid_spell_target');
    }
    payload.targetIds = [...new Set(args.targetIds.map(v => asString(v, 'targetId', { maxLength: 160 })))];
  }
  if (args.targetPoint !== undefined) {
    const { x, y } = asObject(args.targetPoint, 'targetPoint');
    payload.targetPoint = { x: asFiniteNumber(x, 'x'), y: asFiniteNumber(y, 'y') };
  }
  if (args.headingDeg !== undefined) payload.headingDeg = asFiniteNumber(args.headingDeg, 'headingDeg');
  if (args.areaId !== undefined) payload.areaId = id('areaId');
  if (args.terrainEnabled !== undefined) payload.terrainEnabled = args.terrainEnabled;
  if (args.includeAllies !== undefined) payload.includeAllies = args.includeAllies;
  return payload;
}

function withCommittedResult(summary, committed, operationIndex = 0) {
  if (summary.tool === 'manage_lights' && summary.action === 'toggle' && !summary.state) {
    const states = committed.results?.[operationIndex]?.lightStates;
    if (!states?.length) return summary;
    const same = states.every(light => light.state === states[0].state);
    return { ...summary, lightStates: states, ...(same && { state: states[0].state }) };
  }
  if (summary.tool === 'next_turn') {
    const advanced = committed.results?.[operationIndex];
    return advanced?.action === 'combat.advance' ? { ...summary, expiredCount: advanced.expiredCount,
      round: advanced.round, turnIndex: advanced.turnIndex } : summary;
  }
  const result = summary.resolutionId && committed.results?.find(r => r.resolutionId === summary.resolutionId);
  if (['cast_spell','combat_maneuver','group_check'].includes(summary.tool)) return { ...summary, ...result };
  return result ? { ...summary, damageAmount: result.amount,
    ...(result.targetIds.length ? { affectedTokenIds: result.targetIds } : {}),
    appliedStatuses: summary.appliedStatuses.filter(s => result.targetIds.includes(s.tokenId)),
  } : summary;
}

export function createMcpRuntime({
  getWorld,
  getEncounterUsers = () => [],
  getPartyUsers = () => [],
  getAudienceState = null,
  getUndoMove = () => null,
  getMapForScene,
  getMapById = null,
  commitOperations,
  getRuleset = () => null,
  compendiumStore = null,
  validateTokenMovePath = null,
  audioPackStore = null,
  onAudioSync = null,
  onPushHandout = null,
  onPingMap = null,
  readOnly = false,
  appVersion = '3.8.2',
}) {
  const isReadOnly = readOnly === true;
  const schema = getRuleset()?.catalogue?.tools;
  const selectedTools = schema ? buildToolList(schema) : MCP_TOOLS;
  const exposedTools = isReadOnly
    ? selectedTools.filter(tool => READONLY_TOOL_SET.has(tool.name)).map(readOnlyTool)
    : selectedTools;
  function worldRule(world) {
    const active = getRuleset();
    if (active && (!world?.ruleset?.id || active.id === world.ruleset.id)) return active;
    return rulesetRegistry.get(world?.ruleset?.id || 'infinite-horror', world?.ruleset?.version);
  }
  let fallbackCompendiumStore = null;
  const activeHandouts = [];
  function resolveCompendiumStore() {
    if (compendiumStore) return compendiumStore;
    if (!fallbackCompendiumStore) fallbackCompendiumStore = new CompendiumStore();
    return fallbackCompendiumStore;
  }
  function resolveCompendiumRulesetId(explicitRulesetId, state) {
    const explicit = explicitRulesetId ? asString(explicitRulesetId, 'rulesetId', { required: false, maxLength: 64 }) : '';
    if (explicit) return explicit;
    const fromWorld = state?.preferences?.worldV2?.ruleset?.id;
    if (typeof fromWorld === 'string' && fromWorld.trim()) return fromWorld.trim();
    const fromRuleset = typeof getRuleset === 'function' ? getRuleset()?.id : '';
    if (typeof fromRuleset === 'string' && fromRuleset.trim()) return fromRuleset.trim();
    throw fail('无法确定当前规则集，请传入 rulesetId 或先初始化世界', 'missing_ruleset_id');
  }

  function compileSingleAction(state, toolName, rawArgs, draftState = null) {
    const args = asObject(rawArgs || {}, `${toolName}.arguments`);
    const scene = findScene(state, args.sceneId, draftState, ACTIVE_SCENE_TOOLS.has(toolName));
    const map = getMapForScene(scene) || { width: 1000, height: 1000, metersPerUnit: 1, features: [] };
    const scale = Number(map?.metersPerUnit) > 0 ? Number(map.metersPerUnit) : 1;
    const ops = [];
    let summary = {};

    if (toolName === 'combat_maneuver') {
      const action = args.action ?? 'resolve';
      if (!['resolve','undo'].includes(action)) throw fail('请指定 resolve 或 undo');
      const id = field => asString(args[field], field, { maxLength:160 });
      const resolutionId = action === 'resolve' && args.resolutionId === undefined ? 'maneuver-' + randomUUID() : id('resolutionId');
      const payload = { sceneId:scene.id, action, resolutionId };
      if (action === 'resolve') {
        if (!['trip','bull-rush','grapple','disarm','overrun','dirty-trick','sunder','drag','reposition','steal'].includes(args.maneuver))
          throw fail('战技无效');
        Object.assign(payload,{ maneuver:args.maneuver, casterTokenId:id('casterTokenId'), targetTokenId:id('targetTokenId') });
        if (payload.casterTokenId === payload.targetTokenId) throw fail('请选择另一个棋子');
      }
      return { ops:[{ type:'scene.maneuver', payload }], summary:{ tool:toolName, ...payload } };
    }
    if (toolName === 'cast_spell') {
      if (args.action === 'preview' || args.previewId !== undefined) throw fail('法术预览与带 previewId 的施放须单独调用');
      if (['learn','prepare','unprepare'].includes(args.action)) {
        const id = key => asString(args[key], key, { maxLength: 160 });
        const operation = { type: 'casting.' + args.action, castingSourceId: id('castingSourceId') };
        if (args.action === 'unprepare') operation.preparedSlotId = id('preparedSlotId');
        else operation.spellId = id('spellId');
        if (args.action === 'prepare') for (const key of Object.keys(castingFields)) if (args[key] !== undefined) operation[key] = args[key];
        if (args.action === 'prepare' && args.poolId !== undefined) operation.poolId = id('poolId');
        const payload = { sceneId: scene.id, tokenId: id('casterTokenId'), operation };
        return { ops: [{ type: 'actor.runtime.perform', payload }],
          summary: { tool: toolName, sceneId: scene.id, tokenId: payload.tokenId, action: operation.type } };
      }
      const payload = spellPayload(args, scene);
      const type = args.action === 'undo' ? 'scene.spell.undo' : 'scene.spell.cast';
      return { ops: [{ type, payload }], summary: { tool: toolName, sceneId: scene.id, resolutionId: payload.resolutionId, action: type } };
    }
    if (toolName === 'manage_party') {
      const { action } = args;
      if (!['assign','return','disband'].includes(action)) throw fail('list 应独立调用');
      const payload = { action, sceneId: scene.id };
      if (action !== 'disband') payload.groupId = asString(args.groupId, 'groupId', { maxLength: 160 });
      if (action === 'assign') {
        payload.targetSceneId = asString(args.targetSceneId, 'targetSceneId', { maxLength: 160 });
        if (args.name) payload.name = asString(args.name, 'name', { maxLength: 60 });
        if (args.spawnPointId) payload.spawnPointId = asString(args.spawnPointId, 'spawnPointId', { maxLength: 160 });
        for (const key of ['userIds','tokenIds']) {
          if (key === 'tokenIds' && args[key] == null) continue;
          if (!Array.isArray(args[key]) || args[key].length > 64 || (key === 'userIds' && !args[key].length)) throw fail(key + ' 无效');
          payload[key] = args[key].map(id => asString(id, key, { maxLength: 160 }));
        }
      }
      return { ops: [{ type: 'scene.party', payload }], summary: { tool: toolName, ...payload } };
    }
    if (toolName === 'manage_trigger') {
      const action = asString(args.action, 'action');
      const sceneId = String(scene.id);
      const payload = { sceneId, action };
      if (action === 'upsert') {
        const definition = asObject(args.trigger, 'trigger');
        const id = asString(definition.id, 'trigger.id', { maxLength: 160 });
        if (args.triggerId != null && args.triggerId !== id) throw fail('trigger.id 与 triggerId 不一致');
        if (Object.hasOwn(definition, 'fired')) throw fail('触发记录由服务器维护，请使用 reset 重置');
        const name = asString(definition.name, 'trigger.name', { maxLength: 60 });
        const rect = asObject(definition.rect, 'trigger.rect');
        for (const key of ['x1', 'y1', 'x2', 'y2']) asFiniteNumber(rect[key], 'trigger.rect.' + key);
        if (!['once', 'token', 'party', 'repeat'].includes(definition.mode)) throw fail('无效的 trigger.mode');
        if (definition.enabled !== undefined && typeof definition.enabled !== 'boolean') throw fail('trigger.enabled 必须是布尔值');
        if (!Array.isArray(definition.effects) || !definition.effects.length || definition.effects.length > 8 || definition.effects.some(effect =>
          !['damage', 'door', 'handout', 'sound', 'reveal'].includes(effect?.type))) throw fail('无效的 trigger.effects');
        payload.trigger = { id, name, rect, mode: definition.mode, enabled: definition.enabled !== false, effects: definition.effects };
      } else if (action === 'delete' || action === 'reset') {
        payload.triggerId = asString(args.triggerId, 'triggerId', { maxLength: 160 });
      } else throw fail('写入只支持 upsert、delete、reset，查询请单独调用 list 或 get');
      ops.push({ type: 'scene.trigger', payload });
      return { ops, summary: { tool: toolName, sceneId, action, triggerId: payload.triggerId ?? payload.trigger.id } };
    }
    if (toolName === 'set_party_movement_locked') {
      if (typeof args.locked !== 'boolean') throw fail('locked 必须是布尔值');
      const sceneId = String(scene.id);
      ops.push({ type: 'scene.settings.patch', payload: { sceneId, patch: { partyMovementLocked: args.locked } } });
      return { ops, summary: { tool: toolName, sceneId, locked: args.locked } };
    }
    if (toolName === 'undo_move') {
      const tokenId = asString(args.tokenId, 'tokenId');
      const moveId = asString(args.moveId, 'moveId');
      const receipt = getUndoMove();
      if (!receipt || receipt.sceneId !== scene.id || receipt.tokenId !== tokenId || receipt.moveId !== moveId) {
        throw fail('本次路线不可撤销或已失效', 'move_undo_unavailable');
      }
      ops.push({ type: 'token.undoMove', payload: { sceneId: String(scene.id), tokenId, moveId } });
      return { ops, summary: { tool: toolName, tokenId, moveId } };
    }
    if (toolName === 'group_check') {
      if (!Array.isArray(args.tokenIds) || !args.tokenIds.length || args.tokenIds.length > 32) throw fail('需指定 1 至 32 个棋子');
      const tokenIds = args.tokenIds.map(id => asString(id, 'tokenIds[]'));
      if (new Set(tokenIds).size !== tokenIds.length) throw fail('棋子不能重复');
      const dc = args.dc == null ? null : asFiniteNumber(args.dc, 'dc');
      if (args.fear !== undefined && typeof args.fear !== 'boolean') throw fail('fear 须为布尔值');
      const formula = args.formula == null ? '' : asString(args.formula, 'formula', { maxLength: 256 });
      const check = args.check == null ? '' : asString(args.check, 'check', { maxLength: 128 });
      if (Boolean(formula) === Boolean(check)) throw fail('请填写一项检定名称或一个骰式');
      const resolutionId = 'check-' + randomUUID();
      ops.push({ type: 'scene.groupCheck', payload: { sceneId: scene.id, tokenIds, resolutionId, check, formula, dc, fear: args.fear === true } });
      return { ops, summary: { tool: toolName, resolutionId } };
    }

    if (toolName === 'move_token') {
      const tokenId = asString(args.tokenId, 'tokenId');
      const token = findToken(scene, tokenId, draftState);
      const origin = tokenPosition(token, map) || { x: 0, y: 0, elevationMeters: 0 };
      const movementMode = MOVE_MODES.includes(args.movementMode) ? args.movementMode : 'walk';
      const useReposition = args.reposition === true || movementMode === 'teleport' || movementMode === 'forced';

      let finalPos;
      if (Array.isArray(args.waypoints) && args.waypoints.length > 0 && !useReposition) {
        const waypoints = args.waypoints.map((pt, idx) => ({
          x: asFiniteNumber(Number(pt?.x), `waypoints[${idx}].x`),
          y: asFiniteNumber(Number(pt?.y), `waypoints[${idx}].y`),
          ...(pt?.elevationMeters !== undefined
            ? { elevationMeters: asFiniteNumber(Number(pt.elevationMeters), `waypoints[${idx}].elevationMeters`) }
            : {}),
        }));
        const dest = waypoints.at(-1);
        finalPos = { x: dest.x, y: dest.y, elevationMeters: dest.elevationMeters ?? origin.elevationMeters };
        ops.push({
          type: 'token.movePath',
          payload: {
            sceneId: String(scene.id),
            tokenId,
            tokenIds: [tokenId],
            expectedOrigins: { [tokenId]: { x: origin.x, y: origin.y, elevationMeters: origin.elevationMeters,
              ...(token.floorId ? { floorId: token.floorId } : {}) } },
            waypoints,
            method: 'drag',
            movementMode,
          },
        });
        summary = {
          tool: 'move_token',
          tokenId,
          name: token.name || tokenId,
          from: origin,
          to: finalPos,
          movementMode,
          waypointsCount: waypoints.length,
        };
      } else {
        const x = asFiniteNumber(Number(args.x), 'x');
        const y = asFiniteNumber(Number(args.y), 'y');
        const elevationMeters = args.elevationMeters !== undefined
          ? asFiniteNumber(Number(args.elevationMeters), 'elevationMeters')
          : origin.elevationMeters;
        finalPos = { x, y, elevationMeters };
        ops.push({
          type: useReposition ? 'token.reposition' : 'token.move',
          payload: {
            sceneId: String(scene.id),
            tokenId,
            placement: 'map',
            x,
            y,
            elevationMeters,
            movementMode,
          },
        });
        const distMeters = Number((Math.hypot(x - origin.x, y - origin.y) * scale).toFixed(2));
        summary = {
          tool: 'move_token',
          tokenId,
          name: token.name || tokenId,
          from: origin,
          to: finalPos,
          distanceMeters: distMeters,
          movementMode,
          reposition: useReposition,
        };
      }
      if (!useReposition && movementMode === 'walk' && typeof validateTokenMovePath === 'function'
          && (map.gridSnap === 'cell' || map.floors?.length > 1 || draftSceneEvents(scene, draftState).some(e => e.destructionTier === 'L0'))) {
        const op = ops.at(-1);
        const validation = validateTokenMovePath({ state, world: activeWorldV2(state),
          scene: { ...scene, tokens: sceneTokensWithDraft(scene, draftState), sceneEvents: draftSceneEvents(scene, draftState) },
          token, origin, waypoints: op.payload.waypoints || [finalPos],
          ...(op.type === 'token.move' ? { destination: op.payload } : {}), operationType: op.type, movementMode, checkLanding: true });
        if (validation?.valid === false && validation.code === 'movement_grid_misaligned') throw fail(validation.reason,validation.code);
        const landing = validation?.supportedRoute?.at(-1);
        if (landing) Object.assign(finalPos, landing);
        else if (token.floorId && draftState?.movedTokensByScene?.get(String(scene.id))?.has(tokenId)) finalPos.floorId = token.floorId;
      }
      if (draftState?.movedTokensByScene) {
        const sid = String(scene.id);
        if (!draftState.movedTokensByScene.has(sid)) draftState.movedTokensByScene.set(sid, new Map());
        draftState.movedTokensByScene.get(sid).set(String(tokenId), finalPos);
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      return { ops, summary };
    }

    if (toolName === 'cast_area_attack') {
      if (args.environment !== undefined || args.shape === 'environment' || args.previewId !== undefined)
        throw fail('环境编辑必须独立预览、提交。');
      const currentAreas = draftSceneAttackAreas(scene, draftState);
      const currentSceneEvents = draftSceneEvents(scene, draftState);
      const { area } = resolveAreaSpec(state, scene, map, args, currentAreas.length, draftState);
      const casterTokenId = args.casterTokenId || args.anchorTokenId || null;
      const includeAllies = typeof args.includeAllies === 'boolean' ? args.includeAllies : true;
      const includeSelf = args.includeSelf === true;
      const {
        hits, preview, snapshot,
        includeAllies: resolvedIncludeAllies,
        includeSelf: resolvedIncludeSelf,
        excludedAllyTokenIds,
      } = findTokensInArea(state, scene, map, area, {
        excludeTokenIds: args.excludeTokenIds,
        casterTokenId,
        includeAllies,
        includeSelf,
        draftState,
      });
      const nextAreas = [...currentAreas, area];

      if (args.damageAmount !== undefined && args.damageFormula !== undefined) throw fail('固定伤害和伤害骰式只能选一种');
      if (args.damageAmount !== undefined && (!Number.isSafeInteger(args.damageAmount) || args.damageAmount < 0)) throw fail('伤害须为非负整数');
      const damageFormula = args.damageFormula === undefined ? null : asString(args.damageFormula, 'damageFormula', { maxLength: 256 });
      const targetIds = Array.isArray(args.targetTokenIds)
        ? [...new Set(args.targetTokenIds.map(String))]
        : hits.map(item => item.tokenId);
      if (targetIds.some(id => !hits.some(hit => hit.tokenId === id))) throw fail('只允许选择已命中的目标');
      const damageSpec = normalizeDamageType(args.damageType);
      const effectiveDestructionMode = area.destructionEnabled ? area.destructionMode || 'progressive' : 'none';
      const requestedEnvDamageType = area.damageType;
      const sid = String(scene.id);
      const event = preview.event;
      const floorSlabHits = event?.floorSlabHits || [];
      const fallenTokens = preview.fallenTokens;
      const affectedFloors = [...new Set([event?.sourceFloorId,
        ...floorSlabHits.flatMap(h => [h.floorId, h.createsDropTo]),
        ...(event?.roofBreaches || []).flatMap(h => [h.floorId, h.belowFloorId])].filter(Boolean))];
      const rubbleFeatureIds = (event?.layerOps || []).filter(op => !op.skipped && ['L3','L1'].includes(op.toTier) && op.featureId).map(op => op.featureId);
      ops.push({ type: 'scene.content.replace', payload: { sceneId: sid, expectedActiveSceneId: sid,
        expectedAttackAreas: currentAreas, attackAreas: nextAreas } });

      // Build a custom definition once. The same resolution owns every HP, status and terrain delta.
      let status = null;
      if (args.applyStatus && targetIds.length) {
        const built = buildBuffOperations(state, scene, { ...args.applyStatus, tokenId: targetIds[0] }, draftState, getRuleset());
        const { statusId, stacks, note } = built.ops.pop().payload;
        ops.push(...built.ops);
        const rounds = Number(args.applyStatus.remainingRounds);
        status = { statusId, stacks, ...(note ? { note } : {}),
          ...(rounds > 0 ? { duration: { unit: 'rounds', value: rounds } } : {}) };
      }
      const affected = damageFormula || args.damageAmount > 0 || status ? targetIds : [];
      const resolutionId = (affected.length || event) ? 'area-' + randomUUID() : null;
      if (resolutionId) ops.push({ type: 'scene.area.resolve', payload: { sceneId: sid, areaId: area.id,
        guard: preview.guard, floorId: area.sourceFloorId, resolutionId, targetIds: affected, woundType: damageSpec.canonical,
        formula: damageFormula || String(args.damageAmount || 0), status } });
      if (draftState) {
        draftState.attackAreasByScene.set(sid, nextAreas);
        if (event) draftState.sceneEventsByScene.set(sid, [...currentSceneEvents, event]);
        for (const fall of fallenTokens) {
          if (!draftState.movedTokensByScene.has(sid)) draftState.movedTokensByScene.set(sid, new Map());
          const { x, y } = snapshot.tokens.find(t => t.id === fall.tokenId);
          draftState.movedTokensByScene.get(sid).set(fall.tokenId, { x, y, floorId: fall.toFloorId, elevationMeters: fall.targetElevationMeters });
        }
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'damage', text: asString(args.narration, 'narration') } });
      }

      summary = {
        tool: 'cast_area_attack',
        areaId: area.id,
        name: area.name,
        shape: area.shape,
        origin: area.origin,
        headingDeg: area.headingDeg,
        includeAllies: resolvedIncludeAllies,
        includeSelf: resolvedIncludeSelf,
        excludedAllyTokenIds,
        hitTargets: hits,
        affectedTokenIds: targetIds,
        resolutionId, damageFormula, damageAmount: args.damageAmount ?? null,
        ...(damageFormula || args.damageAmount > 0
          ? { damageType: damageSpec.canonical, ...(damageSpec.requested ? { requestedDamageType: damageSpec.requested } : {}) }
          : {}),
        appliedStatuses: status ? targetIds.map(tokenId => ({ tokenId, statusId: status.statusId })) : [],
        destructionApplied: Boolean(event),
        destructionMode: effectiveDestructionMode,
        ...(requestedEnvDamageType ? { environmentDamageType: requestedEnvDamageType } : {}),
        ...(affectedFloors.length ? { affectedFloors } : {}),
        ...(rubbleFeatureIds.length ? { rubbleFeatureIds } : {}),
        craterCreated: Boolean(event?.craterPolygon && event.destructionTier !== 'L1'),
        ...(event?.destructionTier ? { destructionTier: event.destructionTier } : {}),
        ...(floorSlabHits.length ? { floorSlabHits } : {}),
        ...(fallenTokens.length ? { fallenTokens } : {}),
      };
      return { ops, summary };
    }

    if (toolName === 'clear_area_attacks') {
      if (args.undoResolutionId) {
        if (args.areaId) throw fail('撤销战报时请勿同时指定 areaId');
        const resolutionId = asString(args.undoResolutionId, 'undoResolutionId');
        ops.push({ type: 'scene.area.undo', payload: { sceneId: scene.id, resolutionId } });
        return { ops, summary: { tool: toolName, undoneResolutionId: resolutionId } };
      }
      const currentAreas = draftSceneAttackAreas(scene, draftState);
      const areaId = args.areaId ? asString(args.areaId, 'areaId') : null;
      const nextAreas = areaId ? currentAreas.filter(item => String(item.id) !== areaId) : [];
      const removedCount = currentAreas.length - nextAreas.length;
      ops.push({
        type: 'scene.content.replace',
        payload: {
          sceneId: String(scene.id),
          expectedActiveSceneId: String(scene.id),
          expectedAttackAreas: structuredClone(currentAreas),
          attackAreas: nextAreas,
        },
      });
      if (draftState) draftState.attackAreasByScene.set(String(scene.id), nextAreas);
      summary = { tool: 'clear_area_attacks', removedCount, remainingCount: nextAreas.length };
      return { ops, summary };
    }

    if (toolName === 'add_buff') {
      const built = buildBuffOperations(state, scene, args, draftState, getRuleset());
      ops.push(...built.ops);
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'add_buff',
        scope: built.target.scope,
        targetId: built.target.targetId,
        statusId: built.statusId,
        stacks: built.stacks,
      };
      return { ops, summary };
    }

    if (toolName === 'update_buff') {
      const target = resolveBuffTarget(state, scene, args, draftState);
      const statusId = asString(args.statusId, 'statusId');
      if (args.enabled !== undefined && typeof args.enabled !== 'boolean') throw fail('enabled 必须为布尔值', 'invalid_arguments');
      const patch = {
        ...(args.stacks !== undefined ? { stacks: Math.round(asFiniteNumber(Number(args.stacks), 'stacks', { min: 1, max: 99 })) } : {}),
        ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
        ...buffTiming(args),
        ...(args.note !== undefined ? { note: asString(args.note, 'note', { required: false, maxLength: 1000 }) } : {}),
      };
      if (!Object.keys(patch).length) throw fail('请指定层数、开关、剩余轮数或备注', 'invalid_arguments');
      ops.push({ type: 'status.setStacks', payload: { scope: target.scope, targetId: target.targetId, statusId, ...patch } });
      summary = { tool: 'update_buff', scope: target.scope, targetId: target.targetId, statusId, ...patch };
      return { ops, summary };
    }

    if (toolName === 'remove_buff') {
      const target = resolveBuffTarget(state, scene, args, draftState);
      const statusId = asString(args.statusId, 'statusId');
      ops.push({
        type: 'status.remove',
        payload: {
          scope: target.scope,
          targetId: target.targetId,
          statusId,
        },
      });
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = { tool: 'remove_buff', scope: target.scope, targetId: target.targetId, statusId };
      return { ops, summary };
    }

    if (toolName === 'apply_hp_change') {
      if (!Array.isArray(args.tokenIds) || !args.tokenIds.length) throw fail('tokenIds 不能为空');
      const mode = ['damage', 'heal', 'tempHp', 'nonlethal'].includes(args.mode) ? args.mode : null;
      if (!mode) throw fail('mode 必须是 damage、heal、tempHp 或 nonlethal');
      const tempHpMode = args.tempHpMode === 'set' ? 'set' : 'add';
      const minAmount = mode === 'tempHp' && tempHpMode === 'set' ? 0 : 0.0001;
      const amount = asFiniteNumber(Number(args.amount), 'amount', { min: minAmount });
      const damageSpec = normalizeDamageType(args.damageType);

      let operationType = 'health.damage';
      let buildOp = () => ({ type: 'health.damage', amount, damageType: damageSpec.canonical });
      let effectiveDamageType = damageSpec.canonical;
      let chatEvent = 'damage';

      if (mode === 'heal') {
        operationType = 'health.healing';
        buildOp = () => ({ type: 'health.healing', amount, damageType: damageSpec.canonical });
        chatEvent = 'healing';
      } else if (mode === 'nonlethal') {
        operationType = 'health.damage';
        effectiveDamageType = 'nonlethal';
        buildOp = () => ({ type: 'health.damage', amount, damageType: 'nonlethal' });
        chatEvent = 'damage';
      } else if (mode === 'tempHp') {
        effectiveDamageType = 'temp';
        chatEvent = 'healing';
        if (tempHpMode === 'set') {
          operationType = 'health.runtime';
          buildOp = () => ({ type: 'health.runtime', operation: { type: 'set-temp', value: Math.max(0, Math.trunc(amount)) } });
        } else {
          operationType = 'health.healing';
          buildOp = () => ({ type: 'health.healing', amount, damageType: 'temp' });
        }
      }

      const targets = args.tokenIds.map(tid => {
        const token = findToken(scene, tid, draftState);
        return String(token.id);
      });
      for (const tid of targets) {
        ops.push({
          type: 'actor.runtime.perform',
          payload: {
            sceneId: String(scene.id),
            tokenId: tid,
            operation: buildOp(),
          },
        });
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: chatEvent, text: asString(args.narration, 'narration'), data: { tokenIds: args.tokenIds } } });
      }
      summary = {
        tool: 'apply_hp_change',
        mode,
        operationType,
        amount,
        damageType: effectiveDamageType,
        ...(mode === 'tempHp' ? { tempHpMode } : {}),
        ...(damageSpec.requested ? { requestedDamageType: damageSpec.requested } : {}),
        tokenIds: targets,
      };
      return { ops, summary };
    }

    if (toolName === 'start_combat') {
      const worldV2 = activeWorldV2(state);
      let entries = [];
      if (Array.isArray(args.combatants) && args.combatants.length > 0) {
        entries = args.combatants.map((item, idx) => {
          const obj = asObject(item, `combatants[${idx}]`);
          const tokenId = asString(obj.tokenId, `combatants[${idx}].tokenId`);
          const token = findToken(scene, tokenId, draftState);
          const initiative = obj.initiative !== undefined
            ? asFiniteNumber(Number(obj.initiative), `combatants[${idx}].initiative`)
            : 10;
          return { token, initiative, idx };
        });
      } else if (Array.isArray(args.tokenIds) && args.tokenIds.length > 0) {
        entries = args.tokenIds.map((tid, idx) => ({
          token: findToken(scene, asString(tid, `tokenIds[${idx}]`), draftState),
          initiative: 10,
          idx,
        }));
      } else {
        const allSceneTokens = sceneTokensWithDraft(scene, draftState);
        entries = allSceneTokens.map((token, idx) => ({ token, initiative: 10, idx }));
      }
      if (!entries.length) throw fail('当前场景没有可参战的棋子，无法开启战斗', 'combat_empty');
      entries.sort((a, b) => (b.initiative - a.initiative) || (a.idx - b.idx));
      const combatants = entries.map((entry, order) => ({
        id: `combatant-${randomUUID().slice(0, 8)}`,
        tokenId: String(entry.token.id),
        actorId: entry.token.actorId ? String(entry.token.actorId) : null,
        initiative: entry.initiative,
        order,
      }));
      const combat = {
        id: `combat-${randomUUID().slice(0, 8)}`,
        state: 'active',
        round: 1,
        turnIndex: 0,
        combatants,
        turnOrigin: null,
      };
      ops.push({
        type: 'combat.replace',
        payload: { combatSystem: { schemaVersion: 2, combat } },
      });
      if (draftState) draftState.combat = structuredClone(combat);
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'start_combat',
        combat: formatCombatSummary(combat, { ...scene, tokens: sceneTokensWithDraft(scene, draftState) }, worldV2),
      };
      return { ops, summary };
    }

    if (toolName === 'next_turn') {
      const worldV2 = activeWorldV2(state);
      const currentCombat = draftState ? draftState.combat : (state?.preferences?.combatSystem?.combat || null);
      if (!currentCombat || currentCombat.state !== 'active' || !Array.isArray(currentCombat.combatants) || !currentCombat.combatants.length) {
        throw fail('当前没有进行中的战斗，请先调用 start_combat', 'combat_not_active');
      }
      let nextTurnIndex = (Number(currentCombat.turnIndex) || 0) + 1;
      let nextRound = Number(currentCombat.round) || 1;
      if (nextTurnIndex >= currentCombat.combatants.length) {
        nextTurnIndex = 0;
        nextRound += 1;
      }
      const nextCombat = { ...currentCombat, round: nextRound, turnIndex: nextTurnIndex };
      ops.push({ type: 'combat.advance', payload: {} });
      if (draftState) draftState.combat = structuredClone(nextCombat);
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'next_turn',
        combat: formatCombatSummary(nextCombat, { ...scene, tokens: sceneTokensWithDraft(scene, draftState) }, worldV2),
      };
      return { ops, summary };
    }

    if (toolName === 'end_combat') {
      ops.push({
        type: 'combat.replace',
        payload: { combatSystem: { schemaVersion: 2, combat: null } },
      });
      if (draftState) draftState.combat = null;
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = { tool: 'end_combat', active: false };
      return { ops, summary };
    }

    if (toolName === 'spawn_token') {
      if (args.encounter !== undefined || args.preview !== undefined || args.ownerTokenId || args.affiliationType || args.controllerPlayerId) {
        throw fail('图鉴批量放置请单独调用 spawn_token 并提供 encounter 数组');
      }
      const worldV2 = activeWorldV2(state);
      const x = asFiniteNumber(Number(args.x), 'x');
      const y = asFiniteNumber(Number(args.y), 'y');
      const elevationMeters = args.elevationMeters !== undefined
        ? asFiniteNumber(Number(args.elevationMeters), 'elevationMeters')
        : 0;
      const requestedActorId = args.actorId ? asString(args.actorId, 'actorId', { maxLength: 120 }) : null;
      let actor = requestedActorId ? findActor(worldV2, requestedActorId, draftState) : null;
      let createdActor = false;
      if (!actor) {
        const actorId = requestedActorId || `actor-${randomUUID().slice(0, 8)}`;
        const actorName = asString(args.name || '召唤单位', 'name', { maxLength: 80 });
        const actorType = ACTOR_TYPES.includes(args.actorType) ? args.actorType : 'summon';
        const explicitDisp = args.disposition !== undefined ? parseExplicitDisposition(args.disposition) : null;
        if (args.disposition !== undefined && !explicitDisp) {
          throw fail(`disposition 必须是 ${ACTOR_DISPOSITIONS.join(' / ')}`);
        }
        const actorDisposition = explicitDisp || defaultDispositionForActorType(actorType);
        const maxHp = args.maxHp !== undefined
          ? Math.max(1, Math.floor(asFiniteNumber(Number(args.maxHp), 'maxHp', { min: 1, max: 99999 })))
          : 20;
        const currentHp = args.currentHp !== undefined
          ? Math.floor(asFiniteNumber(Number(args.currentHp), 'currentHp', { min: 0, max: maxHp }))
          : maxHp;
        const formId = `form-${randomUUID().slice(0, 8)}`;
        const color = actorType === 'pc' ? '#3d9b63' : actorType === 'monster' ? '#b94143' : '#3f70c5';
        const rules = worldRule(worldV2);
        actor = {
          id: actorId,
          name: actorName,
          type: actorType,
          disposition: actorDisposition,
          prototypeToken: {
            color,
            diameterMeters: 1,
            showName: true,
          },
          system: rules?.catalogue?.tools?.createSystem?.({ formId, maxHp, currentHp, color, actorName })
            ?? { health: { current: currentHp, max: maxHp } },
          effects: [],
        };
        ops.push({ type: 'actor.upsert', payload: { actor } });
        createdActor = true;
        if (draftState) draftState.spawnedActors.push(actor);
      }
      const tokenId = args.tokenId ? asString(args.tokenId, 'tokenId', { maxLength: 120 }) : `tok-${randomUUID().slice(0, 8)}`;
      const tokenName = args.name ? asString(args.name, 'name', { maxLength: 80 }) : (actor.name || '新棋子');
      const actorLink = typeof args.actorLink === 'boolean' ? args.actorLink : actor.type === 'pc';
      const explicitTokenDisp = args.disposition !== undefined ? parseExplicitDisposition(args.disposition) : null;
      if (args.disposition !== undefined && !explicitTokenDisp) {
        throw fail(`disposition 必须是 ${ACTOR_DISPOSITIONS.join(' / ')}`);
      }
      const tokenDisposition = explicitTokenDisp || resolveActorDisposition(actor);
      const token = {
        id: tokenId,
        actorId: String(actor.id),
        name: tokenName,
        disposition: tokenDisposition,
        placement: 'map',
        x,
        y,
        elevationMeters,
        actorLink,
        effects: [],
      };
      ops.push({
        type: 'token.create',
        payload: { sceneId: String(scene.id), token },
      });
      if (draftState) {
        draftState.spawnedTokens.push({ sceneId: String(scene.id), token });
        draftState.removedTokenIdsByScene.get(String(scene.id))?.delete(String(tokenId));
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'spawn_token',
        sceneId: String(scene.id),
        tokenId,
        actorId: String(actor.id),
        name: tokenName,
        actorType: actor.type,
        disposition: tokenDisposition,
        createdActor,
        health: extractHealthSummary(actor, token),
        position: { x, y, elevationMeters },
      };
      return { ops, summary };
    }

    if (toolName === 'remove_token') {
      const tokenId = asString(args.tokenId, 'tokenId');
      const token = findToken(scene, tokenId, draftState);
      ops.push({
        type: 'token.delete',
        payload: { sceneId: String(scene.id), tokenId: String(token.id) },
      });
      if (draftState?.removedTokenIdsByScene) {
        const sid = String(scene.id);
        if (!draftState.removedTokenIdsByScene.has(sid)) draftState.removedTokenIdsByScene.set(sid, new Set());
        draftState.removedTokenIdsByScene.get(sid).add(String(token.id));
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'remove_token',
        sceneId: String(scene.id),
        tokenId: String(token.id),
        name: token.name || String(token.id),
      };
      return { ops, summary };
    }

    if (toolName === 'set_actor_disposition') {
      const worldV2 = activeWorldV2(state);
      const nextDisp = parseExplicitDisposition(args.disposition);
      if (!nextDisp) {
        throw fail(`disposition 必须是 ${ACTOR_DISPOSITIONS.join(' / ')}`);
      }
      const nextActorType = args.actorType !== undefined ? asString(args.actorType, 'actorType', { maxLength: 32 }) : null;
      if (nextActorType !== null && !['pc', 'npc', 'monster', 'summon'].includes(nextActorType)) {
        throw fail('actorType 必须是 pc / npc / monster / summon');
      }
      let token = null;
      let actor = null;
      if (args.tokenId) {
        token = findToken(scene, asString(args.tokenId, 'tokenId', { maxLength: 160 }), draftState);
        actor = findActor(worldV2, token.actorId, draftState);
        if (!actor) throw fail(`棋子 ${token.id} 关联的角色不存在`, 'actor_not_found');
      } else if (args.actorId) {
        const requestedActorId = asString(args.actorId, 'actorId', { maxLength: 160 });
        actor = findActor(worldV2, requestedActorId, draftState);
        if (!actor) throw fail(`找不到角色：${requestedActorId}`, 'actor_not_found');
      } else {
        throw fail('请提供 actorId 或 tokenId（二选一必填）');
      }

      const typeChanged = nextActorType !== null && nextActorType !== actor.type;
      const isUnlinkedToken = Boolean(token && token.actorLink === false);

      if (typeChanged) {
        if (['monster', 'npc', 'summon'].includes(nextActorType)) {
          ops.push({
            type: 'actor.instances.detach',
            payload: {
              actorId: String(actor.id),
              actorType: nextActorType,
              expectedType: actor.type,
              ...(isUnlinkedToken ? {} : { disposition: nextDisp }),
            },
          });
        } else {
          ops.push({
            type: 'actor.metadata.update',
            payload: {
              actorId: String(actor.id),
              changes: isUnlinkedToken ? { type: nextActorType } : { type: nextActorType, disposition: nextDisp },
              expected: isUnlinkedToken
                ? { type: actor.type }
                : { type: actor.type, disposition: actor.disposition ?? '' },
            },
          });
        }
      } else if (!isUnlinkedToken) {
        ops.push({
          type: 'actor.metadata.update',
          payload: {
            actorId: String(actor.id),
            changes: { disposition: nextDisp },
            expected: { disposition: actor.disposition ?? '' },
          },
        });
      }

      if (token) {
        ops.push({
          type: 'token.upsert',
          payload: {
            sceneId: String(scene.id),
            token: { ...structuredClone(token), disposition: nextDisp },
          },
        });
        if (draftState?.tokenDispositions) draftState.tokenDispositions.set(String(token.id), nextDisp);
      }
      if (!isUnlinkedToken && draftState?.actorDispositions) {
        draftState.actorDispositions.set(String(actor.id), nextDisp);
      }

      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'set_actor_disposition',
        actorId: String(actor.id),
        ...(token ? { tokenId: String(token.id) } : {}),
        actorType: nextActorType || actor.type || 'other',
        disposition: nextDisp,
      };
      return { ops, summary };
    }

    if (toolName === 'use_door') {
      const featureId = asString(args.featureId, 'featureId');
      if (!doorFeatures(scene, map).has(featureId)) throw fail('找不到可开关的门', 'door_not_openable');
      const action = args.action === 'open' || args.action === 'close' ? args.action : null;
      if (!action) throw fail('action 必须是 open 或 close');
      let tokenId = null;
      if (args.tokenId) {
        const token = findToken(scene, asString(args.tokenId, 'tokenId'), draftState);
        tokenId = String(token.id);
      }
      ops.push({
        type: 'scene.door.use',
        payload: {
          sceneId: String(scene.id),
          featureId,
          action,
          ...(tokenId ? { tokenId } : {}),
        },
      });
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'use_door',
        sceneId: String(scene.id),
        featureId,
        action,
        open: action === 'open',
        ...(tokenId ? { tokenId } : {}),
      };
      return { ops, summary };
    }

    if (toolName === 'switch_scene') {
      const targetSceneId = asString(args.sceneId, 'sceneId');
      const targetScene = findScene(state, targetSceneId, draftState);
      ops.push({
        type: 'scene.activate',
        payload: { sceneId: String(targetScene.id) },
      });
      if (draftState) draftState.activeSceneId = String(targetScene.id);
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'switch_scene',
        sceneId: String(targetScene.id),
        name: targetScene.name || String(targetScene.id),
      };
      return { ops, summary };
    }

    if (toolName === 'transition_scene_tokens') {
      const worldV2 = activeWorldV2(state);
      const sourceScene = scene;
      const targetSceneId = asString(args.targetSceneId, 'targetSceneId', { maxLength: 160 });
      const targetScene = findScene(state, targetSceneId, draftState);
      const targetMap = getMapForScene(targetScene) || { width: 1000, height: 1000, metersPerUnit: 1, features: [] };
      const scope = args.scope === 'selected' ? 'selected' : 'party';
      if (args.scope !== undefined && !['party', 'selected'].includes(String(args.scope))) {
        throw fail('scope 必须是 party 或 selected', 'invalid_argument');
      }
      const includeCompanions = args.includeCompanions !== false;
      const activateTargetScene = args.activateTargetScene !== false;
      const endSourceCombat = args.endSourceCombat !== false;
      const tempBuffPolicy = args.tempBuffPolicy === undefined ? 'keep' : String(args.tempBuffPolicy);
      if (!['keep', 'clear_encounter', 'advance_minutes'].includes(tempBuffPolicy)) {
        throw fail('tempBuffPolicy 必须是 keep / clear_encounter / advance_minutes', 'invalid_argument');
      }
      const travelMinutes = tempBuffPolicy === 'advance_minutes'
        ? Math.max(0, asFiniteNumber(Number(args.travelMinutes ?? 0), 'travelMinutes', { min: 0 }))
        : undefined;
      const combatOnly = worldRule(state.preferences.worldV2)?.combat?.combatantDurationsOnly === true;
      const deltaRounds = !combatOnly && tempBuffPolicy === 'advance_minutes'
        ? Math.max(0, Math.round((travelMinutes || 0) * 10))
        : 0;
      const spawnPoint = resolveTransitionSpawnPoint(targetMap, args);
      const formation = args.formation !== undefined
        ? (args.formation === 'spread' ? 'spread' : args.formation === 'compact' ? 'compact' : (() => { throw fail('formation 必须是 compact 或 spread', 'invalid_argument'); })())
        : (spawnPoint.defaultFormation === 'spread' ? 'spread' : 'compact');

      const sourceTokens = sceneTokensWithDraft(sourceScene, draftState);
      const targetTokens = String(targetScene.id) === String(sourceScene.id)
        ? sourceTokens
        : sceneTokensWithDraft(targetScene, draftState);
      const movingEntries = [];
      const selectedSourceTokenIds = new Set();
      const selectedActorIds = new Set();

      if (scope === 'party') {
        for (const tok of sourceTokens) {
          const actor = findActor(worldV2, tok.actorId, draftState);
          if (!actor) continue;
          const isLinkedPc = !tok.affiliationType && tok.actorLink !== false && actor.type === 'pc';
          if (isLinkedPc) {
            selectedSourceTokenIds.add(String(tok.id));
            selectedActorIds.add(String(actor.id));
            movingEntries.push({ sourceToken: tok, actor, fromSourceScene: true });
          }
        }
        // If current scene holds no PC tokens yet, fall back to World PC actors.
        if (movingEntries.length === 0) {
          for (const actor of worldV2.actors || []) {
            if (actor?.type !== 'pc') continue;
            selectedActorIds.add(String(actor.id));
            movingEntries.push({ sourceToken: null, actor, fromSourceScene: false });
          }
        }
        if (includeCompanions) {
          const partyControllerUsers = new Set();
          for (const entry of movingEntries) {
            for (const uid of entry.sourceToken?.controllerUserIds || []) partyControllerUsers.add(String(uid));
          }
          for (const tok of sourceTokens) {
            if (selectedSourceTokenIds.has(String(tok.id)) || tok.actorLink !== false || tok.affiliationType || tok.followOnTransition === false) continue;
            const actor = findActor(worldV2, tok.actorId, draftState);
            if (!actor) continue;
            const disp = resolveActorDisposition(actor, tok);
            if (disp !== 'friendly') continue;
            if (followsPortalParty(tok, actor, selectedActorIds, partyControllerUsers)) {
              selectedSourceTokenIds.add(String(tok.id));
              movingEntries.push({ sourceToken: tok, actor, fromSourceScene: true });
            }
          }
        }
      } else {
        const reqActorIds = Array.isArray(args.actorIds) ? args.actorIds.map(v => asString(v, 'actorIds[]', { maxLength: 160 })) : [];
        const reqTokenIds = Array.isArray(args.tokenIds) ? args.tokenIds.map(v => asString(v, 'tokenIds[]', { maxLength: 160 })) : [];
        if (!reqActorIds.length && !reqTokenIds.length) {
          throw fail('scope="selected" 时请至少提供 actorIds 或 tokenIds', 'invalid_argument');
        }
        const actorIdSet = new Set(reqActorIds);
        const tokenIdSet = new Set(reqTokenIds);
        for (const tok of sourceTokens) {
          const matchToken = tokenIdSet.has(String(tok.id));
          const matchActor = !tok.affiliationType && tok.actorId != null && actorIdSet.has(String(tok.actorId));
          if (!matchToken && !matchActor) continue;
          const actor = findActor(worldV2, tok.actorId, draftState);
          if (!actor) continue;
          selectedSourceTokenIds.add(String(tok.id));
          if (tok.actorLink !== false) selectedActorIds.add(String(actor.id));
          movingEntries.push({ sourceToken: tok, actor, fromSourceScene: true });
        }
        for (const aid of actorIdSet) {
          if (selectedActorIds.has(aid)) continue;
          const actor = findActor(worldV2, aid, draftState);
          if (!actor) continue;
          if (actor.type === 'pc' || !['monster', 'npc', 'summon'].includes(actor.type)) {
            selectedActorIds.add(String(actor.id));
            movingEntries.push({ sourceToken: null, actor, fromSourceScene: false });
          }
        }
      }

      if (includeCompanions) {
        for (const tok of sourceTokens) {
          if (!tok.affiliationType || tok.followOnTransition !== true || !tok.ownerActorId
            || !selectedActorIds.has(String(tok.ownerActorId)) || selectedSourceTokenIds.has(String(tok.id))) continue;
          const actor = findActor(worldV2, tok.actorId, draftState);
          if (!actor) continue;
          selectedSourceTokenIds.add(String(tok.id));
          movingEntries.push({ sourceToken: tok, actor, fromSourceScene: true });
        }
      }

      if (movingEntries.length === 0) {
        throw fail('未找到符合条件的待迁移角色或棋子', 'no_tokens_to_transition');
      }

      const sameScene = String(targetScene.id) === String(sourceScene.id);
      const reusedTokenIds = new Set();
      const targetExistingByActor = new Map();
      for (const tok of targetTokens) {
        if (tok.actorLink !== false && tok.actorId != null && !targetExistingByActor.has(String(tok.actorId))) {
          targetExistingByActor.set(String(tok.actorId), tok);
        }
      }
      for (const entry of movingEntries) {
        if (entry.sourceToken?.actorLink === false) continue;
        const existing = targetExistingByActor.get(String(entry.actor.id));
        if (existing) reusedTokenIds.add(String(existing.id));
      }

      const occupiedPositions = targetTokens
        .filter(tok => !reusedTokenIds.has(String(tok.id)) && (!sameScene || !selectedSourceTokenIds.has(String(tok.id))))
        .filter(tok => (tok.placement ?? 'map') === 'map' && Number.isFinite(Number(tok.x)) && Number.isFinite(Number(tok.y)))
        .map(tok => ({ x: Number(tok.x), y: Number(tok.y) }));

      const slots = allocateSpawnSlots(targetMap, targetScene, spawnPoint, movingEntries.length, {
        formation,
        occupiedPositions,
      });

      const currentCombat = draftState ? draftState.combat : (state?.preferences?.combatSystem?.combat || null);
      let endedSourceCombat = false;
      if (scope === 'party' && endSourceCombat && currentCombat?.state === 'active') {
        ops.push({
          type: 'combat.replace',
          payload: { combatSystem: { schemaVersion: 2, combat: null } },
        });
        if (draftState) draftState.combat = null;
        endedSourceCombat = true;
      }

      const clearedBuffs = [];
      const movedSourceTokenIds = new Set(
        sameScene ? [] : movingEntries.filter(e => e.fromSourceScene && e.sourceToken).map(e => String(e.sourceToken.id)),
      );
      const updatedActorIds = new Set();
      const actorByIdMap = new Map((worldV2.actors || []).map(a => [String(a.id), a]));

      for (const entry of movingEntries) {
        const isLinked = entry.sourceToken ? entry.sourceToken.actorLink !== false : true;
        if (!isLinked || updatedActorIds.has(String(entry.actor.id))) continue;
        const res = applyTempBuffPolicyToList(entry.actor.effects, {
          policy: tempBuffPolicy,
          deltaRounds,
          targetType: 'actor',
          targetId: String(entry.actor.id),
          clearedBuffs,
          movedTokenIds: null,
        });
        if (res.changed) {
          const updatedActor = { ...structuredClone(entry.actor), effects: res.next };
          ops.push({ type: 'actor.upsert', payload: { actor: updatedActor } });
          updatedActorIds.add(String(entry.actor.id));
        }
      }

      const leftBehindTokenIds = [];
      if (!sameScene) {
        for (const tok of sourceTokens) {
          if (selectedSourceTokenIds.has(String(tok.id))) continue;
          leftBehindTokenIds.push(String(tok.id));
          if (movedSourceTokenIds.size === 0) continue;
          const effRes = applyTempBuffPolicyToList(tok.effects, {
            policy: 'keep',
            deltaRounds: 0,
            targetType: 'token',
            targetId: String(tok.id),
            clearedBuffs,
            movedTokenIds: movedSourceTokenIds,
          });
          const statusRes = applyTempBuffPolicyToList(tok.statuses, {
            policy: 'keep',
            deltaRounds: 0,
            targetType: 'token',
            targetId: String(tok.id),
            clearedBuffs,
            movedTokenIds: movedSourceTokenIds,
          });
          const deltaRes = tok.actorDelta?.effects
            ? applyTempBuffPolicyToList(tok.actorDelta.effects, {
              policy: 'keep',
              deltaRounds: 0,
              targetType: 'syntheticActor',
              targetId: String(tok.id),
              clearedBuffs,
              movedTokenIds: movedSourceTokenIds,
            })
            : { changed: false, next: null };
          if (effRes.changed || statusRes.changed || deltaRes.changed) {
            const cleaned = structuredClone(tok);
            if (effRes.changed) cleaned.effects = effRes.next;
            if (statusRes.changed) cleaned.statuses = statusRes.next;
            if (deltaRes.changed) cleaned.actorDelta = { ...cleaned.actorDelta, effects: deltaRes.next };
            ops.push({ type: 'token.upsert', payload: { sceneId: String(sourceScene.id), token: cleaned } });
          }
        }
      }

      const existingTargetIds = new Set(targetTokens.map(t => String(t.id)));
      const migratedTokens = [];
      for (let i = 0; i < movingEntries.length; i += 1) {
        const entry = movingEntries[i];
        const srcTok = entry.sourceToken;
        const actor = entry.actor;
        const isLinked = srcTok ? srcTok.actorLink !== false : true;
        const slot = slots[i] || {
          x: Number(spawnPoint.x) || 0,
          y: Number(spawnPoint.y) || 0,
          elevationMeters: Number(spawnPoint.elevationMeters) || 0,
          rotation: Number(spawnPoint.facingDeg) || 0,
        };

        const existingTarget = isLinked ? targetExistingByActor.get(String(actor.id)) : null;
        const reused = Boolean(existingTarget);
        let nextTokenId;
        if (reused) {
          nextTokenId = String(existingTarget.id);
        } else if (srcTok && (!existingTargetIds.has(String(srcTok.id)) || sameScene)) {
          nextTokenId = String(srcTok.id);
        } else {
          nextTokenId = `tok-${randomUUID().slice(0, 8)}`;
        }
        existingTargetIds.add(nextTokenId);

        const baseToken = reused
          ? structuredClone(existingTarget)
          : (srcTok ? structuredClone(srcTok) : {
            id: nextTokenId,
            actorId: String(actor.id),
            actorLink: true,
            actorDelta: null,
            name: actor.name || String(actor.id),
            placement: 'map',
            diameterMeters: Number(actor.prototypeToken?.diameterMeters) || 1,
            color: actor.prototypeToken?.color || '#3d9b63',
            texture: structuredClone(actor.prototypeToken?.texture || { src: actor.img || null }),
            showName: actor.prototypeToken?.showName !== false,
            locked: false,
            movement: { mode: 'walk', budgetMetersPerTurn: null, spentMeters: 0, adjudicationRequired: false },
            light: { enabled: false, rangeMeters: 0, intensity: 1, color: '#fff3c4', elevationOffsetMeters: 0, occlusion: 'scene' },
            controllerUserIds: [],
            visibility: { mode: 'public', userIds: [] },
            vision: { enabled: true, preciseRangeOverrideMeters: null, vagueRangeOverrideMeters: null, overrideUserIds: [] },
            effects: [],
            disposition: resolveActorDisposition(actor),
          });

        const nextToken = {
          ...baseToken,
          id: nextTokenId,
          actorId: String(actor.id),
          actorLink: isLinked,
          placement: 'map',
          featureId: null,
          x: slot.x,
          y: slot.y,
          ...(targetMap.floors?.length || baseToken.floorId ? { floorId: spawnPoint.floorId || targetMap.floors?.find(f => !f.isRoof)?.id || 'L4-1' } : {}),
          elevationMeters: slot.elevationMeters,
          rotation: slot.rotation,
        };

        // Preserve companion / token state faithfully across scenes.
        if (srcTok) {
          if (!isLinked) {
            nextToken.actorDelta = structuredClone(srcTok.actorDelta || {});
          } else {
            nextToken.actorDelta = null;
          }
          for (const field of ['vision', 'light', 'visibility', 'controllerUserIds', 'disposition', 'diameterMeters', 'showName', 'color', 'texture', 'movement', 'name']) {
            if (srcTok[field] !== undefined) nextToken[field] = structuredClone(srcTok[field]);
          }
          if (srcTok.effects !== undefined) nextToken.effects = structuredClone(srcTok.effects);
          if (srcTok.statuses !== undefined) nextToken.statuses = structuredClone(srcTok.statuses);
          const mergedAuras = isLinked
            ? collectTokenAuras(srcTok, actorByIdMap)
            : (Array.isArray(srcTok.auras) ? structuredClone(srcTok.auras) : undefined);
          if (Array.isArray(srcTok.auras)) nextToken.auras = structuredClone(srcTok.auras);
          else if (reused && Array.isArray(existingTarget?.auras)) nextToken.auras = structuredClone(existingTarget.auras);
          else if (isLinked && mergedAuras.length > 0 && !Array.isArray(actor.auras)) {
            nextToken.auras = mergedAuras.map(({ sourceTokenId: _ignore, ...rest }) => structuredClone(rest));
          }
        } else if (Array.isArray(actor.auras) && actor.auras.length && !Array.isArray(nextToken.auras)) {
          // Canonical actor.auras remains the single source of truth on actor; no need to duplicate unless present.
        }

        const effRes = applyTempBuffPolicyToList(nextToken.effects, {
          policy: tempBuffPolicy,
          deltaRounds,
          targetType: 'token',
          targetId: nextTokenId,
          clearedBuffs,
          movedTokenIds: null,
        });
        if (effRes.changed) nextToken.effects = effRes.next;

        if (Array.isArray(nextToken.statuses)) {
          const stRes = applyTempBuffPolicyToList(nextToken.statuses, {
            policy: tempBuffPolicy,
            deltaRounds,
            targetType: 'token',
            targetId: nextTokenId,
            clearedBuffs,
            movedTokenIds: null,
          });
          if (stRes.changed) nextToken.statuses = stRes.next;
        }

        if (!isLinked && nextToken.actorDelta?.effects) {
          const deltaEffRes = applyTempBuffPolicyToList(nextToken.actorDelta.effects, {
            policy: tempBuffPolicy,
            deltaRounds,
            targetType: 'syntheticActor',
            targetId: nextTokenId,
            clearedBuffs,
            movedTokenIds: null,
          });
          if (deltaEffRes.changed) {
            nextToken.actorDelta = { ...nextToken.actorDelta, effects: deltaEffRes.next };
          }
        }

        if (!sameScene && entry.fromSourceScene && srcTok) {
          ops.push({ type: 'token.delete', payload: { sceneId: String(sourceScene.id), tokenId: String(srcTok.id) } });
          if (draftState?.removedTokenIdsByScene) {
            const sid = String(sourceScene.id);
            if (!draftState.removedTokenIdsByScene.has(sid)) draftState.removedTokenIdsByScene.set(sid, new Set());
            draftState.removedTokenIdsByScene.get(sid).add(String(srcTok.id));
          }
        }

        ops.push({ type: 'token.upsert', payload: { sceneId: String(targetScene.id), token: nextToken } });
        if (draftState?.spawnedTokens && !reused) {
          draftState.spawnedTokens.push({ sceneId: String(targetScene.id), token: structuredClone(nextToken) });
        }

        migratedTokens.push({
          actorId: String(actor.id),
          tokenId: nextTokenId,
          ...(srcTok && String(srcTok.id) !== nextTokenId ? { previousTokenId: String(srcTok.id) } : {}),
          name: nextToken.name || actor.name || nextTokenId,
          actorLink: isLinked,
          reused,
          x: slot.x,
          y: slot.y,
          ...(targetMap.floors?.length || baseToken.floorId ? { floorId: spawnPoint.floorId || targetMap.floors?.find(f => !f.isRoof)?.id || 'L4-1' } : {}),
          elevationMeters: slot.elevationMeters,
          rotation: slot.rotation,
        });
      }

      if (activateTargetScene && String(draftState?.activeSceneId || worldV2.activeSceneId) !== String(targetScene.id)) {
        ops.push({ type: 'scene.activate', payload: { sceneId: String(targetScene.id) } });
        if (draftState) draftState.activeSceneId = String(targetScene.id);
      }

      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }

      summary = {
        tool: 'transition_scene_tokens',
        sourceSceneId: String(sourceScene.id),
        targetSceneId: String(targetScene.id),
        spawnPointId: spawnPoint.id ?? null,
        formation,
        activated: activateTargetScene,
        endedSourceCombat,
        tempBuffPolicy: combatOnly && tempBuffPolicy === 'advance_minutes' ? 'keep' : tempBuffPolicy,
        ...(combatOnly && { durationPolicy: 'combat_only' }),
        ...(travelMinutes !== undefined ? { travelMinutes } : {}),
        migratedTokens,
        leftBehindTokenIds,
        clearedBuffs,
      };
      return { ops, summary };
    }

    if (toolName === 'use_portal') {
      const worldV2 = activeWorldV2(state);
      const sourceScene = scene;
      const sourceMap = getMapForScene(sourceScene) || { width: 1000, height: 1000, metersPerUnit: 1, features: [] };
      const portalId = asString(args.portalId, 'portalId', { maxLength: 160 });
      const portal = findScenePortal(portalId, { mapPackage: sourceMap, scene: sourceScene });
      if (!portal) throw fail(`找不到传送门：${portalId}`, 'portal_not_found');

      const actorsById = new Map((worldV2.actors || []).map(a => [String(a.id), a]));
      const sourceTokens = sceneTokensWithDraft(sourceScene, draftState);
      const portalFloorId = String(portal.floorId || primaryFloorId(sourceMap));
      const reqTokenIds = Array.isArray(args.tokenIds)
        ? args.tokenIds.map(v => asString(v, 'tokenIds[]', { maxLength: 160 }))
        : [];
      const includeCompanions = args.includeCompanions !== false;
      let movers = [];
      const moverIds = new Set();

      if (reqTokenIds.length > 0) {
        const idSet = new Set(reqTokenIds);
        for (const tok of sourceTokens) {
          if (idSet.has(String(tok.id))) {
            movers.push(tok);
            moverIds.add(String(tok.id));
          }
        }
      } else {
        // Default: linked PC tokens on the portal's floor, ordered by proximity to portal
        const candidates = sourceTokens.filter(tok => {
          const actor = actorsById.get(String(tok.actorId));
          return tok.actorLink !== false && actor?.type === 'pc'
            && resolveTokenFloorId(tok, sourceMap, primaryFloorId(sourceMap)) === portalFloorId;
        });
        candidates.sort((a, b) => (
          Math.hypot(Number(a.x) - Number(portal.x), Number(a.y) - Number(portal.y))
          - Math.hypot(Number(b.x) - Number(portal.x), Number(b.y) - Number(portal.y))
        ));
        for (const tok of candidates) {
          movers.push(tok);
          moverIds.add(String(tok.id));
        }
      }

      if (includeCompanions && movers.length > 0) {
        const moverActorIds = new Set(movers.map(t => String(t.actorId)));
        const controllers = new Set(movers.flatMap(t => (t.controllerUserIds || []).map(String)));
        for (const tok of sourceTokens) {
          if (moverIds.has(String(tok.id)) || tok.actorLink !== false) continue;
          const actor = actorsById.get(String(tok.actorId));
          if (!actor || resolveActorDisposition(actor, tok) !== 'friendly') continue;
          if (resolveTokenFloorId(tok, sourceMap, primaryFloorId(sourceMap)) !== portalFloorId) continue;
          if (followsPortalParty(tok, actor, moverActorIds, controllers)) {
            movers.push(tok);
            moverIds.add(String(tok.id));
          }
        }
      }

      const validation = validatePortalUse({
        portal,
        tokens: movers,
        scene: sourceScene,
        mapPackage: sourceMap,
        isGm: true,
        actorsById,
      });
      if (!validation.valid) {
        throw fail(validation.reason, validation.code || 'portal_use_rejected');
      }

      if (portal.kind === 'floor') {
        const plan = planFloorPortalTransfer({
          portal,
          tokens: movers,
          mapPackage: sourceMap,
          scene: sourceScene,
        });
        ops.push(...plan.ops);
        if (draftState) {
          const sid = String(sourceScene.id);
          if (!draftState.movedTokensByScene.has(sid)) draftState.movedTokensByScene.set(sid, new Map());
          for (const moved of plan.movedTokens) {
            draftState.movedTokensByScene.get(sid).set(moved.tokenId, {
              x: moved.x,
              y: moved.y,
              elevationMeters: moved.elevationMeters,
            });
          }
        }
        if (args.narration) {
          ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
        }
        return {
          ops,
          summary: {
            tool: 'use_portal',
            kind: 'floor',
            portalId: portal.id,
            reason: portal.reason || 'floor-transfer',
            sceneId: String(sourceScene.id),
            targetSceneId: String(sourceScene.id),
            sourceFloorId: portal.floorId,
            targetFloorId: plan.targetFloorId,
            targetElevationMeters: plan.targetElevationMeters,
            ...(plan.fallHeightMeters !== undefined ? { fallHeightMeters: plan.fallHeightMeters } : {}),
            movedTokens: plan.movedTokens,
            templateInstance: { created: false, recycled: false, retained: false, sceneId: null, reason: 'not-template-instance' },
          },
        };
      }

      // Cross-scene portal (with lazy template cloning & clean instance recycling)
      let targetScene = resolvePortalTargetScene({
        world: worldV2,
        portal,
        sourceScene,
        explicitTargetSceneId: args.targetSceneId ? asString(args.targetSceneId, 'targetSceneId', { maxLength: 160 }) : null,
      });
      let targetMap = null;
      let templateCreated = false;

      if (!targetScene && isLazyTemplatePortal(portal)) {
        targetScene = findExistingTemplateInstance(worldV2, sourceScene, portal);
        if (targetScene) {
          targetMap = getMapForScene(targetScene) || null;
        } else {
          const templateScene = portal.templateSceneKey
            ? resolveRegionBundleTemplateScene(worldV2, sourceScene, portal)
            : null;
          if (templateScene) targetMap = getMapForScene(templateScene) || null;
          if (!targetMap && typeof getMapById === 'function' && (portal.templateMapId || templateScene?.mapPackage?.id)) {
            targetMap = getMapById(portal.templateMapId || templateScene.mapPackage.id, templateScene?.mapPackage?.version || sourceScene.mapPackage?.version) || null;
          }
          if (!targetMap && portal.templateMapId) {
            const sibling = (worldV2.scenes || []).find(s => String(s?.mapPackage?.id || '') === String(portal.templateMapId));
            if (sibling) targetMap = getMapForScene(sibling) || null;
          }
          if (!targetMap) {
            throw fail(`找不到模板地图包：${portal.templateMapId || portal.templateSceneKey}`, 'template_map_not_found');
          }
          targetScene = buildLazyTemplateInstanceScene({
            world: worldV2,
            sourceScene,
            portal,
            sourceMap,
            templateMapPackage: targetMap,
            templateScene,
          });
          ops.push({ type: 'scene.upsert', payload: { scene: targetScene } });
          templateCreated = true;
        }
      }
      if (!targetScene) {
        throw fail(`找不到传送门目标场景：${portal.targetSceneId || portal.targetSceneKey || portal.targetMapId}`, 'scene_not_found');
      }
      if (!targetMap) {
        targetMap = getMapForScene(targetScene) || { width: 1000, height: 1000, metersPerUnit: 1, features: [] };
      }

      const spawnPoint = (() => {
        const sid = portal.targetSpawnPointId || portal.targetSpawnId;
        if (sid && Array.isArray(targetMap.spawnPoints)) {
          const found = targetMap.spawnPoints.find(sp => String(sp.id) === String(sid));
          if (found) return found;
        }
        if (Number.isFinite(Number(portal.targetX)) && Number.isFinite(Number(portal.targetY))) {
          return {
            id: null,
            name: portal.label || portal.name || '传送落点',
            x: Number(portal.targetX),
            y: Number(portal.targetY),
            elevationMeters: Number.isFinite(Number(portal.targetElevationMeters)) ? Number(portal.targetElevationMeters) : 0,
            radiusMeters: 4.5,
            defaultFormation: 'compact',
          };
        }
        return resolveTransitionSpawnPoint(targetMap, {});
      })();

      const formation = args.formation !== undefined
        ? (args.formation === 'spread' ? 'spread' : 'compact')
        : (spawnPoint.defaultFormation === 'spread' ? 'spread' : 'compact');
      const targetFloorId = portal.targetFloorId || primaryFloorId(targetMap);
      const targetTokens = sceneTokensWithDraft(targetScene, draftState);
      const targetExistingByActor = new Map();
      for (const tok of targetTokens) {
        if (tok.actorLink !== false && tok.actorId != null && !targetExistingByActor.has(String(tok.actorId))) {
          targetExistingByActor.set(String(tok.actorId), tok);
        }
      }
      const occupiedPositions = targetTokens
        .filter(tok => !movers.some(m => m.actorLink !== false && String(m.actorId) === String(tok.actorId)))
        .filter(tok => (tok.placement ?? 'map') === 'map' && Number.isFinite(Number(tok.x)) && Number.isFinite(Number(tok.y)))
        .map(tok => ({ x: Number(tok.x), y: Number(tok.y) }));
      const slots = allocateSpawnSlots(targetMap, targetScene, spawnPoint, movers.length, {
        formation,
        occupiedPositions,
      });

      const remainingTokens = sourceTokens.filter(tok => !moverIds.has(String(tok.id)));
      const exitPlan = planTemplateInstanceExit({
        world: worldV2,
        leavingScene: sourceScene,
        exitId: portal.id,
        remainingTokens,
        actorsById,
        targetScene,
      });

      const migratedTokens = [];
      const transferOps = [];
      for (let i = 0; i < movers.length; i += 1) {
        const srcTok = movers[i];
        const isLinked = srcTok.actorLink !== false;
        const existingTarget = isLinked ? targetExistingByActor.get(String(srcTok.actorId)) : null;
        const nextTokenId = existingTarget ? String(existingTarget.id) : String(srcTok.id);
        const slot = slots[i] || { x: spawnPoint.x, y: spawnPoint.y, elevationMeters: spawnPoint.elevationMeters || 0, rotation: 0 };
        const nextElev = Number.isFinite(Number(portal.targetElevationMeters))
          ? Number(portal.targetElevationMeters)
          : (slot.elevationMeters ?? 0);
        const nextToken = {
          ...structuredClone(existingTarget || srcTok),
          id: nextTokenId,
          actorId: String(srcTok.actorId),
          actorLink: isLinked,
          actorDelta: isLinked ? null : structuredClone(srcTok.actorDelta || {}),
          placement: 'map',
          featureId: null,
          floorId: targetFloorId,
          x: slot.x,
          y: slot.y,
          elevationMeters: nextElev,
          rotation: slot.rotation ?? srcTok.rotation ?? 0,
        };
        if (srcTok.effects !== undefined) nextToken.effects = structuredClone(srcTok.effects);
        if (srcTok.statuses !== undefined) nextToken.statuses = structuredClone(srcTok.statuses);
        if (Array.isArray(srcTok.auras)) nextToken.auras = structuredClone(srcTok.auras);
        for (const field of ['vision', 'light', 'visibility', 'controllerUserIds', 'disposition', 'diameterMeters', 'showName', 'color', 'texture', 'movement', 'name']) {
          if (srcTok[field] !== undefined) nextToken[field] = structuredClone(srcTok[field]);
        }

        transferOps.push({ type: 'token.delete', payload: { sceneId: String(sourceScene.id), tokenId: String(srcTok.id) } });
        transferOps.push({ type: 'token.upsert', payload: { sceneId: String(targetScene.id), token: nextToken } });
        migratedTokens.push({
          actorId: String(srcTok.actorId),
          tokenId: nextTokenId,
          floorId: targetFloorId,
          x: slot.x,
          y: slot.y,
          elevationMeters: nextElev,
          reused: Boolean(existingTarget),
        });
      }

      ops.push(...(exitPlan.preOps || []));
      ops.push(...transferOps);
      ops.push({ type: 'scene.activate', payload: { sceneId: String(targetScene.id) } });
      if (draftState) draftState.activeSceneId = String(targetScene.id);
      ops.push(...(exitPlan.postOps || []));

      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      return {
        ops,
        summary: {
          tool: 'use_portal',
          kind: 'scene',
          portalId: portal.id,
          sourceSceneId: String(sourceScene.id),
          targetSceneId: String(targetScene.id),
          targetFloorId,
          movedTokens: migratedTokens,
          migratedTokens,
          templateInstance: {
            created: templateCreated,
            recycled: exitPlan.recycled,
            retained: exitPlan.retained,
            reason: templateCreated ? 'lazy-cloned' : exitPlan.reason,
            sceneId: templateCreated ? String(targetScene.id) : (isTemplateInstanceScene(sourceScene) ? String(sourceScene.id) : null),
            ...(exitPlan.exploredPortalIds ? { exploredPortalIds: exitPlan.exploredPortalIds } : {}),
          },
        },
      };
    }

    if (toolName === 'set_window_shutter') {
      const featureId = asString(args.featureId, 'featureId', { maxLength: 160 });
      const win = listSceneWindows(scene, map).find(item => item.id === featureId);
      if (!win || win.destroyed || typeof args.shuttered !== 'boolean') throw fail('窗户不存在、已损坏或窗板状态无效', 'invalid_argument');
      const payload = { sceneId: String(scene.id), featureId, shuttered: args.shuttered };
      return { ops: [{ type: 'scene.window.shutter', payload }], summary: { tool: toolName, ...payload } };
    }

    if (toolName === 'traverse_window') {
      const sceneId = String(scene.id);
      const featureId = asString(args.featureId, 'featureId', { maxLength: 160 });
      const tokenId = asString(args.tokenId, 'tokenId', { maxLength: 160 });
      const mapPackage = map;
      const token = findToken(scene, tokenId, draftState);
      const feature = (mapPackage.features || []).find(f => String(f?.id ?? '') === featureId) || null;
      const resolved = resolveWindowTraversal({ scene, token, feature, mapPackage, source: { role: 'player' } });
      if (!resolved.valid) throw fail(resolved.reason, resolved.code);
      ops.push({ type: 'window.traverse', payload: { sceneId, featureId, tokenId } });
      return { ops, summary: { tool: 'traverse_window', sceneId, featureId, tokenId, kind: resolved.kind, direction: resolved.direction, ...(resolved.to ? { to: resolved.to } : {}), ...(resolved.portal ? { portal: resolved.portal } : {}) } };
    }

    if (toolName === 'manage_lights') {
      const sceneId = String(scene.id);
      const action = asString(args.action, 'action').toLowerCase();
      if (action === 'place') {
        const x = asFiniteNumber(Number(args.x), 'x');
        const y = asFiniteNumber(Number(args.y), 'y');
        const hasExplicitDim = args.dimRadiusMeters !== undefined || args.dimCells !== undefined || args.radiusMeters !== undefined;
        const preset = args.preset !== undefined
          ? normalizeLightPreset(args.preset, 'normal')
          : inferLightPreset(args.dimRadiusMeters ?? args.radiusMeters, args.brightRadiusMeters);
        const radii = resolveLightRadiiMeters(
          preset === 'custom' || (args.preset === undefined && hasExplicitDim) ? 'custom' : preset,
          args,
        );
        const lightId = args.lightId
          ? asString(args.lightId, 'lightId', { maxLength: 160 })
          : `light-${randomUUID().slice(0, 8)}`;
        const light = {
          id: lightId,
          x,
          y,
          floorId: args.floorId ? asString(args.floorId, 'floorId', { maxLength: 160 }) : 'L4-1',
          elevationMeters: args.elevationMeters !== undefined ? asFiniteNumber(Number(args.elevationMeters), 'elevationMeters', { min: 0 }) : 0,
          preset,
          brightRadiusMeters: radii.brightRadiusMeters,
          dimRadiusMeters: radii.dimRadiusMeters,
          radiusMeters: radii.dimRadiusMeters,
          state: args.state === 'extinguished' ? 'extinguished' : args.state === 'destroyed' ? 'destroyed' : 'lit',
          color: normalizeLightColor(args.color, DEFAULT_LIGHT_COLOR),
          ownerId: 'gm',
          createdByRole: 'gm',
          ...(args.attachedFeatureId ? { attachedFeatureId: asString(args.attachedFeatureId, 'attachedFeatureId', { maxLength: 160 }) } : {}),
          ...(args.fixtureAssetId ? { fixtureAssetId: asString(args.fixtureAssetId, 'fixtureAssetId', { maxLength: 160 }) } : {}),
        };
        ops.push({ type: 'light.place', payload: { sceneId, light } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightId, light } };
      }
      const rawIds = Array.isArray(args.lightIds) && args.lightIds.length
        ? args.lightIds.map(id => asString(id, 'lightIds[]', { maxLength: 160 }))
        : (args.lightId ? [asString(args.lightId, 'lightId', { maxLength: 160 })] : []);
      if (!rawIds.length) throw fail('manage_lights 需要提供 lightId 或 lightIds', 'invalid_argument');
      if (action === 'remove') {
        ops.push({ type: 'light.remove', payload: { sceneId, lightIds: rawIds } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightIds: rawIds } };
      }
      if (action === 'destroy') {
        ops.push({ type: 'light.update', payload: { sceneId, lightIds: rawIds, patch: { state: 'destroyed' } } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightIds: rawIds, state: 'destroyed' } };
      }
      if (action === 'repair') {
        ops.push({ type: 'light.update', payload: { sceneId, lightIds: rawIds, patch: { state: 'lit', repair: true } } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightIds: rawIds, state: 'lit' } };
      }
      if (action === 'toggle') {
        if (args.state !== undefined && !['lit', 'extinguished'].includes(args.state)) {
          throw fail('toggle 只接受 lit 或 extinguished，损毁请用 destroy', 'invalid_argument');
        }
        const patch = args.state === undefined ? { toggle: true } : { state: args.state };
        ops.push({ type: 'light.update', payload: { sceneId, lightIds: rawIds, patch } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightIds: rawIds, state: args.state } };
      }
      if (action === 'update') {
        const patch = {};
        if (args.preset !== undefined) patch.preset = normalizeLightPreset(args.preset, 'custom');
        if (args.radiusMeters !== undefined) patch.radiusMeters = asFiniteNumber(Number(args.radiusMeters), 'radiusMeters', { min: 0.01 });
        if (args.dimRadiusMeters !== undefined) patch.dimRadiusMeters = asFiniteNumber(Number(args.dimRadiusMeters), 'dimRadiusMeters', { min: 0.01 });
        if (args.brightRadiusMeters !== undefined) patch.brightRadiusMeters = asFiniteNumber(Number(args.brightRadiusMeters), 'brightRadiusMeters', { min: 0 });
        if (args.dimCells !== undefined) patch.dimCells = asFiniteNumber(Number(args.dimCells), 'dimCells', { min: 0.01 });
        if (args.brightCells !== undefined) patch.brightCells = asFiniteNumber(Number(args.brightCells), 'brightCells', { min: 0 });
        if (args.color !== undefined) patch.color = normalizeLightColor(args.color, DEFAULT_LIGHT_COLOR);
        if (args.state !== undefined) patch.state = args.state;
        ops.push({ type: 'light.update', payload: { sceneId, lightIds: rawIds, patch } });
        return { ops, summary: { tool: 'manage_lights', action, sceneId, lightIds: rawIds, patch } };
      }
      throw fail(`不支持的 manage_lights action：${action}`, 'invalid_argument');
    }

    if (toolName === 'post_narration') {
      const text = asString(args.text, 'text', { maxLength: 4000 });
      const speaker = args.speaker !== undefined
        ? asString(args.speaker, 'speaker', { required: false, maxLength: 80 })
        : '';
      const rawVisibility = args.visibility !== undefined
        ? asString(args.visibility, 'visibility', { required: false, maxLength: 16 }).toLowerCase()
        : 'public';
      if (!['public', 'gm'].includes(rawVisibility)) {
        throw fail('visibility 必须为 public 或 gm', 'invalid_argument');
      }
      const displayText = speaker ? `【${speaker}】${text}` : text;
      const channel = args.channel ?? 'public';
      if (!['public','scene','party'].includes(channel)) throw fail('未知频道');
      ops.push({
        type: 'chat.append',
        payload: {
          event: 'narration',
          channel, ...(channel === 'party' ? { groupId: asString(args.groupId, 'groupId', { maxLength: 160 }) } : {}),
          text: displayText,
          data: {
            kind: 'narration',
            visibility: rawVisibility,
            ...(speaker ? { speaker } : {}),
          },
        },
      });
      summary = {
        tool: 'post_narration',
        ...(speaker ? { speaker } : {}),
        text: displayText,
        visibility: rawVisibility,
      };
      return { ops, summary };
    }

    if (toolName === 'spend_resource') {
      const worldV2 = activeWorldV2(state);
      const { actor, target, token } = actorTarget(worldV2, scene, args, draftState);
      const delta = args.delta !== undefined && args.delta !== null
        ? Math.trunc(asFiniteNumber(Number(args.delta), 'delta', { min: -999, max: 999 }))
        : -1;
      if (delta === 0) throw fail('delta 不能为 0');

      const hasSpell = args.spellLevel !== undefined && args.spellLevel !== null;
      const hasResource = typeof args.resourceId === 'string' && args.resourceId.trim().length > 0;
      const hasItem = typeof args.itemId === 'string' && args.itemId.trim().length > 0;
      if (args.use !== undefined || args.equipped !== undefined) {
        if (!hasItem || args.unlimited !== undefined || args.delta !== undefined ||
            (args.use !== undefined ? args.use !== true || args.equipped !== undefined : typeof args.equipped !== 'boolean'))
          throw fail('使用或装备物品时须仅指定 itemId 与 use:true 或 equipped');
      }
      if (args.unlimited !== undefined && (typeof args.unlimited !== 'boolean' || !hasItem || args.delta !== undefined)) {
        throw fail('unlimited 只能与 itemId 配合使用且不能指定 delta');
      }
      const targetKinds = [hasSpell, hasResource, hasItem].filter(Boolean).length;
      if (targetKinds !== 1) {
        throw fail('请在 spellLevel、resourceId、itemId 中恰好指定一项');
      }

      const actorName = actor.name || String(actor.id);
      let resourceKind = '';
      let targetLabel = '';
      let targetKey = null;

      if (hasSpell) {
        if (worldRule(state.preferences.worldV2)?.capabilities?.casting === false) {
          throw fail('当前规则不使用法术位，请改用 resourceId 或 itemId', 'spell_ruleset');
        }
        const level = Math.trunc(asFiniteNumber(Number(args.spellLevel), 'spellLevel', { min: 0, max: 9 }));
        ops.push({
          type: 'actor.runtime.perform',
          payload: {
            ...target,
            operation: { type: 'spellSlot.step', level, amount: delta,
              ...(args.castingSourceId !== undefined ? { castingSourceId: asString(args.castingSourceId, 'castingSourceId', { maxLength: 160 }) } : {}),
              ...(args.poolId !== undefined ? { poolId: asString(args.poolId, 'poolId', { maxLength: 160 }) } : {}) },
          },
        });
        resourceKind = 'spellSlot';
        targetKey = level;
        targetLabel = `${level} 环法术位`;
      } else if (hasResource) {
        const resourceId = asString(args.resourceId, 'resourceId', { maxLength: 160 });
        ops.push({
          type: 'actor.runtime.perform',
          payload: {
            ...target,
            operation: { type: 'resource.step', resourceId, amount: delta },
          },
        });
        resourceKind = 'resource';
        targetKey = resourceId;
        const foundRes = (actor.system?.resources || []).find(r => String(r?.id) === resourceId)
          || (actor.system?.runtime?.customResources || []).find(r => String(r?.id) === resourceId);
        targetLabel = foundRes?.name || resourceId;
      } else {
        const itemId = asString(args.itemId, 'itemId', { maxLength: 160 });
        const inv = Array.isArray(actor.system?.inventory) ? actor.system.inventory : [];
        const key = JSON.stringify([target.actorId, token?.actorLink === false ? token.id : null, itemId]);
        const foundItem = draftState?.inventory.get(key) ?? inv.find(entry => String(entry?.id) === itemId);
        if (args.use === true || args.equipped !== undefined) {
          if (!foundItem) throw fail('背包中找不到物品', 'item_not_found');
          const operation = args.use ? { type:'item.use', itemId } : { type:'item.toggle-equip', itemId, equipped:args.equipped };
          ops.push({ type:'actor.runtime.perform', payload:{ ...target, operation } });
          if (args.use) recordDraftConsumption(draftState, key, foundItem, 1);
          else draftState?.inventory.set(key, { ...foundItem, equipped: args.equipped });
          const verb = args.use ? '使用' : args.equipped ? '装备' : '卸下';
          ops.push({ type:'chat.append', payload:{ event:'combat', data:{ ...target },
            text:args.narration ? asString(args.narration,'narration') : actorName + ' ' + verb + '「' + foundItem.name + '」' } });
          return { ops, summary:{ tool:toolName, ...target, ...operation } };
        }
        if (args.unlimited !== undefined) {
          if (!foundItem) throw fail('背包中找不到物品', 'item_not_found');
          const item = { ...structuredClone(foundItem), unlimited: args.unlimited };
          ops.push({ type: 'actor.runtime.perform', payload: { ...target, operation: { type: 'item.upsert', item } } });
          draftState?.inventory.set(key, item);
          return { ops, summary: { tool: toolName, ...target, itemId, unlimited: args.unlimited } };
        }
        if (delta < 0 && foundItem?.unlimited === true) {
          ops.push({ type: 'chat.append', payload: {
            event: 'combat', data: { ...target },
            text: args.narration ? asString(args.narration, 'narration') : `${actorName} 使用「${foundItem.name || itemId}」（免耗）`,
          } });
          return { ops, summary: { tool: toolName, ...target, resourceKind: 'item', target: itemId, delta: 0, requestedDelta: delta, unlimited: true } };
        }
        const bypassAmmo = Boolean(
          delta < 0
          && foundItem?.category === 'ammo'
          && isInfiniteAmmoEnabled({ worldSettings: worldV2?.settings }),
        );
        if (bypassAmmo) {
          const defaultLog = `${actorName} 发射了 ${Math.abs(delta)} 发「${foundItem?.name || itemId}」（无限弹药模式，未扣除库存）`;
          ops.push({
            type: 'chat.append',
            payload: {
              event: 'combat',
              text: args.narration ? asString(args.narration, 'narration') : defaultLog,
            },
          });
          summary = {
            tool: 'spend_resource',
            ...target,
            actorName,
            resourceKind: 'ammo',
            target: itemId,
            delta: 0,
            requestedDelta: delta,
            infiniteAmmo: true,
          };
          return { ops, summary };
        }
        if (delta < 0) {
          ops.push({
            type: 'actor.runtime.perform',
            payload: {
              ...target,
              operation: { type: 'item.consume', itemId, amount: Math.abs(delta) },
            },
          });
          recordDraftConsumption(draftState, key, foundItem, Math.abs(delta));
        } else {
          if (!foundItem) throw fail(`角色「${actorName}」背包中找不到物品：${itemId}`, 'item_not_found');
          const nextItem = structuredClone(foundItem);
          if (nextItem.charges && Number(nextItem.charges.max) > 0) {
            nextItem.charges.current = Math.min(
              Number(nextItem.charges.max),
              Math.max(0, Number(nextItem.charges.current ?? 0) + delta),
            );
          } else {
            nextItem.quantity = Math.max(0, Number(nextItem.quantity ?? 0) + delta);
          }
          ops.push({
            type: 'actor.runtime.perform',
            payload: {
              ...target,
              operation: { type: 'item.upsert', item: nextItem },
            },
          });
          draftState?.inventory.set(key, nextItem);
        }
        resourceKind = 'item';
        targetKey = itemId;
        targetLabel = foundItem?.name || itemId;
      }

      const defaultLog = `${actorName} ${delta < 0 ? '消耗' : '恢复'}了 ${Math.abs(delta)} 点「${targetLabel}」`;
      ops.push({
        type: 'chat.append',
        payload: {
          event: 'combat',
          text: args.narration ? asString(args.narration, 'narration') : defaultLog,
        },
      });
      summary = {
        tool: 'spend_resource',
        ...target,
        actorName,
        resourceKind,
        target: targetKey,
        delta,
      };
      return { ops, summary };
    }

    if (toolName === 'rest_actor') {
      const worldV2 = activeWorldV2(state);
      const kind = args.kind ?? 'long';
      if (!['short', 'long'].includes(kind)) throw fail('kind 必须为 short 或 long');
      const rawIds = Array.isArray(args.actorIds) && args.actorIds.length
        ? args.actorIds
        : (args.actorId ? [args.actorId] : []);
      if (!rawIds.length) throw fail('请提供至少一个 actorIds');
      const restedActors = [];
      const alreadyRested = [];
      const ruleset = getRuleset();
      const scope = worldV2?.ruleset && ruleset && bindWorldRules(worldV2, ruleset);
      const ids = new Set(rawIds.map(id => asString(id, 'actorIds[]', { maxLength: 160 })));
      for (const actorId of ids) {
        const actor = findActor(worldV2, actorId, draftState);
        if (!actor) throw fail(`找不到角色：${actorId}`, 'actor_not_found');
        const operation = { type: `rest.${kind}` };
        // A no-op actor would reject the entire atomic group. Only preflight
        // stand-alone rests, since earlier batch operations may change HP.
        if (!draftState && ids.size > 1 && ruleset?.actor?.applyRuntimeOperation
          && previewActorOperation(actor, operation, { ruleset, scope }).blocked === 'already_rested') {
          alreadyRested.push(actorId);
          continue;
        }
        ops.push({ type: 'actor.runtime.perform', payload: { actorId, operation } });
        restedActors.push({ actorId: String(actor.id), name: actor.name || String(actor.id) });
      }
      if (!restedActors.length) throw fail('所选角色没有需要恢复的项目', 'already_rested');
      const namesText = restedActors.map(a => a.name).join('、');
      ops.push({
        type: 'chat.append',
        payload: {
          event: 'healing',
          data: { actorIds: restedActors.map(a => a.actorId) },
          text: args.narration ? asString(args.narration, 'narration') : `${namesText} 完成了${kind === 'short' ? '短休' : '长休'}。`,
        },
      });
      summary = {
        tool: 'rest_actor',
        kind,
        alreadyRested,
        actorIds: restedActors.map(a => a.actorId),
        actors: restedActors,
      };
      return { ops, summary };
    }

    if (toolName === 'set_token_visibility') {
      const tokenId = asString(args.tokenId, 'tokenId', { maxLength: 160 });
      const token = findToken(scene, tokenId, draftState);
      const visibility = asString(args.visibility, 'visibility', { maxLength: 16 }).toLowerCase();
      if (!TOKEN_VISIBILITY_MODES.includes(visibility)) {
        throw fail(`visibility 必须是 ${TOKEN_VISIBILITY_MODES.join(' / ')}`, 'invalid_argument');
      }
      ops.push({
        type: 'token.access.patch',
        payload: {
          sceneId: String(scene.id),
          tokenId: String(token.id),
          patch: { visibility: { mode: visibility } },
        },
      });
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'set_token_visibility',
        sceneId: String(scene.id),
        tokenId: String(token.id),
        name: token.name || String(token.id),
        visibility,
      };
      return { ops, summary };
    }

    if (toolName === 'add_marker') {
      const x = asFiniteNumber(Number(args.x), 'x');
      const y = asFiniteNumber(Number(args.y), 'y');
      const label = asString(args.label, 'label', { maxLength: 80 });
      const kind = args.kind !== undefined
        ? asString(args.kind, 'kind', { maxLength: 24 }).toLowerCase()
        : 'note';
      if (!MARKER_KINDS.includes(kind)) {
        throw fail(`kind 必须是 ${MARKER_KINDS.join(' / ')}`, 'invalid_argument');
      }
      const defaultVis = kind === 'trap' ? 'gm' : 'public';
      const visibility = args.visibility !== undefined
        ? asString(args.visibility, 'visibility', { maxLength: 16 }).toLowerCase()
        : defaultVis;
      if (!['public', 'gm', 'party'].includes(visibility)) {
        throw fail('visibility 必须是 public、gm 或 party', 'invalid_argument');
      }
      const markerId = args.markerId
        ? asString(args.markerId, 'markerId', { maxLength: 160 })
        : `marker-${randomUUID().slice(0, 8)}`;
      const description = args.description !== undefined
        ? asString(args.description, 'description', { required: false, maxLength: 1000 })
        : '';
      const marker = {
        id: markerId,
        kind,
        name: label,
        x,
        y,
        ...(description ? { description } : {}),
        visibility: { mode: visibility, userIds: [] },
      };
      ops.push({
        type: 'marker.upsert',
        payload: { sceneId: String(scene.id), marker },
      });
      if (draftState?.addedMarkersByScene) {
        const sid = String(scene.id);
        if (!draftState.addedMarkersByScene.has(sid)) draftState.addedMarkersByScene.set(sid, new Map());
        draftState.addedMarkersByScene.get(sid).set(markerId, marker);
        draftState.removedMarkerIdsByScene?.get(sid)?.delete(markerId);
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'narration', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'add_marker',
        sceneId: String(scene.id),
        markerId,
        label,
        kind,
        position: { x, y },
        visibility,
      };
      return { ops, summary };
    }

    if (toolName === 'remove_marker') {
      const markerId = asString(args.markerId, 'markerId', { maxLength: 160 });
      const sid = String(scene.id);
      const removedSet = draftState?.removedMarkerIdsByScene?.get(sid);
      const addedMap = draftState?.addedMarkersByScene?.get(sid);
      const existsInScene = (scene.markers || []).some(m => String(m?.id) === markerId)
        && !(removedSet && removedSet.has(markerId));
      const existsInDraft = Boolean(addedMap && addedMap.has(markerId));
      if (!existsInScene && !existsInDraft) {
        throw fail(`在场景「${scene.name || scene.id}」中找不到标记：${markerId}`, 'marker_not_found');
      }
      ops.push({
        type: 'marker.delete',
        payload: { sceneId: sid, markerId },
      });
      if (draftState?.removedMarkerIdsByScene) {
        if (!draftState.removedMarkerIdsByScene.has(sid)) draftState.removedMarkerIdsByScene.set(sid, new Set());
        draftState.removedMarkerIdsByScene.get(sid).add(markerId);
        draftState.addedMarkersByScene?.get(sid)?.delete(markerId);
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'narration', text: asString(args.narration, 'narration') } });
      }
      summary = {
        tool: 'remove_marker',
        sceneId: sid,
        markerId,
      };
      return { ops, summary };
    }

    throw fail(`不支持的写入工具：${toolName}`);
  }

  async function callTool(name, rawArgs = {}) {
    if (isReadOnly && (!READONLY_TOOL_SET.has(name) || !validQuery(name, rawArgs))) {
      throw fail(`当前 MCP 处于只读模式（RPGMAP_MCP_READONLY=1），拒绝执行写入工具：${name}`, 'mcp_readonly');
    }

    // Capture the origin before any await. The server checks it again inside
    // the serialized commit. A switch in the batch changes only its draft.
    const worldSnapshot = name === 'roll_dice' && !rawArgs?.postToChat && rawArgs?.skillId === undefined ? null : getWorld();
    const state = worldSnapshot?.state;
    const sceneOrigin = { worldId: worldSnapshot?.worldId, activeSceneId: state?.preferences?.worldV2?.activeSceneId };
    const commit = async request => {
      if (isReadOnly) throw fail('只读模式禁止写入', 'mcp_readonly');
      const nonce = `mcp-${randomUUID()}`;
      const moving = movementKind(request.operations || []);
      if (moving) sceneOrigin.expectedRevision = worldSnapshot.revision;
      const operationId = moving ? bindMovementId(worldSnapshot.revision, nonce) : nonce;
      const result = await commitOperations({ ...request, operationId, sceneOrigin });
      return { ...result, operationId };
    };

    if (name === 'roll_dice') {
      const args = asObject(rawArgs || {}, 'arguments');
      const postToChat = args.postToChat === true;
      if (postToChat && isReadOnly) {
        throw fail('当前 MCP 处于只读模式（RPGMAP_MCP_READONLY=1），不允许将掷骰结果写入聊天栏（请将 postToChat 设为 false）', 'mcp_readonly');
      }
      const items = [];
      const skillCheck = args.skillId !== undefined;
      if (!skillCheck && args.skillUse !== undefined) throw fail('选择检定用途时需要 skillId','invalid_argument');
      if (skillCheck) {
        if (args.expression != null || args.expressions != null || args.mode && !['auto','d20'].includes(args.mode))
          throw fail('技能检定由系统计算，请勿混用骰式或其他检定模式','invalid_argument');
        const rules = getRuleset?.();
        const skillDie = rules?.catalogue?.tools?.skillDie;
        if (!skillDie) throw fail('当前规则未声明技能检定','unsupported_ruleset');
        const {actor, token} = actorTarget(activeWorldV2(state),findScene(state,args.sceneId),args);
        const { byId } = resolveStatusCatalog(state);
        const effects = activeEffects(actor,token,rules,byId);
        const skills = rules.actor.derive(actor,{effects}).checks.skills;
        const row = skills.find(skill=>skill.id===args.skillId);
        if (!row) throw fail('请从角色当前技能中选取 skillId','invalid_argument');
        const use = args.skillUse == null ? row : row.uses?.find(u=>u.id===args.skillUse);
        if (!use) throw fail('该技能当前没有此用途，请重新读取角色卡','invalid_argument');
        const bonus = use.total;
        items.push({label: row.name + (use === row ? '检定':' · '+use.label),
          expression:skillDie+(bonus>0?'+'+bonus:bonus<0?String(bonus):'')});
        sceneOrigin.expectedRevision = worldSnapshot.revision;
      } else if (Array.isArray(args.expressions) && args.expressions.length > 0) {
        if (args.expressions.length > 16) throw fail('单次最多支持 16 组掷骰表达式');
        for (let i = 0; i < args.expressions.length; i += 1) {
          const entry = args.expressions[i];
          if (typeof entry === 'string') {
            items.push({ label: null, expression: entry });
          } else {
            const obj = asObject(entry, `expressions[${i}]`);
            items.push({
              label: obj.label ? asString(obj.label, `expressions[${i}].label`, { required: false, maxLength: 80 }) : null,
              expression: asString(obj.expression, `expressions[${i}].expression`, { maxLength: 120 }),
            });
          }
        }
      } else if (args.expression) {
        items.push({
          label: args.label ? asString(args.label, 'label', { required: false, maxLength: 80 }) : null,
          expression: asString(args.expression, 'expression', { maxLength: 120 }),
        });
      } else {
        throw fail('请提供 expression 或 expressions');
      }

      const requestedMode = typeof args.mode === 'string' && args.mode.trim() ? args.mode.trim() : 'auto';
      const target = args.target === undefined || args.target === null ? null : asFiniteNumber(Number(args.target), 'target');
      const threshold = args.threshold === undefined || args.threshold === null ? null : asFiniteNumber(Number(args.threshold), 'threshold');
      const activeRuleset = typeof getRuleset === 'function' ? getRuleset() : null;
      const results = items.map(item => {
        const rolled = rollWithRules(item.expression, {
          ruleset: activeRuleset,
          mode: requestedMode,
          target,
          threshold,
          ...(args.explodeOnTen!==undefined && {explodeOnTen: args.explodeOnTen === true}),
          extraSuccessOnTen: args.extraSuccessOnTen === true,
          rng: randomInt,
        });
        return {
          ...(item.label ? { label: item.label } : {}),
          ...rolled,
        };
      });
      const grandTotal = results.reduce((sum, r) => sum + r.total, 0);
      const label = args.label ? asString(args.label, 'label', { required: false, maxLength: 120 }) : null;
      const rawVisibility = args.visibility !== undefined
        ? asString(args.visibility, 'visibility', { required: false, maxLength: 16 })
        : null;
      if (rawVisibility && !['public', 'gm', 'blind'].includes(rawVisibility)) {
        throw fail('visibility 必须为 public、gm 或 blind', 'invalid_argument');
      }
      const blind = args.blind === true || rawVisibility === 'gm' || rawVisibility === 'blind';
      const visibility = blind ? 'gm' : 'public';

      let receipt = null;
      if (postToChat) {
        const parts = results.map(r => formatRollSummary(r, { label: r.label || '', blind }));
        const chatText = `${label && results.length > 1 ? `${label}：` : ''}${parts.join('；')}${results.length > 1 ? `（总计 ${grandTotal}）` : ''}`;
        const chatData = results.length === 1
          ? {
            kind: 'dice-roll',
            visibility,
            ...(label ? { label } : {}),
            roll: results[0],
            evaluation: results[0].evaluation,
            results,
            grandTotal,
          }
          : {
            kind: 'dice-roll-batch',
            visibility,
            ...(label ? { label } : {}),
            results,
            grandTotal,
          };
        receipt = await commit({
          operations: [{
            type: 'chat.append',
            payload: {
              event: 'roll',
              text: chatText,
              data: chatData,
            },
          }],
          sourceLabel: 'MCP:roll_dice',
        });
      }

      return toolJsonResult({
        status: postToChat ? 'committed' : 'rolled',
        ...(label ? { label } : {}),
        ...(results.length === 1 ? { result: results[0] } : {}),
        results,
        total: results.length === 1 ? results[0].total : grandTotal,
        grandTotal,
        postedToChat: postToChat,
        blind,
        visibility,
        ...(receipt ? { revision: receipt.revision, operationId: receipt.operationId } : {}),
      });
    }

    if (name === 'spawn_token' && rawArgs?.encounter !== undefined) {
      const args = asObject(rawArgs, 'arguments');
      const scene = findScene(state, args.sceneId, null, true);
      if (!Array.isArray(args.encounter) || !args.encounter.length || args.encounter.length > MAX_ENCOUNTER_SIZE) {
        throw fail('请选择 1 至 16 组图鉴条目');
      }
      if (args.preview !== undefined && typeof args.preview !== 'boolean') throw fail('preview 应为布尔值');
      const rulesetId = resolveCompendiumRulesetId(null, state);
      const store = resolveCompendiumStore();
      const groups = [];
      for (const group of args.encounter) {
        const itemId = asString(group?.itemId, 'itemId', { maxLength:160 });
        const packId = group?.packId === undefined ? '' : asString(group.packId, 'packId', { maxLength:64 });
        const found = await store.getItem({ rulesetId, packId, itemId });
        if (found?.category !== 'monsters') throw fail('图鉴中找不到指定生物', 'monster_not_found');
        groups.push({ item:found.item, source:found.source, count:group.count ?? 1 });
      }
      const { operations, tokens } = planEncounter({
        world: activeWorldV2(state), map:getMapForScene(scene), ruleset:getRuleset(), role:'gm', sceneId:scene.id, groups,
        x:args.x, y:args.y, floorId:args.floorId, formation:args.formation, ownerTokenId:args.ownerTokenId,
        affiliationType:args.affiliationType, controllerPlayerId:args.controllerPlayerId,
        users:getEncounterUsers(), visibility:args.visibility,
      });
      const placements = tokens.map(t => ({ name:t.name, x:t.x, y:t.y, floorId:t.floorId, visibility:t.visibility.mode,
        ...!args.preview && { tokenId:t.id, actorId:t.actorId }, ...t.affiliationType && { affiliationType:t.affiliationType, ownerActorId:t.ownerActorId } }));
      if (args.preview) return toolJsonResult({ status:'preview', sceneId:scene.id, placements });
      if (args.narration) operations.push({ type:'chat.append', payload:{ event:'combat', text:asString(args.narration, 'narration') } });
      const receipt = await commit({ operations, sourceLabel:'MCP:spawn_token' });
      return toolJsonResult({ status:'committed', sceneId:scene.id, operationId:receipt.operationId, revision:receipt.revision, placements });
    }

    if (name === 'search_compendium') {
      const args = asObject(rawArgs || {}, 'arguments');
      const query = args.query !== undefined ? asString(args.query, 'query', { required: false, maxLength: 200 }) : '';
      const category = args.category !== undefined ? asString(args.category, 'category', { required: false, maxLength: 32 }) : '';
      const packId = args.packId !== undefined ? asString(args.packId, 'packId', { required: false, maxLength: 64 }) : '';
      const spellLevel = args.spellLevel !== undefined && args.spellLevel !== null
        ? Math.trunc(asFiniteNumber(Number(args.spellLevel), 'spellLevel', { min: 0, max: 9 }))
        : null;
      const limit = args.limit !== undefined && args.limit !== null
        ? clamp(Math.floor(asFiniteNumber(Number(args.limit), 'limit', { min: 1, max: 50 })), 1, 50)
        : 20;
      const rulesetId = resolveCompendiumRulesetId(args.rulesetId, state);
      const store = resolveCompendiumStore();
      const offset = Math.floor(asFiniteNumber(args.offset ?? 0, 'offset', { min: 0 }));
      const filters = Object.fromEntries(['group', 'spellClass', 'spellMode', 'school', 'element', 'book', 'cr', 'creatureType', 'bestiaryKind'].filter(key => args[key] != null)
        .map(key => [key, asString(args[key], key, { maxLength: 64 })]));
      if (args.includeIndex !== undefined && typeof args.includeIndex !== 'boolean') throw fail('includeIndex 必须为布尔值');
      const found = await store.search({ rulesetId, packId, category, spellLevel, q: query, limit, offset,
        ...(args.includeIndex ? { includeIndex: true } : {}), ...filters });
      const compactItems = (found.items || []).slice(0, limit).map(entry => {
        const rawSummary = String(entry.summary || '');
        const summary = rawSummary.length > COMPENDIUM_SUMMARY_MAX_LENGTH
          ? `${rawSummary.slice(0, COMPENDIUM_SUMMARY_MAX_LENGTH - 1)}…`
          : rawSummary;
        return {
          packId: entry.packId,
          id: entry.id,
          name: entry.name,
          category: entry.category,
          ...entry.category === 'monsters' && { cr:entry.cr, creatureType:entry.creatureType, bestiaryKind:entry.bestiaryKind },
          ...(entry.book ? { book: entry.book } : {}),
          ...(entry.element ? { element: entry.element, elements: entry.elements } : {}),
          spellLevel: entry.spellLevel ?? null,
          ...entry.category === 'spells' && { spellLevels: entry.spellLevels, englishName: entry.englishName,
            school: entry.school, spellMode: entry.spellMode },
          summary,
        };
      });
      return toolJsonResult({
        rulesetId: found.rulesetId,
        total: found.total,
        offset,
        returned: compactItems.length,
        ...(found.categoryIndex ? { categoryIndex: found.categoryIndex } : {}),
        items: compactItems,
      });
    }

    if (name === 'get_compendium_item') {
      const args = asObject(rawArgs || {}, 'arguments');
      const itemId = asString(args.itemId, 'itemId', { maxLength: 160 });
      const packId = args.packId !== undefined ? asString(args.packId, 'packId', { required: false, maxLength: 64 }) : '';
      const rulesetId = resolveCompendiumRulesetId(args.rulesetId, state);
      const store = resolveCompendiumStore();
      const found = await store.getItem({ rulesetId, packId, itemId });
      if (!found) {
        throw fail(`未找到合集条目：${packId ? `${packId}/` : ''}${itemId}（规则集 ${rulesetId}）`, 'compendium_item_not_found');
      }
      return toolJsonResult({
        packId: found.packId,
        packName: found.packName,
        rulesetId: found.rulesetId,
        source: found.source,
        category: found.category,
        spellLevel: found.spellLevel ?? null,
        ...(getRuleset()?.id === rulesetId && { binding: getRuleset()?.actor?.ruleCards?.binding?.(found.category, found.item) || undefined }),
        item: found.item,
      });
    }

    if (name === 'manage_affiliation') {
      const args = asObject(rawArgs, 'arguments');
      const scene = findScene(state, args.sceneId, null, true);
      const plan = affiliationPlan({ args, scene, world: activeWorldV2(state), revision: worldSnapshot.revision,
        users: getEncounterUsers(), map: getMapForScene(scene) });
      if (!plan.operation) return toolJsonResult(plan.summary);
      sceneOrigin.expectedRevision = worldSnapshot.revision;
      const receipt = await commit({ operations: [plan.operation], sourceLabel: 'MCP · 附属物' });
      return toolJsonResult({ ...plan.summary, status: 'committed', operationId: receipt.operationId, revision: receipt.revision });
    }

    if (name === 'review_actor_edit') {
      const plan = reviewRequest(worldSnapshot, asObject(rawArgs, 'arguments'));
      if (plan.summary) return toolJsonResult(plan.summary);
      sceneOrigin.expectedRevision = worldSnapshot.revision;
      const receipt = await commit({ operations: [plan.operation], sourceLabel: 'MCP · 改卡审批' });
      return toolJsonResult({ ...receipt.results[0], operationId: receipt.operationId, revision: receipt.revision });
    }

    if (name === 'weapon_attack') {
      const args = asObject(rawArgs, 'arguments');
      const scene = findScene(state, args.sceneId, null, true);
      const request = weaponRequest(args, scene.id);
      const previewId = previewKey(worldSnapshot, ['weapon', request]);
      if (args.action === 'preview') {
        const preview = previewWeaponAttack(state, request, {
          mapPackage: getMapForScene(scene), ruleset: getRuleset(), source: MCP_VIEWER,
        });
        return toolJsonResult({ status: 'preview', revision: worldSnapshot.revision, ...preview, previewId });
      }
      const payload = { ...request };
      if (args.action === 'resolve') {
        const prior = weaponReplay(worldSnapshot, args, request);
        if (prior) return toolJsonResult(prior);
        requirePreview(args, previewId);
        Object.assign(payload, { action: 'resolve', resolutionId: 'weapon-' + previewId, previewRevision: worldSnapshot.revision });
      }
      sceneOrigin.expectedRevision = worldSnapshot.revision;
      const receipt = await commit({ operations: [{ type: 'scene.weapon', payload }], sourceLabel: 'MCP · 武器攻击' });
      const result = receipt.results?.find(row => row.resolutionId === payload.resolutionId);
      return toolJsonResult({ ...payload, ...result, operationId: receipt.operationId, revision: receipt.revision });
    }

    if (name === 'preview_rule_card' || name === 'apply_rule_card') {
      const args = asObject(rawArgs, 'arguments');
      const applying = name === 'apply_rule_card';
      const ruleset = getRuleset();
      const scene = findScene(state, args.sceneId);
      const { actor, token, target } = actorTarget(activeWorldV2(state), scene, args);
      const effects = activeEffects(actor, token, ruleset, resolveStatusCatalog(state).byId);
      const use = ['use', 'undo'].includes(args.action);
      const bulk = ['import', 'export', 'replace', 'remove', 'catalog','held','manage','update'].includes(args.action);
      if (!['catalog','held'].includes(args.action) && ['kind','query','ref','offset','limit'].some(key => args[key] !== undefined))
        throw fail('检索参数仅用于 catalog');
      if (!bulk && ['instanceId','overrides','selections','change'].some(key=>args[key]!==undefined)) throw fail('请指定通用卡操作');
      if (!use && !bulk && ['pack', 'part', 'energyType', 'effectChoice', 'actionId', 'resolutionId', 'targetIds', 'targetPoint', 'headingDeg', 'castingSourceId', 'preparedSlotId', ...Object.keys(castingFields), ...Object.keys(spellTargetFields)]
        .some(key => args[key] !== undefined)) throw fail('请指定对应的卡包或主动卡操作');
      const input = { args, applying, snapshot: worldSnapshot, service: ruleset?.actor?.ruleCards,
        library:ruleset?.actor?.cardLibrary, actor, token, target, effects };
      const plan = use ? useCardPlan({ ...input, context: { ruleset, mapPackage: getMapForScene(scene), source: MCP_VIEWER } })
        : bulk ? packPlan(input) : planCard(input);
      if (!applying || plan.replay) return toolJsonResult(plan.summary);
      sceneOrigin.expectedRevision = worldSnapshot.revision;
      const receipt = await commit({ operations: [plan.operation], sourceLabel: 'MCP · 规则卡' });
      if (use) {
        const current = getWorld();
        const id = plan.operation.payload.resolutionId;
        const outcome = current.worldId === worldSnapshot.worldId ? cardReceipt(current, id) : {};
        return toolJsonResult({ ...receipt.results.find(r => r.resolutionId === id), ...outcome,
          operationId: receipt.operationId, revision: receipt.revision });
      }
      return toolJsonResult({ ...plan.summary, status: 'committed', operationId: receipt.operationId, revision: receipt.revision });
    }

    if (name === 'get_actor_sheet') {
      const args = asObject(rawArgs || {}, 'arguments');
      const worldV2 = activeWorldV2(state);
      const activeRuleset = typeof getRuleset === 'function' ? getRuleset() : null;
      const { byId } = resolveStatusCatalog(state);
      const scene = findScene(state, args.sceneId);
      const resolved = actorTarget(worldV2, scene, args);
      const { actor } = resolved;
      const token = resolved.token || (scene.tokens || []).find(t =>
        t.actorLink !== false && String(t.actorId) === String(actor.id)) || null;
      const summary = buildActorSheetSummary(actor, token, activeRuleset, byId, {
        worldSettings: worldV2?.settings || null,
        includeSources: args.includeSources === true, fear: args.fear === true,
      });
      return toolJsonResult({
        revision: worldSnapshot.revision,
        worldId: worldSnapshot.worldId,
        rulesetId: worldV2?.ruleset?.id || activeRuleset?.id || null,
        ...summary,
      });
    }

    if (name === 'grant_compendium_item') {
      const args = asObject(rawArgs || {}, 'arguments');
      const worldV2 = activeWorldV2(state);
      const { actor, target } = actorTarget(worldV2, findScene(state, args.sceneId), args);
      const rulesetId = resolveCompendiumRulesetId(null, state);
      if (resolveCompendiumRulesetId(args.rulesetId, state) !== rulesetId) {
        throw fail('只能赋予当前世界规则集的条目', 'compendium_ruleset_mismatch');
      }
      if (args.customItem != null && args.itemId != null) throw fail('请在 itemId 和 customItem 中选择一项');

      let resolvedCategory = '';
      let payloadItem = null;
      let resolvedPackId = null;
      let resolvedItemId = '';
      let resolvedItemName = '';

      if (args.customItem && typeof args.customItem === 'object' && !Array.isArray(args.customItem)) {
        const rawCustom = structuredClone(args.customItem);
        resolvedItemName = asString(rawCustom.name || '剧情物品', 'customItem.name', { maxLength: 120 });
        resolvedItemId = rawCustom.id
          ? asString(String(rawCustom.id), 'customItem.id', { maxLength: 160 })
          : `custom-${randomUUID().slice(0, 8)}`;
        rawCustom.id = resolvedItemId;
        rawCustom.name = resolvedItemName;
        const catCandidate = String(args.category || rawCustom.category || 'items').trim().toLowerCase();
        if (!['spells', 'actions', 'items', 'features'].includes(catCandidate)) {
          throw fail(`customItem 分类不支持：${catCandidate}（仅支持 spells / actions / items / features）`, 'unsupported_grant_category');
        }
        resolvedCategory = catCandidate;
        // Collection categories use plurals. Action definitions have their own
        // singular kind and inventory entries may carry a subtype such as ammo.
        if (rawCustom.category === catCandidate) delete rawCustom.category;
        if (catCandidate === 'spells') rawCustom.category = 'spell';
        if (catCandidate === 'actions') rawCustom.category ??= 'ability';
        if (worldRule(state.preferences.worldV2)?.statuses?.bonusStacking && ['items', 'features'].includes(catCandidate) && rawCustom.modifiers !== undefined) {
          if (!Array.isArray(rawCustom.modifiers) || rawCustom.modifiers.some(m => !m || typeof m.target !== 'string'
              || !Number.isFinite(m.value) || !STATUS_CHANGE_MODES.has(m.mode ?? 'add')
              || (m.bonusType !== undefined && !normalizeBonusType(m.bonusType)))) {
            throw fail('请核对 modifiers 中的目标属性、数值、方式和加值类型');
          }
          rawCustom.modifiers = validateStatusDefinitionForActors({ changes: rawCustom.modifiers }, [actor], getRuleset()).changes;
        }
        payloadItem = rawCustom;
      } else {
        const itemId = asString(args.itemId, 'itemId', { maxLength: 160 });
        const packId = args.packId !== undefined ? asString(args.packId, 'packId', { required: false, maxLength: 64 }) : '';
        const store = resolveCompendiumStore();
        const found = await store.getItem({ rulesetId, packId, itemId });
        if (!found) {
          throw fail(`未找到合集条目：${packId ? `${packId}/` : ''}${itemId}（规则集 ${rulesetId}）`, 'compendium_item_not_found');
        }
        if (found.rulesetId && found.rulesetId !== rulesetId) {
          throw fail('合集条目与当前世界规则集不符', 'compendium_ruleset_mismatch');
        }
        resolvedCategory = found.category;
        payloadItem = structuredClone(found.item);
        resolvedPackId = found.packId;
        resolvedItemId = found.id;
        resolvedItemName = found.name;
      }

      const ops = [];
      const options = Object.fromEntries(['choice','weaponActionId','castingSourceId'].filter(key => args[key] !== undefined)
        .map(key => [key, asString(args[key], key, { maxLength: 180 })]));
      const grant = resolvedPackId && getRuleset()?.actor?.ruleCards?.grant?.(actor, resolvedCategory, payloadItem, options);
      if (!grant && Object.keys(options).length) throw fail('只有内置规则卡可指定这些选项', 'invalid_rule_card');
      if (grant) {
        if (!grant.changed) throw fail('角色已拥有相同规则，未重复添加', 'duplicate_rule_card');
        ops.push({ type: 'actor.runtime.perform', payload: { ...target, operation: grant.operation } });
      } else if (resolvedCategory === 'spells' || resolvedCategory === 'actions') {
        ops.push({
          type: 'actor.action.upsert',
          payload: { ...target, action: payloadItem },
        });
      } else if (resolvedCategory === 'items') {
        ops.push({
          type: 'actor.runtime.perform',
          payload: { ...target, operation: { type: 'item.upsert', item: payloadItem, ...(resolvedPackId ? { grant: true } : {}) } },
        });
      } else if (resolvedCategory === 'features') {
        ops.push({
          type: 'actor.runtime.perform',
          payload: { ...target, operation: { type: 'feature.upsert', feature: payloadItem } },
        });
      } else {
        throw fail(`合集分类「${resolvedCategory}」不支持直接赋予角色卡`, 'unsupported_grant_category');
      }
      if (args.narration) {
        ops.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      const committed = await commit({
        operations: ops,
        sourceLabel: 'MCP:grant_compendium_item',
      });
      return toolJsonResult({
        status: 'committed',
        operationId: committed.operationId,
        revision: committed?.revision ?? null,
        tool: 'grant_compendium_item',
        ...target,
        actorName: actor.name || String(actor.id),
        packId: resolvedPackId,
        itemId: resolvedItemId,
        itemName: resolvedItemName,
        category: resolvedCategory,
        custom: resolvedPackId === null,
        ...(grant && { ruleCards: grant.pack, summary: grant.rows }),
        operationType: ops[0].type,
      });
    }

    if (name === 'award_xp') {
      const args = asObject(rawArgs || {}, 'arguments');
      const worldV2 = activeWorldV2(state);
      const activeRuleset = typeof getRuleset === 'function' ? getRuleset() : null;
      if (worldV2?.ruleset && activeRuleset) bindWorldRules(worldV2, activeRuleset);
      if (!activeRuleset?.progression?.supported) {
        throw fail('当前规则集尚未声明 XP 与升级成长契约', 'progression_not_supported');
      }
      const rawIds = Array.isArray(args.actorIds) && args.actorIds.length
        ? args.actorIds
        : (worldV2.actors || []).filter(a => a && a.type === 'pc').map(a => String(a.id));
      if (!rawIds.length) {
        throw fail('未找到可发放经验的目标角色（请传 actorIds 或确保世界中有 PC）', 'actor_not_found');
      }
      const mode = args.mode === 'milestone' ? 'milestone' : 'xp';
      const amount = args.amount !== undefined && args.amount !== null
        ? asFiniteNumber(Number(args.amount), 'amount', { min: -1000000, max: 10000000 })
        : (mode === 'milestone' ? 1 : 0);
      const milestoneLevels = args.milestoneLevels !== undefined && args.milestoneLevels !== null
        ? Math.max(1, Math.trunc(asFiniteNumber(Number(args.milestoneLevels), 'milestoneLevels', { min: 1, max: 20 })))
        : undefined;
      const track = args.track !== undefined ? asString(args.track, 'track', { required: false, maxLength: 32 }) : undefined;
      const reason = args.reason !== undefined ? asString(args.reason, 'reason', { required: false, maxLength: 200 }) : '';

      const ops = [];
      const results = [];
      for (const rawId of rawIds) {
        const actorId = asString(String(rawId), 'actorIds[]', { maxLength: 160 });
        const actor = findActor(worldV2, actorId);
        if (!actor) throw fail(`找不到角色：${actorId}`, 'actor_not_found');
        const awardRes = awardActorXp(actor, { mode, amount, milestoneLevels, track, reason }, activeRuleset);
        if (!awardRes.ok) {
          throw fail(awardRes.error || 'XP 发放失败', awardRes.blocked || 'award_xp_failed');
        }
        ops.push({
          type: 'actor.runtime.perform',
          payload: {
            actorId: String(actor.id),
            operation: {
              type: 'progression.awardXp',
              mode,
              amount,
              ...(milestoneLevels !== undefined ? { milestoneLevels } : {}),
              ...(track ? { track } : {}),
              ...(reason ? { reason } : {}),
            },
          },
        });
        results.push({
          actorId: String(actor.id),
          name: actor.name || String(actor.id),
          xpDelta: awardRes.xpDelta,
          milestoneDelta: awardRes.milestoneDelta,
          xp: awardRes.status.xp,
          currentLevel: awardRes.status.currentLevel,
          nextLevelXp: awardRes.status.nextLevelXp,
          pendingLevels: awardRes.status.pendingLevels,
          track: awardRes.status.track,
          canLevelUp: awardRes.status.canLevelUp,
        });
      }
      const namesText = results.map(r => r.name).join('、');
      const levelUpNames = results.filter(r => r.canLevelUp).map(r => r.name);
      const defaultMsg = mode === 'milestone'
        ? `【里程碑】${namesText} 获得 +${milestoneLevels ?? Math.max(1, Math.trunc(amount))} 个可升级等级${reason ? `（${reason}）` : ''}。`
        : `【XP 结算】${namesText} 获得 ${amount >= 0 ? `+${amount}` : amount} XP${reason ? `（${reason}）` : ''}${levelUpNames.length ? `；✨ ${levelUpNames.join('、')} 已可升级！` : '。'}`;
      ops.push({
        type: 'chat.append',
        payload: {
          event: 'narration',
          text: args.narration ? asString(args.narration, 'narration') : defaultMsg,
          data: { kind: 'xp-award', mode, amount, reason, results },
        },
      });
      const committed = await commit({
        operations: ops,
        sourceLabel: 'MCP:award_xp',
      });
      return toolJsonResult({
        status: 'committed',
        operationId: committed.operationId,
        revision: committed?.revision ?? null,
        tool: 'award_xp',
        mode,
        amount,
        reason,
        actors: results,
      });
    }

    if (name === 'preview_level_up' || name === 'apply_level_up') {
      const args = asObject(rawArgs || {}, 'arguments');
      const worldV2 = activeWorldV2(state);
      const activeRuleset = typeof getRuleset === 'function' ? getRuleset() : null;
      if (worldV2?.ruleset && activeRuleset) bindWorldRules(worldV2, activeRuleset);
      if (!activeRuleset?.progression?.supported) {
        throw fail('当前规则集尚未声明 XP 与升级成长契约', 'progression_not_supported');
      }
      if (args.createCharacter!==undefined) {
        return toolJsonResult(await buildNewPlayer({name,args,ruleset:activeRuleset,store:resolveCompendiumStore(),commit,fail}));
      }
      const actorId = asString(args.actorId, 'actorId', { maxLength: 160 });
      const actor = findActor(worldV2, actorId);
      if (!actor) throw fail(`找不到角色：${actorId}`, 'actor_not_found');

      const rulesetId = resolveCompendiumRulesetId(undefined, state);
      const store = resolveCompendiumStore();
      if (args.action && !['advance','revert','revertMythic'].includes(args.action)) throw fail('未知成长操作','invalid_action');
      if (args.action==='revert' || args.action==='revertMythic') {
        const mythic=args.action==='revertMythic';
        const result = activeRuleset.progression.revertLastLevelUp(structuredClone(actor), { mythic });
        if (!result.ok) throw fail(result.errors.join('，'),result.blocked);
        const audit = result.reverted;
        if (![audit.classId,audit.className,audit.pathId,audit.pathName].filter(Boolean).includes(args.classId)) {
          throw fail('指定职业与最后一次成长记录不符','last_level_mismatch');
        }
        const preview = {ok:true,action:args.action,reverted:audit,after:getActorProgressionSummary(result.actor,activeRuleset)};
        if (name==='preview_level_up') return toolJsonResult({tool:name,actorId,preview});
        const committed = await commit({ operations:[{type:'actor.runtime.perform',payload:{
          actorId,operation:{type:'progression.revertLastLevelUp',mythic},
        }}],sourceLabel:'MCP:apply_level_up' });
        return toolJsonResult({tool:name,actorId,preview,status:'committed',operationId:committed.operationId});
      }
      const catalog = await loadCareerCatalog(await store.listPacks(rulesetId), async id=>(await store.getPack(rulesetId,id))?.pack);
      const plan = {
        classId: asString(args.classId, 'classId', { maxLength: 120 }),
        ...(Array.isArray(args.archetypeIds)?{archetypeIds:args.archetypeIds.map(x=>asString(x,'archetypeIds',{maxLength:120}))}:{}),
        ...(Array.isArray(args.castingSourceIds)?{castingSourceIds:args.castingSourceIds.map(x=>asString(x,'castingSourceIds',{maxLength:120}))}:{}),
        prerequisitesConfirmed:args.prerequisitesConfirmed===true,
        ...(args.archetypeId ? { archetypeId: asString(args.archetypeId, 'archetypeId', { maxLength: 120 }) } : {}),
        ...(args.hpMode ? { hpMode: asString(args.hpMode, 'hpMode', { maxLength: 16 }) } : {}),
        ...(args.hpRoll !== undefined ? { hpRoll: Math.trunc(asFiniteNumber(Number(args.hpRoll), 'hpRoll', { min: 1, max: 12 })) } : {}),
        ...(args.abilityBump ? { abilityBump: asString(args.abilityBump, 'abilityBump', { maxLength: 12 }) } : {}),
        ...(args.favoredBonus ? { favoredBonus: asString(args.favoredBonus, 'favoredBonus', { maxLength: 16 }) } : {}),
        ...(args.skillAllocations && typeof args.skillAllocations === 'object' ? { skillAllocations: args.skillAllocations } : {}),
        ...(Array.isArray(args.chosenFeats) ? { chosenFeats: args.chosenFeats } : {}),
        ...(Array.isArray(args.chosenFeatures) ? { chosenFeatures: args.chosenFeatures } : {}),
        ...(args.enforceChoices === true ? { enforceChoices: true } : {}),
      };

      const context = careerContext(actor,plan,catalog);
      if (name === 'preview_level_up') {
        const preview = previewActorLevelUp(actor, plan, activeRuleset, context);
        return toolJsonResult({
          tool: 'preview_level_up',
          actorId: String(actor.id),
          actorName: actor.name || String(actor.id),
          progression: getActorProgressionSummary(actor, activeRuleset),
          preview,
        });
      }

      const applied = applyActorLevelUp(actor, plan, activeRuleset, context);
      if (!applied.ok) {
        throw fail((applied.errors || []).join('；') || '升级计划校验未通过', applied.blocked || 'level_up_invalid');
      }
      const p = applied.preview;
      const defaultMsg = p.mythic ? `${actor.name||actor.id} 的${p.className}道途提升至第 ${p.after.rank} 阶，HP +${p.hpGain}。`
        : `✨【升级公告】${actor.name || actor.id} 升至总等级 Lv.${p.after.totalLevel}（${p.className} Lv.${p.nextClassLevel}${p.archetypeName ? `·${p.archetypeName}` : ''}），HP +${p.hpGain}（最大 ${p.after.hpMax}），BAB +${p.after.bab}。`;
      const ops = [
        {
          type: 'actor.runtime.perform',
          payload: {
            actorId: String(actor.id),
            operation: { type: 'progression.applyLevelUp', plan, context },
          },
        },
        {
          type: 'chat.append',
          payload: {
            event: 'narration',
            text: args.narration ? asString(args.narration, 'narration') : defaultMsg,
            data: { kind: 'level-up', actorId: String(actor.id), audit: applied.audit },
          },
        },
      ];
      const committed = await commit({
        operations: ops,
        sourceLabel: 'MCP:apply_level_up',
      });
      return toolJsonResult({
        status: 'committed',
        operationId: committed.operationId,
        revision: committed?.revision ?? null,
        tool: 'apply_level_up',
        actorId: String(actor.id),
        actorName: actor.name || String(actor.id),
        audit: applied.audit,
        preview: p,
        progression: applied.status,
      });
    }

    if (name === 'list_audio_playlists') {
      const packs = typeof audioPackStore?.listPacks === 'function'
        ? await audioPackStore.listPacks()
        : [];
      return toolJsonResult({
        status: 'ok',
        tool: 'list_audio_playlists',
        builtinAmbience: [
          { id: 'rain', title: '雨声（程序化）', procedural: true },
          { id: 'wind', title: '寒风（程序化）', procedural: true },
          { id: 'fireplace', title: '壁炉（程序化）', procedural: true },
          { id: 'tavern', title: '酒馆低噪（程序化）', procedural: true },
        ],
        packs,
      });
    }

    if (name === 'play_audio') {
      const args = asObject(rawArgs || {}, 'arguments');
      const syncPayload = {
        sceneId: String(findScene(state, args.sceneId, null, true).id),
        trackId: args.trackId ? String(args.trackId).trim() : null,
        trackUrl: args.trackUrl ? String(args.trackUrl).trim() : null,
        ambienceId: args.ambienceId ? String(args.ambienceId).trim() : null,
        volume: args.volume !== undefined ? Math.max(0, Math.min(1, Number(args.volume) || 0)) : 0.5,
        loop: args.loop !== false,
        paused: Boolean(args.paused),
        startedAtEpoch: Date.now(),
      };
      if (typeof onAudioSync === 'function') await onAudioSync(syncPayload);
      return toolJsonResult({ status: 'ok', tool: 'play_audio', audio: syncPayload });
    }

    if (name === 'push_handout') {
      const args = asObject(rawArgs || {}, 'arguments');
      const title = asString(args.title, 'title', { required: true, maxLength: 160 });
      const content = asString(args.content, 'content', { required: true, maxLength: 20000 });
      const visibility = ['all', 'selected', 'gm'].includes(String(args.visibility || ''))
        ? String(args.visibility) : 'all';
      const handout = {
        sceneId: String(findScene(state, args.sceneId, null, true).id),
        id: args.id ? String(args.id).trim() : `handout-${randomUUID().slice(0, 8)}`,
        title,
        content,
        ...(args.imageUrl ? { imageUrl: String(args.imageUrl).trim() } : {}),
        visibility,
        recipientIds: Array.isArray(args.recipientIds) ? args.recipientIds.map(String) : [],
        createdAt: new Date().toISOString(),
      };
      const idx = activeHandouts.findIndex(h => h.sceneId === handout.sceneId && h.id === handout.id);
      if (idx >= 0) activeHandouts[idx] = handout;
      else activeHandouts.push(handout);
      if (typeof onPushHandout === 'function') await onPushHandout(handout);
      return toolJsonResult({ status: 'ok', tool: 'push_handout', handout, totalHandouts: activeHandouts.length });
    }

    if (name === 'ping_map') {
      const args = asObject(rawArgs || {}, 'arguments');
      const scene = findScene(state, args.sceneId);
      const map = getMapForScene(scene) || {};
      let x = Number(args.x);
      let y = Number(args.y);
      if (args.tokenId) {
        const tok = (scene.tokens || []).find(t => String(t.id) === String(args.tokenId));
        if (!tok) throw fail(`未找到棋子：${args.tokenId}`);
        const pos = tokenPosition(tok, map);
        x = pos.x;
        y = pos.y;
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw fail('必须提供有效的 (x, y) 坐标或 tokenId');
      }
      const ping = {
        sceneId: String(scene.id),
        x,
        y,
        senderName: args.senderName ? String(args.senderName).trim() : 'GM',
        color: args.color ? String(args.color).trim() : '#f59e0b',
        pullCamera: args.pullCamera === true,
        timestamp: Date.now(),
      };
      if (typeof onPingMap === 'function') await onPingMap(ping);
      return toolJsonResult({ status: 'ok', tool: 'ping_map', ping });
    }

    if (name === 'cast_spell' && rawArgs?.action !== 'preview' && rawArgs?.previewId !== undefined) {
      if ((rawArgs.action ?? 'cast') !== 'cast') throw fail('仅施放法术时可指定 previewId');
      const scene = findScene(state, rawArgs.sceneId, null, true);
      const { payload, replay } = spellPlan(worldSnapshot, rawArgs, spellPayload(rawArgs, scene));
      if (replay) return toolJsonResult(replay);
      sceneOrigin.expectedRevision = worldSnapshot.revision;
      const receipt = await commit({ operations: [{ type: 'scene.spell.cast', payload }], sourceLabel: 'MCP · 施法' });
      const result = receipt.results.find(r => r.resolutionId === payload.resolutionId);
      const current = getWorld();
      const entry = current.worldId === worldSnapshot.worldId && current.state?.preferences.chatSystem?.messages
        ?.find(m => m.data?.resolutionId === payload.resolutionId && m.data?.spellPreviewId === payload.spellPreviewId)?.data;
      return toolJsonResult({ tool: 'cast_spell', ...result, operationId: receipt.operationId, revision: receipt.revision,
        ...(entry?.quickSpell ? { results: spellOutcomes(entry) } : {}) });
    }
    if (name === 'cast_spell' && rawArgs?.action === 'preview') {
      const scene = findScene(state, rawArgs.sceneId, null, true);
      const payload = spellPayload(rawArgs, scene);
      const { action, targetIds, area, gmNotes, resource, terrainEnabled, errors, mode,
        selection, spellLevel, slotLevel, effectiveLevel, slotOptions, casterLevel, sourceName, dc, choices, definition, components, effectOptions, effectChoice, energyOptions, energyType, volley, meteors, repeat, pool, benefits, scalingLevel, penetration } = previewSpellCast(state, payload, {
        mapPackage: getMapForScene(scene), ruleset: getRuleset(), source: MCP_VIEWER,
      });
      return toolJsonResult({ status: 'preview', sceneId: scene.id, revision: worldSnapshot.revision, spellId: payload.spellId,
        ...spellPlan(worldSnapshot, rawArgs, payload),
        targetIds, area, resource, gmNotes, terrainEnabled, errors, mode, definition, components, effectOptions, effectChoice, energyOptions, energyType, volley, meteors, repeat,
        applyStatuses: action.effects.applyStatuses, removeStatuses: action.effects.removeStatuses,
        damage: action.effects.damage.map(({ formula, damageType }) => ({ formula, damageType })),
        includeAllies: action.targeting.includeAllies,
        ...selection, spellLevel, slotLevel, effectiveLevel, slotOptions, casterLevel, sourceName, dc, choices, pool, benefits, scalingLevel, penetration });
    }
    if (name === 'manage_party' && rawArgs?.action === 'list') {
      const world = activeWorldV2(state);
      return toolJsonResult({ revision: worldSnapshot.revision, activeSceneId: world.activeSceneId,
        routing: world.sceneRouting || null, users: getPartyUsers(),
        scenes: world.scenes.map(scene => ({ id: scene.id, name: scene.name, mapPackage: scene.mapPackage })) });
    }
    if (name === 'manage_trigger' && ['list', 'get'].includes(rawArgs?.action)) {
      const scene = findScene(state, rawArgs.sceneId, null, true);
      const triggers = scene.triggers || [];
      const scope = { sceneId: String(scene.id), revision: worldSnapshot.revision };
      if (rawArgs.action === 'list') return toolJsonResult({ ...scope, triggers });
      const id = asString(rawArgs.triggerId, 'triggerId', { maxLength: 160 });
      const trigger = triggers.find(item => item.id === id);
      if (!trigger) throw fail('找不到指定的场景触发器', 'trigger_not_found');
      return toolJsonResult({ ...scope, trigger });
    }
    if (name === 'get_map_state') {
      const args = asObject(rawArgs || {}, 'arguments');
      const view = args.view ?? (args.viewerUserId !== undefined ? 'player' : 'gm');
      if (!['gm', 'public', 'player'].includes(view)) throw fail('未知的地图视角');
      const focus = args.focusTokenId == null ? null : asString(args.focusTokenId, 'focusTokenId', { maxLength: 160 });
      if (view !== 'player' && args.viewerUserId !== undefined) throw fail('指定玩家时请使用 player 视角');
      if (view !== 'gm') {
        if (args.sceneId != null || (view === 'public' && focus)) throw fail('所选视角不支持指定场景或公开视野来源');
        const userId = view === 'player' ? asString(args.viewerUserId, 'viewerUserId', { maxLength: 160 }) : null;
        let canSee, controls;
        const projected = getAudienceState?.({ userId, focus, view,
          onPointVisibility: probe => { canSee = probe; }, onControl: check => { controls = check; } });
        const summary = audienceSummary(projected, view, worldSnapshot.revision);
        if (focus && summary.visionSourceTokenId !== focus) throw fail('无法使用该视野来源', 'vision_source_forbidden');
        if (userId && controls) {
          for (const token of summary.tokens) if (token.tokenId) token.controlled = controls(token.tokenId);
          if (focus && canSee && summary.tokens.some(t => t.tokenId === focus && t.controlled)) {
            const scene = projected.preferences.worldV2.scenes.find(s => s.id === summary.sceneId);
            const map = getMapForScene(scene);
            if (map) summary.interactions = playerInteractions(scene, map, focus, canSee);
          }
        }
        return toolJsonResult(summary);
      }
      const worldV2 = activeWorldV2(state);
      const scene = findScene(state, args.sceneId);
      const receipt = isReadOnly ? null : getUndoMove();
      const map = getMapForScene(scene) || {};
      const grid = map.gridSnap === 'cell' && calibratedGrid(map);
      const calibration = grid ? {
        gridMode: map.gridMode, gridSnap: map.gridSnap, gridSizeMeters: map.gridSizeMeters,
        gridOrigin: [...grid.origin], gridRotationDeg: grid.angle,
      } : {};
      const interactions = focus ? interactionsForToken(scene, map, findToken(scene, focus)) : null;
      const activeRuleset = typeof getRuleset === 'function' ? getRuleset() : null;
      const { definitions, byId } = resolveStatusCatalog(state);
      function effectiveHealth(actor, token) {
        const resolved = actor && token?.actorLink === false ? mergeActorDelta(actor, token.actorDelta) : actor;
        const derived = resolved && activeRuleset?.actor?.derive?.(resolved, { effects: activeEffects(resolved, token, activeRuleset, byId) });
        return extractHealthSummary(resolved, token, activeRuleset, derived);
      }
      const tokens = (scene.tokens || []).map(token => {
        const actor = findActor(worldV2, token.actorId);
        const pos = tokenPosition(token, map);
        const actorEffects = token.actorLink === false
          ? (token.actorDelta?.effects || [])
          : (actor?.effects || []);
        return {
          tokenId: String(token.id),
          actorId: token.actorId ? String(token.actorId) : null,
          name: token.name || actor?.name || '未命名棋子',
          actorType: actor?.type || null,
          disposition: resolveActorDisposition(actor, token),
          floorId: resolveTokenFloorId(token, map),
          ...(grid ? { diameterMeters: tokenDiameterMeters(token) } : {}),
          ...(token.affiliationType ? { affiliationType: token.affiliationType, ownerActorId: token.ownerActorId ?? null,
            followOnTransition: token.followOnTransition === true } : {}),
          actorLink: token.actorLink !== false,
          placement: token.placement || 'map',
          visibility: token.visibility?.mode || 'public',
          position: pos,
          health: effectiveHealth(actor, token),
          statuses: [
            ...formatEffects(actorEffects, byId),
            ...formatEffects(token.effects || [], byId),
          ],
        };
      });
      if (args.compact === true) return toolJsonResult({
        view, worldId: worldSnapshot.worldId, revision: worldSnapshot.revision, sceneId: scene.id,
        metersPerUnit: map.metersPerUnit || 1, ...calibration, tokens, interactions,
        combat: formatCombatSummary(scene.id === worldV2.activeSceneId ? state?.preferences?.combatSystem?.combat : null, scene, worldV2),
      });
      return toolJsonResult({
        view, ...(interactions ? { interactions } : {}),
        worldId: worldSnapshot.worldId,
        worldName: worldV2.name || worldSnapshot.worldId,
        revision: worldSnapshot.revision,
        readOnly: isReadOnly,
        sceneId: String(scene.id),
        activeSceneId: String(worldV2.activeSceneId || scene.id),
        partyMovementLocked: scene.settings?.partyMovementLocked === true,
        undoMove: receipt?.sceneId === scene.id ? receipt : null,
        scene: {
          id: String(scene.id),
          name: scene.name || scene.id,
          mapPackage: scene.mapPackage || null,
          width: Number(map.width) || null,
          height: Number(map.height) || null,
          metersPerUnit: Number(map.metersPerUnit) || 1,
          ...calibration,
          spawnPoints: formatSpawnPoints(map),
        },
        spawnPoints: formatSpawnPoints(map),
        scenes: worldV2.scenes.map(item => ({
          id: String(item.id),
          name: item.name || item.id,
          active: String(item.id) === String(worldV2.activeSceneId),
          ...(item.role ? { role: item.role } : {}),
          ...(item.bundleGroupId ? { bundleGroupId: item.bundleGroupId } : {}),
          ...(item.bundleName ? { bundleName: item.bundleName } : {}),
          ...(item.sceneKey ? { sceneKey: item.sceneKey } : {}),
          ...(item.parentSceneKey ? { parentSceneKey: item.parentSceneKey } : {}),
        })),
        actors: (worldV2.actors || []).map(actor => ({
          actorId: String(actor.id),
          name: actor.name || String(actor.id),
          type: actor.type || 'other',
          actorType: actor.type || 'other',
          disposition: resolveActorDisposition(actor),
          health: effectiveHealth(actor, null),
        })),
        combat: formatCombatSummary(scene.id === worldV2.activeSceneId ? state?.preferences?.combatSystem?.combat : null, scene, worldV2),
        ambientMode: resolveSceneAmbientMode(scene),
        defaultMaxVisionMeters: resolveSceneDefaultMaxVisionMeters(scene),
        lights: resolveEffectiveSceneLights(scene, scene.sceneEvents).map(light => {
          const dimRadiusMeters = Number(light.dimRadiusMeters ?? light.radiusMeters) || 12;
          const brightRadiusMeters = Number.isFinite(Number(light.brightRadiusMeters))
            ? Number(light.brightRadiusMeters)
            : Number((dimRadiusMeters * 0.5).toFixed(4));
          return {
            id: String(light.id),
            x: Number(light.x),
            y: Number(light.y),
            floorId: light.floorId || 'L4-1',
            elevationMeters: Number(light.elevationMeters) || 0,
            preset: light.preset || 'normal',
            brightRadiusMeters,
            dimRadiusMeters,
            brightCells: Number((brightRadiusMeters / LIGHT_CELL_METERS).toFixed(2)),
            dimCells: Number((dimRadiusMeters / LIGHT_CELL_METERS).toFixed(2)),
            radiusMeters: dimRadiusMeters,
            state: light.state || 'lit',
            color: light.color || DEFAULT_LIGHT_COLOR,
            ownerId: light.ownerId || 'gm',
            createdByRole: light.createdByRole || 'gm',
            ...(light.attachedFeatureId ? { attachedFeatureId: String(light.attachedFeatureId) } : {}),
            ...(light.fixtureAssetId ? { fixtureAssetId: String(light.fixtureAssetId) } : {}),
          };
        }),
        doors: listSceneDoors(scene, map),
        portals: listScenePortals({ mapPackage: map, scene }),
        windows: listSceneWindows(scene, map),
        markers: (scene.markers || []).map(marker => ({
          markerId: String(marker.id),
          label: marker.name || String(marker.id),
          kind: marker.kind || 'note',
          position: { x: Number(marker.x) || 0, y: Number(marker.y) || 0 },
          visibility: marker.visibility?.mode || 'public',
          ...(marker.description ? { description: marker.description } : {}),
        })),
        tokens,
        attackAreas: (scene.attackAreas || []).map(area => ({
          id: area.id,
          name: area.name,
          shape: area.shape,
          origin: area.origin,
          radius: area.radius,
          range: area.range,
          angleDeg: area.angleDeg,
          length: area.length,
          width: area.width,
          headingDeg: area.headingDeg,
          color: area.color,
          visible: area.visible !== false,
        })),
        statusDefinitions: definitions.map(def => ({
          id: def.id,
          name: def.name,
          category: def.category || 'status',
          maxStacks: def.maxStacks || 1,
          scopes: def.scopes || ['actor'],
        })),
      });
    }

    if (name === 'preview_move_path') {
      const args = asObject(rawArgs || {}, 'arguments');
      const worldV2 = activeWorldV2(state);
      const scene = findScene(state, args.sceneId);
      const map = getMapForScene(scene) || { width: 1000, height: 1000, metersPerUnit: 1, features: [] };
      const scale = Number(map?.metersPerUnit) > 0 ? Number(map.metersPerUnit) : 1;
      const tokenId = asString(args.tokenId, 'tokenId');
      const token = findToken(scene, tokenId);
      const origin = tokenPosition(token, map);
      if (!origin) throw fail(`棋子 ${tokenId} 当前不在地图上`, 'token_not_on_map');
      const movementMode = MOVE_MODES.includes(args.movementMode) ? args.movementMode : 'walk';

      let waypoints;
      if (Array.isArray(args.waypoints) && args.waypoints.length > 0) {
        if (args.waypoints.length > 64) throw fail('waypoints 最多支持 64 个途经点');
        waypoints = args.waypoints.map((pt, idx) => ({
          x: asFiniteNumber(Number(pt?.x), `waypoints[${idx}].x`),
          y: asFiniteNumber(Number(pt?.y), `waypoints[${idx}].y`),
          elevationMeters: pt?.elevationMeters !== undefined
            ? asFiniteNumber(Number(pt.elevationMeters), `waypoints[${idx}].elevationMeters`, { min: 0 })
            : origin.elevationMeters,
        }));
      } else {
        const x = asFiniteNumber(Number(args.x), 'x');
        const y = asFiniteNumber(Number(args.y), 'y');
        const elevationMeters = args.elevationMeters !== undefined
          ? asFiniteNumber(Number(args.elevationMeters), 'elevationMeters', { min: 0 })
          : origin.elevationMeters;
        waypoints = [{ x, y, elevationMeters }];
      }

      const pathPoints = [origin, ...waypoints];
      let straightDistanceUnits = 0;
      for (let i = 1; i < pathPoints.length; i += 1) {
        const a = pathPoints[i - 1];
        const b = pathPoints[i];
        straightDistanceUnits += Math.hypot(b.x - a.x, b.y - a.y);
      }
      const distanceMeters = Number((straightDistanceUnits * scale).toFixed(2));
      const destination = waypoints.at(-1);

      const width = Number(map.width);
      const height = Number(map.height);
      const outOfBoundsIndex = waypoints.findIndex(pt =>
        (Number.isFinite(width) && (pt.x < 0 || pt.x > width))
        || (Number.isFinite(height) && (pt.y < 0 || pt.y > height)),
      );
      if (outOfBoundsIndex >= 0) {
        return toolJsonResult({
          reachable: false,
          valid: false,
          sceneId: String(scene.id),
          tokenId,
          name: token.name || tokenId,
          movementMode,
          origin,
          destination,
          path: pathPoints,
          distanceMeters,
          costMeters: null,
          blockedCode: 'movement_out_of_bounds',
          blockedReason: `路径点 #${outOfBoundsIndex + 1} 超出场景边界`,
          segmentIndex: outOfBoundsIndex,
        });
      }

      const useReposition = movementMode === 'teleport' || movementMode === 'forced';
      let validation = { valid: true, movementMode, costMeters: distanceMeters };
      if (typeof validateTokenMovePath === 'function') {
        const opType = useReposition
          ? 'token.reposition'
          : (waypoints.length > 1 ? 'token.movePath' : 'token.move');
        validation = validateTokenMovePath({
          state,
          world: worldV2,
          scene,
          token,
          origin: structuredClone(origin),
          waypoints: structuredClone(waypoints),
          ...(opType === 'token.movePath' ? {} : { destination: { placement: 'map', ...destination } }),
          checkLanding: true,
          operationType: opType,
          movementMode,
        }) || { valid: false, code: 'path_blocked', reason: '路径校验失败' };
      }

      const reachable = validation.valid !== false;
      const costMeters = Number.isFinite(Number(validation.costMeters))
        ? Number(Number(validation.costMeters).toFixed(2))
        : (reachable ? distanceMeters : null);

      return toolJsonResult({
        reachable,
        valid: reachable,
        sceneId: String(scene.id),
        tokenId,
        name: token.name || tokenId,
        movementMode: validation.movementMode || movementMode,
        origin,
        destination: validation.supportedRoute?.at(-1) || destination,
        path: validation.supportedRoute ? [origin, ...validation.supportedRoute] : pathPoints,
        distanceMeters,
        costMeters,
        ...(reachable
          ? {}
          : {
            blockedCode: validation.code || 'path_blocked',
            blockedReason: validation.reason || '路径被阻挡或超出规则限制',
            ...(validation.segmentIndex !== undefined ? { segmentIndex: validation.segmentIndex } : {}),
            ...(validation.blockedCell ? { blockedCell: validation.blockedCell } : {}),
            ...(validation.budgetMeters !== undefined ? { budgetMeters: validation.budgetMeters } : {}),
            ...(validation.spentMeters !== undefined ? { spentMeters: validation.spentMeters } : {}),
          }),
      });
    }

    if (['query_area_targets','cast_area_attack'].includes(name) &&
        (rawArgs?.shape === 'environment' || rawArgs?.environment !== undefined || rawArgs?.previewId !== undefined)) {
      const args = asObject(rawArgs, 'arguments');
      const scene = findScene(state, args.sceneId, null, true);
      return toolJsonResult(await environmentRequest({ args, write: name === 'cast_area_attack',
        snapshot: worldSnapshot, scene, map: getMapForScene(scene), origin: sceneOrigin, commit }));
    }

    if (name === 'query_area_targets') {
      const args = asObject(rawArgs || {}, 'arguments');
      const scene = findScene(state, args.sceneId);
      const map = getMapForScene(scene) || { metersPerUnit: 1, features: [] };
      const { area, scale } = resolveAreaSpec(state, scene, map, args);
      const casterTokenId = args.casterTokenId || args.anchorTokenId || null;
      const includeAllies = typeof args.includeAllies === 'boolean' ? args.includeAllies : true;
      const includeSelf = args.includeSelf === true;
      const {
        hits,
        includeAllies: resolvedIncludeAllies,
        includeSelf: resolvedIncludeSelf,
        excludedAllyTokenIds,
      } = findTokensInArea(state, scene, map, area, {
        excludeTokenIds: args.excludeTokenIds,
        casterTokenId,
        includeAllies,
        includeSelf,
      });
      return toolJsonResult({
        sceneId: String(scene.id),
        metersPerUnit: scale,
        includeAllies: resolvedIncludeAllies,
        includeSelf: resolvedIncludeSelf,
        excludedAllyTokenIds,
        area: {
          shape: area.shape,
          origin: area.origin,
          headingDeg: area.headingDeg,
          radiusMeters: Number((area.radius * scale).toFixed(2)),
          rangeMeters: Number((area.range * scale).toFixed(2)),
          angleDeg: area.angleDeg,
          lengthMeters: Number((area.length * scale).toFixed(2)),
          widthMeters: Number((area.width * scale).toFixed(2)),
        },
        hitCount: hits.length,
        hitTargets: hits,
      });
    }

    if (name === 'list_scene_portals') {
      const args = asObject(rawArgs || {}, 'arguments');
      const scene = findScene(state, args.sceneId == null ? null : asString(args.sceneId, 'sceneId', { maxLength: 160 }));
      const map = getMapForScene(scene) || {};
      const floorFilter = args.floorId !== undefined && args.floorId !== null && String(args.floorId).trim() !== ''
        ? asString(args.floorId, 'floorId', { maxLength: 160 })
        : null;
      const portals = listScenePortals({ mapPackage: map, scene, floorId: floorFilter });
      return toolJsonResult({
        sceneId: String(scene.id),
        role: scene.role || 'standard',
        ...(scene.bundleGroupId ? { bundleGroupId: scene.bundleGroupId } : {}),
        ...(scene.bundleName ? { bundleName: scene.bundleName } : {}),
        ...(scene.sceneKey ? { sceneKey: scene.sceneKey } : {}),
        ...(scene.parentSceneKey ? { parentSceneKey: scene.parentSceneKey } : {}),
        ...(isTemplateInstanceScene(scene) ? {
          parentSceneId: scene.parentSceneId || null,
          sourcePortalId: scene.sourcePortalId || null,
          pinnedByGm: scene.pinnedByGm === true,
        } : {}),
        ...(floorFilter ? { floorId: floorFilter } : {}),
        count: portals.length,
        portals,
      });
    }

    if (name === 'execute_operations') {
      const args = asObject(rawArgs || {}, 'arguments');
      if (!Array.isArray(args.calls) || !args.calls.length) {
        throw fail('calls 必须是非空数组');
      }
      if (args.calls.length > 24) {
        throw fail('单次 execute_operations 最多包含 24 个子动作');
      }
      const worldV2 = activeWorldV2(state);
      const activeScene = findScene(state, args.sceneId, null, true);
      const draftState = {
        activeSceneId: String(worldV2.activeSceneId || activeScene.id),
        attackAreasByScene: new Map(),
        sceneEventsByScene: new Map(),
        combat: state?.preferences?.combatSystem?.combat ? structuredClone(state.preferences.combatSystem.combat) : null,
        spawnedTokens: [],
        spawnedActors: [],
        removedTokenIdsByScene: new Map(),
        movedTokensByScene: new Map(),
        createdStatusDefinitions: new Map(),
        addedMarkersByScene: new Map(),
        removedMarkerIdsByScene: new Map(),
        actorDispositions: new Map(),
        tokenDispositions: new Map(),
        inventory: new Map(),
      };
      const allOps = [];
      const summaries = [];
      for (let i = 0; i < args.calls.length; i += 1) {
        const step = asObject(args.calls[i], `calls[${i}]`);
        const stepTool = asString(step.tool, `calls[${i}].tool`);
        try {
          if (!WRITE_TOOLS.includes(stepTool)) throw fail(`此工具不支持批量执行：${stepTool}`);
          const compiled = compileSingleAction(state, stepTool, step.arguments, draftState);
          summaries.push({ summary: compiled.summary, operationIndex: allOps.length });
          allOps.push(...compiled.ops);
        } catch (error) {
          throw fail(`第 ${i + 1} 步 (${stepTool}) 参数校验失败：${error.message}`, error.code || 'mcp_batch_failed');
        }
      }
      if (args.narration) {
        allOps.push({ type: 'chat.append', payload: { event: 'combat', text: asString(args.narration, 'narration') } });
      }
      const committed = await commit({
        operations: allOps,
        sourceLabel: args.name ? `MCP:${args.name}` : 'MCP:execute_operations',
      });
      return toolJsonResult({
        status: 'committed',
        name: args.name || null,
        operationId: committed.operationId,
        sceneId: draftState.activeSceneId,
        revision: committed.revision,
        steps: summaries.map(({ summary, operationIndex }) => withCommittedResult(summary, committed, operationIndex)),
      });
    }

    if (WRITE_TOOLS.includes(name)) {
      const compiled = compileSingleAction(state, name, rawArgs);
      const committed = await commit({
        operations: compiled.ops,
        sourceLabel: `MCP:${name}`,
      });
      return toolJsonResult({
        status: 'committed',
        operationId: committed.operationId,
        sceneId: compiled.ops.findLast(op => op.type === 'scene.activate')?.payload.sceneId
          ?? rawArgs?.sceneId?.trim() ?? sceneOrigin.activeSceneId,
        revision: committed.revision,
        ...withCommittedResult(compiled.summary, committed),
      });
    }

    throw fail(`未知工具：${name}`, 'mcp_tool_not_found');
  }

  async function handleRpcMessage(message, profile = 'all') {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
    }
    const { id = null, method, params } = message;
    const isNotification = message.id === undefined;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'initialize') {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : MCP_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'rpgmap-mcp',
            version: appVersion,
          },
          instructions: profile !== 'all' ? profileInstructions(profile, isReadOnly) : isReadOnly
            ? `RPGmap 只读模式。当前开放 ${READONLY_TOOLS.join('、')}。roll_dice 只计算结果，不能写入聊天。`
            : '先用 get_map_state 和 get_actor_sheet 确认场景、目标及角色。单体武器用 weapon_attack 先预览再确认。规则卡先 preview_rule_card，再带 previewId 调用 apply_rule_card。action=import 导入卡包，action=use 释放已学主动卡，undo 撤销。用 search_compendium、get_compendium_item 查资料，按需 grant_compendium_item。用 manage_party 查询玩家、分队或归队，跨图搬运棋子可用 transition_scene_tokens。用 manage_trigger 管理场景机关，post_narration 指定聊天频道。行动前用 preview_move_path 或 query_area_targets 预演。已学法术用 cast_spell 预览和结算，读取 gmNotes，避免重复扣费。只对未结算消耗使用 spend_resource。用 rest_actor 休息。关联写入可通过 execute_operations 原子提交。',
        },
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: listProfile(exposedTools, profile) ?? [] },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      if (typeof toolName !== 'string' || !toolName) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tools/call requires params.name' } };
      }
      try {
        const result = await callTool(toolName, toolArgs);
        return { jsonrpc: '2.0', id, result };
      } catch (error) {
        return {
          jsonrpc: '2.0',
          id,
          result: toolJsonResult({
            status: 'error',
            code: error?.code || 'mcp_tool_error',
            message: error?.message || String(error),
          }, true),
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  return {
    tools: exposedTools,
    readOnly: isReadOnly,
    callTool,
    handleRpcMessage,
  };
}
