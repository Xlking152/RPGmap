// Keep actual ability drain, ability damage and temporary score modifiers
// separate. Damage changes the modifier for each pair of points and can be
// repaired independently of an unrelated enhancement or curse.
export const abilityNames = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
export const damageId = (key) => 'pf1e-injury-' + key;
export const drainId = (key) => 'pf1e-drain-' + key;
export const negativeId = 'pf1e-level-loss';
export const pendingLevelId = 'pf1e-level-loss-save';
export const temporaryLevelId = 'pf1e-level-loss-temp';
export const injuryIds = Object.keys(abilityNames).map(damageId);
export const drainIds = Object.keys(abilityNames).map(drainId);
const harmIds = new Set([...injuryIds, ...drainIds, negativeId, temporaryLevelId, pendingLevelId, 'pf1e-slain']);
export const affectsVitals = (fx) =>
  harmIds.has(fx.definitionId) ||
  fx.changes?.some((c) => c.target === 'system.attributes.con' || c.target === 'system.health.max');

const penalty = (path) => ({ target: 'system.' + path, mode: 'add', bonusType: 'penalty', value: -1 });
export function injuryDefinitions() {
  const common = { maxStacks: 99, icon: 'heart-pulse', color: '#b91c1c', category: 'debuff' };
  const defs = [];
  for (const [key, name] of Object.entries(abilityNames)) {
    defs.push({
      ...common,
      id: damageId(key),
      name: name + '伤害',
      description: '每两点伤害对应 −1 修正。累积达到属性值时' + (key === 'con' ? '死亡。' : '昏迷。'),
    });
    defs.push({
      ...common,
      id: drainId(key),
      name: name + '吸取',
      description: '每层令' + name + '降低 1 点，复原术可治疗。',
      changes: [penalty('attributes.' + key)],
    });
  }
  for (const [id, name] of [
    [negativeId, '永久负向等级'],
    [temporaryLevelId, '暂时负向等级'],
    [pendingLevelId, '待豁免负向等级'],
  ]) {
    defs.push({
      ...common,
      id,
      name,
      icon: 'skull',
      description: '每级 HP −5，命中、战技、先攻、豁免、技能、属性检定和施法等级 −1。达到生命骰数时死亡。',
      changes: ['combat.attack', 'combat.cmd', 'combat.initiative', 'saves.all', 'checks.skills'].map(penalty),
    });
  }
  return defs;
}

export function abilityHarm(effects) {
  const active = new Map();
  for (const fx of effects)
    if (fx.enabled !== false && fx.duration?.remaining !== 0 && harmIds.has(fx.definitionId)) {
      const stacks = Math.min(99, Math.max(1, Math.floor(Number(fx.stacks) || 1)));
      active.set(fx.definitionId, (active.get(fx.definitionId) || 0) + stacks);
    }
  return {
    active,
    levels: (active.get(negativeId) || 0) + (active.get(temporaryLevelId) || 0) + (active.get(pendingLevelId) || 0),
  };
}

export function applyInjuryLimits(health, abilities, levels, hd) {
  const lost = Object.values(abilities).find(
    (a) => (a.damage || a.drain) && (a.damage || 0) >= a.score && a.id !== 'con'
  );
  const con = abilities.con;
  const killed = (con.damage || con.drain) && (con.damage || 0) >= con.score;
  if (levels) health.negativeLevels = levels;
  if (killed || (levels && levels >= hd)) {
    Object.assign(health, {
      dead: true,
      dying: false,
      disabled: false,
      deteriorating: false,
      status: 'dead',
      statusLabel: '死亡',
      injury: killed ? '体质耗尽' : '负向等级达到生命骰数',
    });
  } else if (lost && !health.dead) {
    Object.assign(health, {
      unconscious: true,
      disabled: false,
      proneSuggested: true,
      injury: lost.label + '耗尽',
      status: health.dying ? 'dying' : 'unconscious',
      statusLabel: lost.label + '耗尽（昏迷）',
    });
  }
}

// Only the explicit long-rest operation represents natural recovery. The
// clock, moving between scenes or ending an encounter must not heal damage.
export function recoverInjuries(actor) {
  let count = 0;
  if (!actor.effects?.length) return count;
  actor.effects = actor.effects.filter((fx) => {
    if (!injuryIds.includes(fx.definitionId) || fx.enabled === false) return true;
    count++;
    if ((fx.stacks || 1) <= 1) return false;
    fx.stacks--;
    return true;
  });
  return count;
}
