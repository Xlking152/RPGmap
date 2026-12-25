import { eligibleControllers } from '../../src/encounters/placement.js';
import { resolveTokenFloorId } from '../../src/engine/floors.js';

export const affiliationTool = {
  name: 'manage_affiliation',
  description:
    'list 查阅附属关系和有权限的主人。bind 绑定已有独立棋子，control 设置玩家控制权，share 共享视野，release 解除绑定并保留棋子，dismiss 移除附属物。写入必须附上刚读取的 revision。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['action'],
    properties: {
      action: { type: 'string', enum: ['list', 'bind', 'control', 'share', 'release', 'dismiss'] },
      sceneId: { type: 'string' },
      tokenId: { type: 'string' },
      ownerTokenId: { type: 'string' },
      affiliationType: { type: 'string', enum: ['companion', 'summon', 'follower'] },
      controllerPlayerId: { type: 'string', description: '空字符串交还 GM，否则需有主人角色控制权。' },
      followOnTransition: { type: 'boolean' },
      mode: { type: 'string', enum: ['add', 'replace', 'off'] },
      expectedRevision: { type: 'integer' },
      confirm: { type: 'boolean', description: 'dismiss 会移除棋子和专属临时角色，须明确确认。' },
    },
  },
};

function fail(message, code = 'invalid_affiliation') {
  throw Object.assign(new Error(message), { code });
}

export function affiliationPlan({ args, scene, world, map, users, revision }) {
  const { action, tokenId, ownerTokenId, affiliationType, controllerPlayerId, mode } = args;
  const actorById = new Map(world.actors.map((a) => [a.id, a]));
  const tokens = scene.tokens || [];
  const owners = tokens.filter(
    (t) => !t.affiliationType && t.placement === 'map' && actorById.get(t.actorId)?.type === 'pc'
  );
  const sceneId = scene.id;
  if (action === 'list') {
    const owner = ownerTokenId && owners.find((t) => t.id === ownerTokenId);
    if (ownerTokenId && !owner) fail('找不到主人');
    return {
      summary: {
        revision,
        sceneId,
        owners: owners
          .filter((t) => !owner || t === owner)
          .map((t) => ({
            tokenId: t.id,
            actorId: t.actorId,
            name: t.name,
            floorId: resolveTokenFloorId(t, map),
            controllers: eligibleControllers(users, t.actorId).map((u) => ({ id: u.id, name: u.name })),
          })),
        affiliations: tokens
          .filter(
            (t) => t.affiliationType && (!owner || t.ownerActorId === owner.actorId) && (!tokenId || tokenId === t.id)
          )
          .map((t) => ({
            tokenId: t.id,
            name: t.name,
            actorId: t.actorId,
            ownerActorId: t.ownerActorId,
            affiliationType: t.affiliationType,
            controllerPlayerId: t.controllerPlayerId || null,
            followOnTransition: t.followOnTransition,
            visionShare: t.effects?.find((e) => e.enabled !== false && e.visionShare)?.visionShare?.mode || 'off',
          })),
      },
    };
  }
  if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision !== revision)
    fail('请重新核对附属物与控制者', 'stale_preview');
  const token = structuredClone(tokens.find((t) => t.id === tokenId));
  if (!token) fail('找不到指定棋子', 'token_not_found');
  if (action === 'bind') {
    const owner = owners.find((t) => t.id === ownerTokenId);
    if (
      !owner ||
      owner.actorId === token.actorId ||
      token.placement !== 'map' ||
      resolveTokenFloorId(token, map) !== resolveTokenFloorId(owner, map)
    )
      fail('请指定同层玩家角色作为主人');
    if (
      token.affiliationType ||
      token.actorLink !== false ||
      actorById.get(token.actorId)?.type === 'pc' ||
      !['summon', 'companion', 'follower'].includes(affiliationType)
    )
      fail('需指定独立且未绑定的非玩家棋子与附属类型');
    if (args.followOnTransition !== undefined && typeof args.followOnTransition !== 'boolean')
      fail('跟随切图须为布尔值');
    if (token.controllerUserIds?.length && controllerPlayerId === undefined)
      fail('该棋子已有控制人，请明确指定绑定后的控制者');
    token.affiliationType = affiliationType;
    token.ownerActorId = owner.actorId;
    token.followOnTransition = args.followOnTransition ?? affiliationType !== 'summon';
  } else if (!token.affiliationType) fail('该棋子没有附属关系');
  const summary = { sceneId, tokenId, action };
  if (action === 'share') {
    if (!['add', 'replace', 'off'].includes(mode) || token.affiliationType === 'light_construct')
      fail('无效的视野共享模式');
    return { summary, operation: { type: 'token.affiliation.share', payload: { sceneId, tokenId, mode } } };
  }
  if (action === 'dismiss') {
    if (args.confirm !== true) fail('移除附属物须明确确认，解除关系请使用 release', 'confirmation_required');
    return { summary, operation: { type: 'token.affiliation.dismiss', payload: { sceneId, tokenId } } };
  }
  if (action === 'release') {
    if (token.affiliationType === 'light_construct') fail('光球请使用 dismiss 移除');
    for (const key of ['affiliationType', 'ownerActorId', 'controllerPlayerId', 'followOnTransition'])
      delete token[key];
    token.controllerUserIds = [];
    token.effects = (token.effects || []).filter((e) => !e.visionShare);
  } else if (action === 'bind' || action === 'control') {
    if ((action === 'control' || controllerPlayerId !== undefined) && typeof controllerPlayerId !== 'string')
      fail('请指定控制者');
    if (controllerPlayerId) {
      if (!eligibleControllers(users, token.ownerActorId).some((u) => u.id === controllerPlayerId)) {
        fail('控制者必须拥有主人角色', 'actor_not_owned');
      }
      if (token.visibility?.mode !== 'public' || token.hidden) fail('玩家控制的附属物须公开可见');
    }
    token.controllerUserIds = controllerPlayerId ? [controllerPlayerId] : [];
    if (controllerPlayerId) token.controllerPlayerId = controllerPlayerId;
    else delete token.controllerPlayerId;
  } else fail('未知的附属物操作');
  return {
    summary: {
      ...summary,
      ownerActorId: token.ownerActorId ?? null,
      controllerPlayerId: token.controllerPlayerId ?? null,
    },
    operation: { type: 'token.upsert', payload: { sceneId, token } },
  };
}
