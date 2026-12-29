import { creatureKind } from './creatures.js';
import { rollEffectDice } from './metamagic.js';

const fail = message => { throw Object.assign(Error(message),{code:'invalid_ground_spell'}); };

// Only a reviewed entry from the trusted spell index can opt into surface
// placement. Keep this distinct from the old, optional terrain destruction.
export function groundSpell(profile, options={}) {
  const { mapKind:kind, action, scalingLevel:cl, durationFactor=1 } = profile;
  const fire = kind === 'fireWall', stone = kind === 'stoneWall', wall = stone || fire;
  if (!wall && kind !== 'oil' && kind !== 'pit') fail('该法术未配置地图施放。');
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(k=>!(wall && k==='lengthMeters' || fire && k==='hotSide')))
    fail('请只提交此法术允许的地图参数。');
  const requiresApproval=stone || kind==='pit';
  const base = {kind, requiresApproval};
  if (!wall) {
    const size = action.targeting.sizeMeters;
    const rounds = (kind==='oil' ? 10*cl : 1+cl)*durationFactor;
    const depthMeters = action.environmentDestruction?.pitDepthMeters;
    const label = depthMeters ? '深 '+depthMeters+' 米的临时坑 · GM 确认避险' : '易滑油面 · 入区由 GM 裁定';
    return {...base,lengthMeters:size,widthMeters:size,duration:'rounds',rounds,
      ...(depthMeters && {depthMeters}),summary:size+' 米见方 · '+label+' · '+rounds+' 轮'};
  }
  // Straight walls use the map's 3 m wall preset. The stone limit is an
  // area budget of one 5 ft square per level, not 5 feet of linear length.
  const heightMeters=3, widthMeters=.4;
  const maxLengthMeters=stone ? 2.25*cl/heightMeters : 6*cl;
  const {lengthMeters=Math.min(6,maxLengthMeters),hotSide='left'}=options;
  if (!Number.isFinite(lengthMeters) || lengthMeters<.1 || lengthMeters>maxLengthMeters)
    fail('墙长须在 0.1 至 '+maxLengthMeters+' 米之间。');
  const spec={...base,lengthMeters,maxLengthMeters,widthMeters,heightMeters};
  const dim=lengthMeters+' × '+heightMeters+' 米 · ';
  if (stone) return {...spec,duration:'permanent',summary:dim+'永久石墙 · 挡路挡视线 · GM 确认'};
  if (!['left','right'].includes(hotSide)) fail('请选择火墙的热侧。');
  const rounds=cl*durationFactor;
  const formulas={through:action.effects.damage[0].formula,near:'2d4',far:'1d4'};
  return {...spec,hotSide,formulas,nearMeters:3,farMeters:6,duration:'concentration',rounds,
    summary:dim+'火墙 · 可穿越，挡视线 · '+(hotSide==='left'?'左':'右')+'侧放热 · 专注结束后 '+rounds+' 轮'};
}

export function groundMetamagic(kind,meta) {
  return !meta?.some(k=>k==='focused' || k==='selective' || kind==='fireWall' &&
    !['quicken','silent','still','logical','intuitive','reach','reach2','reach3','enlarge','extend'].includes(k));
}

export function applyGroundSpell(profile,options,choice,original) {
  if (choice!==undefined || original) fail('地图施法不能同时手选效果或续用。');
  const ground=groundSpell(profile,options);
  if (!groundMetamagic(ground.kind,profile.metamagic)) fail('此超魔组合需要手选结算，请改用原施法方式。');
  profile.ground=ground;
  // Map casts own their continuation. Never grant a second, free manual
  // attack or run the old pit-destruction pass alongside a temporary pit.
  delete profile.repeat;
  delete profile.effectOptions;
  const {action}=profile;
  delete action.environmentDestruction;
  action.terrain=null;
  action.targeting={mode:'rect',sizeMeters:ground.lengthMeters,widthMeters:ground.widthMeters,
    includeAllies:true,includeSelf:true};
}

export const fireWallFormula=(base,kind)=>kind==='undead' ? '('+base+')*2' : base;

// Subsequent contacts use P5 mitigation and receipts. Never evaluate
// arbitrary map text, or re-roll spell resistance without the original cast.
export function rollGroundDamage({formula,actor,defense,rng}) {
  if (defense?.sr>0 || typeof formula!=='string' || !/^(?:2d6\+(?:[1-9]|1\d|20)|[12]d4)$/.test(formula)) return null;
  const dice=fireWallFormula(formula,creatureKind(actor));
  return {formula:dice,amount:rollEffectDice(dice,rng).total};
}
