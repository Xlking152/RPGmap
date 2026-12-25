// The party's disposition and a creature's PF alignment are independent.
const types = new Map(
  Object.entries({
    不死生物: 'undead',
    亡灵: 'undead',
    不死: 'undead',
    构装体: 'construct',
    构装生物: 'construct',
    异界生物: 'outsider',
    异界: 'outsider',
    龙: 'dragon',
    龙类: 'dragon',
    龙族: 'dragon',
    类人生物: 'humanoid',
    动物: 'animal',
    魔法兽: 'magical beast',
    魔法野兽: 'magical beast',
    巨型类人生物: 'humanoid',
    人形怪物: 'monstrous humanoid',
    人形异怪: 'monstrous humanoid',
    精类: 'fey',
    精灵生物: 'fey',
    植物: 'plant',
    软泥怪: 'ooze',
    异怪: 'aberration',
    虫类: 'vermin',
  })
);
export const creatureKinds = [
  '类人生物',
  '人形怪物',
  '不死生物',
  '构装体',
  '动物',
  '魔法兽',
  '龙类',
  '异界生物',
  '异怪',
  '精类',
  '植物',
  '软泥怪',
  '虫类',
];

export function creatureKind(actor) {
  const identity = actor?.system?.identity || {};
  // Earlier bestiary entries used a structured middle column in the subtitle.
  const tag = String(identity.creatureType || String(identity.subtitle || '').split(' · ')[1] || '')
    .trim()
    .toLowerCase();
  if (tag) return types.get(tag) || tag;
  return types.get(identity.className) || types.get(identity.race) || '';
}

const subtypes = (actor) =>
  String(actor?.system?.identity?.subtypes || '')
    .trim()
    .toLowerCase()
    .split(/[\s,，、;；/]+/)
    .filter(Boolean);
export function sharesSubtype(actor, other) {
  const theirs = subtypes(other);
  return subtypes(actor).some((key) => theirs.includes(key));
}
export const isDemon = (actor) => subtypes(actor).some((key) => key === '恶魔' || key === 'demon');

export function alignmentOf(actor) {
  const tag = String(actor?.system?.identity?.alignment || '')
    .trim()
    .toUpperCase()
    .replace(/^秩序/, '守序');
  if (tag === '中立' || tag === '绝对中立' || tag === 'N') return '中立中立';
  const pair = /^([LNC])([GNE])$/.exec(tag);
  if (pair) return { L: '守序', N: '中立', C: '混乱' }[pair[1]] + { G: '善良', N: '中立', E: '邪恶' }[pair[2]];
  return /^(?:守序|中立|混乱|绝对)?(?:善良|中立|邪恶)$/.test(tag) ? tag : tag === 'N' ? '绝对中立' : '';
}

export function qualifiesForSmite(actor, wanted) {
  const alignment = alignmentOf(actor);
  if (alignment && !alignment.includes(wanted)) return { wasted: true };
  const kind = creatureKind(actor);
  const classes = actor?.system?.classes || [];
  const special =
    kind === 'dragon' ||
    (kind === 'outsider' && String(actor.system.identity.subtypes || '').includes(wanted)) ||
    (wanted === '邪恶'
      ? kind === 'undead' || classes.some((c) => c.id === 'antipaladin' && c.level)
      : classes.some((c) => ['cleric', 'paladin'].includes(c.id) && c.level));
  return { special, verify: !alignment || !kind || (kind === 'outsider' && !actor.system.identity.subtypes) };
}

export function markedBy(effects, opponent, sceneId) {
  if (!opponent) return null;
  return (effects || []).find((f) => {
    const m = f.source?.pool;
    return (
      m?.kind === 'smite' &&
      f.enabled !== false &&
      f.duration?.remaining !== 0 &&
      m.casterId === opponent.id &&
      m.actorId === opponent.actorId &&
      m.sceneId === sceneId
    );
  });
}
