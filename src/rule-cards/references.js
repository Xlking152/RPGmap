import { checkCard, checkId } from './data.js';

// Learned definitions are snapshots, often of a single card. They neither
// depend on their original file nor stand in for another pack's full contents.
// Only a matching public copy inside this same World can satisfy an external
// dependency without consulting the installed catalogues.
export function cardReferencesForWorld(world, { backupId } = {}) {
  const references = [];
  const local = new Map((world.ruleCardPacks || []).map(pack => [pack.packId, pack.revision]));
  const place = [`世界 ${world.name || world.id}`, backupId && `备份 ${backupId}`].filter(Boolean);
  function add(pack, owner = {}, ownerLabel) {
    const required = pack?.compatibility?.extensions;
    if (required === undefined) return;
    checkCard(Array.isArray(required), '扩展包依赖清单无效');
    checkId(pack.packId, '来源包编号');
    checkId(pack.revision, '来源包版本');
    for (const ref of required) {
      checkId(ref?.packId, '依赖包编号');
      checkId(ref.revision, '依赖包版本');
      if (local.get(ref.packId) === ref.revision) continue;
      references.push({
        packId: ref.packId, revision: ref.revision, rulesetVersion: world.ruleset.version,
        worldId: world.id, ...(backupId && { backupId }), ...owner,
        sourcePackId: pack.packId, sourceRevision: pack.revision,
        label: [...place, ownerLabel, `卡包 ${pack.packId}@${pack.revision}`].filter(Boolean).join(' · '),
      });
    }
  }
  for (const pack of world.ruleCardPacks || []) add(pack);
  for (const {pack,owner,ownerLabel} of heldCardSources(world)) add(pack,owner,ownerLabel);
  return references;
}

export function* heldCardSources(world) {
  for (const actor of world.actors || []) {
    for (const group of actor.system?.cardLibrary || []) {
      yield {pack:group.pack, owner:{actorId:actor.id}, ownerLabel:`角色 ${actor.name || actor.id}`};
    }
  }
  for (const scene of world.scenes || []) {
    for (const token of scene.tokens || []) {
      for (const group of token.actorDelta?.system?.cardLibrary || []) {
        yield {pack:group.pack, owner:{actorId:token.actorId,sceneId:scene.id,tokenId:token.id}, ownerLabel:
          `场景 ${scene.name || scene.id} · Token ${token.id}`};
      }
    }
  }
}
