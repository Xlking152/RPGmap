import { pf1eSpellMetadata } from './spell-index.js';
import { alignmentOf, creatureKind } from './creatures.js';
import { stableHash } from '../../status/stable-hash.js';
import { rollDice } from '../../dice/evaluator.js';

const natural = (a) =>
  a.id === 'pf1e-unarmed-strike' || /天生武器|撕咬|爪抓|啮咬|拍击|角撞|甩尾|猛扑|触手/.test(a.name);
const primary = (id) =>
  id === 'pf1e-power-attack' ? 'pf1e-longsword' : id === 'pf1e-sneak-attack' ? 'pf1e-dagger' : id;
function accepts(action, kind) {
  const melee = action.check?.attackType === 'melee';
  if (kind === 'melee') return melee;
  if (kind === 'made') return !natural(action);
  if (kind === 'natural') return natural(action);
  if (kind === 'wood') return /木棒|木棍|木杖|棍棒|短棒|棍杖/.test(action.name);
  if (kind === 'ammo') return !melee && /弓|弩|吹箭|投石|火枪|手里剑|弹药/.test(action.name);
  if (kind === 'sharp')
    return !natural(action) && /穿刺|挥砍|斩击|piercing|slashing/i.test(action.effects?.damage?.[0]?.damageType);
  return true;
}

// No choices or numeric bonuses are accepted from an editable spell card.
// IDs must resolve to a current attack on this exact holder.
export function armamentOptions(profile, actions, choice, isWeapon) {
  const rule = profile.weaponBuff;
  const list = [];
  for (const action of actions) {
    if (action.category !== 'attack' || !isWeapon(action) || !accepts(action, rule.kind)) continue;
    const weapon = primary(action.id);
    for (const tag of rule.options || ['']) {
      const id = tag ? weapon + '|' + tag : weapon;
      if (!list.some((o) => o.id === id)) list.push({ id, weapon, name: action.name + (tag ? ' · ' + tag : '') });
    }
  }
  if (rule.allNatural && list.length)
    list.unshift({ id: 'all-natural', weapon: 'all-natural', name: '所有天生武器（+1）' });
  profile.effectOptions = list.map(({ id, name }) => ({ id, name }));
  const current = list.find((o) => o.id === choice);
  if (!current) return;
  profile.effectChoice = choice;
  const key = 'pf1e-arm-' + stableHash([profile.action.id, current.weapon]);
  profile.marker = { ...profile.marker, id: key, name: (profile.action.name + ' · ' + current.name).slice(0, 80) };
  profile.action.effects.applyStatuses[0].statusId = key;
}

function bonus(combat, path, type) {
  return Math.max(
    0,
    ...(combat.calculations?.[path]?.activeBonuses || []).filter((e) => e.bonusType === type).map((e) => e.value)
  );
}

export function applyArmaments(action, target, options, result, notes, add) {
  const kind = creatureKind(target);
  const alignment = alignmentOf(target);
  const tags = target?.system?.identity?.subtypes || '';
  const undead = kind === 'undead';
  const combat = options.combat || {};
  const families = new Set();
  let best = 0;
  function traits(...values) {
    (result.damageTraits ||= []).push(...values);
  }
  for (const fx of options.casterEffects || []) {
    if (!fx.source?.actionId || fx.enabled === false || fx.duration?.remaining === 0) continue;
    const spell = pf1eSpellMetadata(fx.source.actionId);
    const buff = spell?.spellRule?.weaponBuff;
    if (!buff || !accepts(action, buff.kind)) continue;
    const choice = fx.source.effectChoice;
    const tag = buff.options?.find((item) => choice === primary(action.id) + '|' + item);
    const all = buff.allNatural && choice === 'all-natural';
    if (buff.all) {
      if (fx.definitionId !== spell.id) continue;
    } else {
      if (!all && (buff.options ? !tag : choice !== primary(action.id))) continue;
      const id = all ? choice : primary(action.id);
      if (fx.definitionId !== 'pf1e-arm-' + stableHash([spell.id, id])) continue;
    }
    const cl = Math.max(1, Math.min(1000, Math.floor(fx.source.effectLevel || 1)));
    const name = spell.name;
    const extra = (formula, damageType = '无类型') => {
      const family = buff.family || spell.id;
      if (families.has(family)) return;
      families.add(family);
      (result.riders ||= []).push({ formula, damageType, woundType: 'L', label: name, multiplyOnCrit: false });
      notes.push(name + ' · +' + formula + ' ' + damageType);
    };
    const effect = (key) => (result.onHit ||= []).push({ key, name, dc: fx.source.effectDc, cl });
    if (tag) traits(tag);
    if (buff.enhancement)
      best = Math.max(
        best,
        all ? 1 : buff.enhancement === 'quarter' ? Math.min(5, Math.max(1, Math.floor(cl / 4))) : buff.enhancement
      );
    if (buff.keen) result.keen = true;
    if (buff.confirm) result.confirmBonus = { name, value: Math.min(7, 2 + Math.floor(cl / 4)) };
    if (buff.bless && alignment?.includes('邪恶')) {
      traits('魔法', '善良');
      result.blessed = true;
    }
    if (buff.alignment) {
      traits(buff.alignment);
      if (alignment?.includes(buff.alignment === '善良' ? '邪恶' : '善良')) extra('2d6', buff.alignment);
    }
    if (buff.club) result.apparent = 2;
    if (buff.awe) {
      add(name, 0, Math.max(0, 2 - bonus(combat, 'damage', 'sacred')));
      effect('awe');
    }
    if (buff.disrupt && undead) {
      if (!target.system.identity.level) notes.push(name + ' · 缺少目标 HD，无法判断是否需要豁免');
      else if (target.system.identity.level <= cl) effect('disrupt');
    }
    if (buff.funereal && undead && !/传奇|史诗|epic/i.test(options.defense?.dr || ''))
      result.penetration = (result.penetration || 0) + 5;
    if (buff.light) {
      traits('善良', '魔法');
      if (undead) {
        add(name, Math.max(0, 2 - bonus(combat, 'attack', 'sacred')));
        extra('1d6', '光');
      }
    }
    if (buff.bane && kind === 'outsider' && (alignment?.includes('邪恶') || /邪恶|evil/i.test(tags))) {
      add(name, 2, 2);
      extra('2d6');
      traits('魔法');
      if (/邪恶|evil/i.test(tags)) effect('bane');
    }
    if (buff.daybreak && (undead || /阳光|sunlight/i.test(tags))) extra('1d6', '光');
    if (buff.moonrise) {
      traits('魔法', '银');
      if (undead && /虚体|incorporeal/i.test(tags)) extra('1d8');
    }
    if (buff.fist && action.id === 'pf1e-unarmed-strike') {
      result.lethalUnarmed = true;
      if (!result.weaponDice) result.weaponDice = combat.size === 'small' ? '1d4' : '1d6';
    }
    if (buff.extra) extra(buff.extra, buff.energy);
    if (buff.bleed && !options.defense?.immuneBleed) effect('bleed');
    if (buff.resound) effect('resound');
  }
  if (best) {
    add(
      '武器增强',
      Math.max(0, best - bonus(combat, 'attack', 'enhancement')),
      Math.max(0, best - bonus(combat, 'damage', 'enhancement'))
    );
    traits('魔法');
  }
  if (result.blessed && (result.keen || result.confirmBonus || result.falcon)) result.blessed = false;
  if (result.blessed) notes.push('祝福武器 · 对邪恶目标自动确认重击');
}

export function resolveWeaponRiders({ effects, check, totalDamage, defense, save, rng, applied }) {
  if (!check.hit) return;
  for (const { key, name, dc, cl } of effects) {
    function put(id, rounds, stacks = 1) {
      if (defense?.immunities?.includes({ shaken: '恐惧', stunned: '震慑' }[id])) return;
      const statusId = 'pf1e-' + id;
      const op = {
        statusId,
        trigger: 'onHit',
        stacks,
        note: name,
        ...(rounds ? { duration: { unit: 'rounds', value: rounds } } : { indefinite: true }),
      };
      const old = applied.find((o) => o.statusId === statusId);
      if (!old) applied.push(op);
      else if (rounds > (old.duration?.value || 0)) Object.assign(old, op);
    }
    function resisted(ability) {
      if (!Number.isSafeInteger(dc)) return true;
      const roll = save(ability, dc);
      (check.riderSaves ||= []).push({
        name,
        dc,
        ability,
        natural: roll.natural,
        total: roll.total,
        passed: roll.saveSucceeded,
      });
      return roll.saveSucceeded;
    }
    if (key === 'disrupt' && !resisted('will')) put('slain');
    if (key === 'bleed' && totalDamage > 0 && cl >= 2) put('bleed', null, Math.min(5, Math.floor(cl / 2)));
    if (!check.isCrit) continue;
    if (key === 'wrath') put('wrath', 1);
    if (key === 'bloody') put('bleed');
    if (key === 'awe') put('shaken', 1);
    if (key === 'bane') {
      if (resisted('fort')) put('sickened', 1);
      else put('nauseated', rollDice('1d3', { rng }).total);
    }
    if (key === 'resound' && !resisted('fort')) {
      put('stunned', 1);
      put('deafened', rollDice('1d6', { rng }).total);
    }
  }
}
