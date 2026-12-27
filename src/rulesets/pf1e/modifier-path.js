import { canonicalSkillId } from './careers.js';

export function canonicalizePf1eAttributePath(path) {
  const raw = String(path ?? '').trim();
  if (!raw) return '';
  if (raw === 'skills.all' || raw === 'system.skills.all') return 'system.checks.skills';
  // Standard checks are portable. Personal skills.<row id> paths remain
  // actor-local and must never be redirected by a global alias.
  const check = /^(?:system\.)?checks\.skill\.([^.]+)(.*)$/.exec(raw);
  if (check) return 'system.checks.skill.'+(canonicalSkillId(check[1]) || check[1])+check[2];
  if (/^(str|dex|con|int|wis|cha)$/.test(raw)) return `system.attributes.${raw}`;
  const abilityScoreMatch = /^(?:system\.)?(?:abilities|attributes)\.(str|dex|con|int|wis|cha)(?:\.score)?$/i.exec(
    raw
  );
  if (abilityScoreMatch) return `system.attributes.${abilityScoreMatch[1].toLowerCase()}`;
  const abilityModMatch = /^(?:abilities\.)?(str|dex|con|int|wis|cha)\.mod$/i.exec(raw);
  if (abilityModMatch) return `system.abilities.${abilityModMatch[1].toLowerCase()}.mod`;
  const combatShortMatch = /^(meleeAttack|rangedAttack|bab|cmb|cmd|attack|damage|initiative|speedFeet|speed)$/i.exec(
    raw
  );
  if (combatShortMatch) {
    const key = {
      meleeattack: 'meleeAttack',
      rangedattack: 'rangedAttack',
      bab: 'bab',
      cmb: 'cmb',
      cmd: 'cmd',
      attack: 'attack',
      damage: 'damage',
      initiative: 'initiative',
      speedfeet: 'speedFeet',
      speed: 'speedFeet',
    }[combatShortMatch[1].toLowerCase()];
    if (key) return `system.combat.${key}`;
  }
  const defenseShortMatch = /^(ac|touchAc|flatFootedAc|meleeAc|rangedAc)$/i.exec(raw);
  if (defenseShortMatch) {
    const key = {
      ac: 'ac',
      touchac: 'touchAc',
      flatfootedac: 'flatFootedAc',
      meleeac: 'meleeAc',
      rangedac: 'rangedAc',
    }[defenseShortMatch[1].toLowerCase()];
    if (key) return `system.defense.${key}`;
  }
  const saveShortMatch = /^(fort|ref|will)$/i.exec(raw);
  if (saveShortMatch) return `system.saves.${saveShortMatch[1].toLowerCase()}`;
  if (raw.startsWith('system.')) return raw;
  if (/^(attributes|abilities|defense|combat|saves|health|spellcasting|resources|checks|skills)\./.test(raw)) {
    return `system.${raw}`;
  }
  return raw;
}
