export const ACTOR_TYPES = Object.freeze(['pc', 'monster', 'npc', 'summon', 'other']);
export const ACTOR_DISPOSITIONS = Object.freeze(['friendly', 'neutral', 'hostile']);
export const ACTOR_TYPE_LABELS = Object.freeze({
  pc: '玩家 / 友方 (PC)',
  npc: '中立 NPC',
  monster: '敌方怪物',
  summon: '友方召唤物',
  other: '其他',
});
export const ACTOR_DISPOSITION_LABELS = Object.freeze({
  friendly: '友方',
  neutral: '中立',
  hostile: '敌方',
});

const ACTOR_TYPE_SET = new Set(ACTOR_TYPES);
const ACTOR_DISPOSITION_SET = new Set(ACTOR_DISPOSITIONS);

export function normalizeActorType(value, fallback = 'pc') {
  const type = String(value ?? '').trim().toLowerCase();
  return ACTOR_TYPE_SET.has(type) ? type : fallback;
}

export function defaultDispositionForActorType(actorType) {
  const type = normalizeActorType(actorType, 'other');
  if (type === 'pc' || type === 'summon') return 'friendly';
  if (type === 'monster') return 'hostile';
  return 'neutral';
}

export function parseExplicitDisposition(value) {
  if (value === null || value === undefined || value === '') return null;
  const disposition = String(value).trim().toLowerCase();
  return ACTOR_DISPOSITION_SET.has(disposition) ? disposition : null;
}

export function normalizeDisposition(value, actorType = 'pc') {
  return parseExplicitDisposition(value) || defaultDispositionForActorType(actorType);
}

export function resolveActorDisposition(actor, token = null) {
  return parseExplicitDisposition(token?.disposition)
    || parseExplicitDisposition(actor?.disposition)
    || defaultDispositionForActorType(actor?.type);
}

export function normalizePartyId(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const partyId = String(value).trim().slice(0, 80);
  return partyId || fallback;
}

export function normalizeActorClassification(raw = {}, { legacy = false } = {}) {
  const type = normalizeActorType(raw?.type, 'pc');
  const defaultPartyId = legacy || type === 'pc' ? 'party-default' : null;
  return Object.freeze({
    type,
    partyId: normalizePartyId(raw?.partyId, defaultPartyId),
    disposition: normalizeDisposition(raw?.disposition, type),
  });
}

export function actorUsesIndependentInstances(actor) {
  return ['monster', 'npc', 'summon'].includes(String(actor?.type || ''));
}
