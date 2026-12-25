// Portable envelope. Adapters own the math, vocabulary, catalog and character
// fields. Import is one actor edit, even when a file mixes active and passive cards.
export const CARD_FORMAT_VERSION = 2;
export const CARD_FILE_BYTES = 1024 * 1024;
export const CARD_PACK_LIMIT = 4096;
const instanceId = () =>
  'card-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));

export function checkCard(condition, message, code = 'invalid_rule_card') {
  if (!condition) throw Object.assign(new Error(message), { code });
}

export function cardShape(data, required, optional = [], label = '卡片') {
  checkCard(data && typeof data === 'object' && !Array.isArray(data), label + '应为对象');
  for (const key of Object.keys(data)) {
    checkCard(required.includes(key) || optional.includes(key), label + '不支持字段 ' + key.slice(0, 60));
  }
  for (const key of required) checkCard(Object.hasOwn(data, key), label + '缺少字段 ' + key);
}

const encoder = new TextEncoder();
const bytes = (text) => encoder.encode(text).byteLength;

// Pretty printing may more than double a large but otherwise valid pack.
// Never hand the user a download the importer will reject for whitespace.
export function stringifyCardFile(value) {
  const pretty = JSON.stringify(value, null, 2);
  if (bytes(pretty) <= CARD_FILE_BYTES) return pretty;
  const compact = JSON.stringify(value);
  checkCard(bytes(compact) <= CARD_FILE_BYTES, '单个规则卡包超过 1 MiB，请分包');
  return compact;
}

// A character can collect more than one file's worth of cards over time.
// Measure the UTF-8 wire format, preserving order and complete cards.
export function splitCardPack(pack) {
  const header = { ...pack, cards: [] };
  const overhead = bytes(JSON.stringify(header));
  const parts = [];
  let cards = [],
    size = overhead;
  for (const entry of pack.cards) {
    const n = bytes(JSON.stringify(entry));
    checkCard(n + overhead <= CARD_FILE_BYTES, '单张卡超过文件大小限制');
    if (cards.length === CARD_PACK_LIMIT || size + n + (cards.length ? 1 : 0) > CARD_FILE_BYTES) {
      parts.push({ ...header, cards });
      size = overhead;
      cards = [];
    }
    size += n + (cards.length ? 1 : 0);
    cards.push(entry);
  }
  if (cards.length || !parts.length) parts.push({ ...header, cards });
  return parts;
}

export function readCardFile(input) {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  checkCard(text && bytes(text) <= CARD_FILE_BYTES, '规则卡文件为空或超过 1 MB');
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input.replace(/^\uFEFF/, ''));
  } catch {
    checkCard(false, 'JSON 格式错误，请检查双引号、逗号与括号');
  }
}

export function createCardPackService({ ruleset, passive, active }) {
  const wrap = (cards) => ({ version: CARD_FORMAT_VERSION, ruleset, cards });
  const asPassive = ({ version, ruleset: id, ...data }) => ({ mode: 'passive', ...data });
  function parse(input, actor) {
    const file = readCardFile(input);
    if (file?.version === 1) return wrap([asPassive(passive.parse(file, actor))]);
    cardShape(file, ['version', 'ruleset', 'cards'], [], '规则卡包');
    checkCard(file.version === CARD_FORMAT_VERSION && file.ruleset === ruleset, '规则卡版本或规则集与当前世界不一致');
    checkCard(
      Array.isArray(file.cards) && file.cards.length && file.cards.length <= CARD_PACK_LIMIT,
      '请选择 1 至 ' + CARD_PACK_LIMIT + ' 张规则卡'
    );
    const normalized = wrap(
      file.cards.map((entry, i) => {
        try {
          if (entry?.mode === 'passive') {
            if (Object.hasOwn(entry, 'ref') && passive.parseReference) return passive.parseReference(entry, actor);
            const { mode, ...body } = entry;
            checkCard(
              !Object.hasOwn(body, 'version') && !Object.hasOwn(body, 'ruleset'),
              '卡片版本和规则集应在文件开头指定'
            );
            return asPassive(passive.parse({ version: 1, ruleset, ...body }, actor));
          }
          checkCard(entry?.mode === 'active', '请选择主动释放或被动生效');
          return active.parse(entry, actor);
        } catch (error) {
          checkCard(false, '第 ' + (i + 1) + ' 张 · ' + error.message, error.code);
        }
      })
    );
    // The preview is also the canonical payload used for save and approval.
    checkCard(bytes(JSON.stringify(normalized)) <= CARD_FILE_BYTES, '补全默认值后卡包超过 1 MiB，请分成较小的卡包');
    return normalized;
  }

  // Only a successful plan is written back. In particular, spell registration
  // and passive effects cannot survive a later failure in the same file.
  function plan(actor, input, { expected, remove = false, passiveIds, effects } = {}) {
    const pack = parse(input, actor);
    const draft = { ...actor, system: structuredClone(actor.system) };
    const rows = [];
    let previous;
    if (expected !== undefined) {
      previous = parse(wrap([expected]), actor).cards[0];
      const card = pack.cards[0];
      checkCard(
        pack.cards.length === 1 &&
          previous.mode === 'active' &&
          card.mode === 'active' &&
          active.sameIdentity(previous, card),
        '仅能编辑同一张主动卡'
      );
    }
    checkCard(!remove || previous, '移除前需要核对原卡', 'document_field_conflict');
    for (const [index, card] of pack.cards.entries()) {
      try {
        if (card.mode === 'passive') {
          const { mode, ...body } = card;
          const passiveCard = { version: 1, ruleset, ...body };
          const options = { id: passiveIds?.[index] ?? 'card-preview-' + index, effects };
          const row = card.ref
            ? passive.installFeature(draft, card, options)
            : passive.install(draft, passiveCard, options);
          rows.push({ mode, ...row });
        } else {
          rows.push({ mode: card.mode, type: card.type, ...active.install(draft, card, { previous, remove }) });
        }
      } catch (error) {
        checkCard(false, '第 ' + (index + 1) + ' 张 · ' + error.message, error.code);
      }
    }
    active.syncPowers?.(draft.system);
    const skipped = rows.filter((r) => r.disposition === 'skip').length;
    const changed = rows.length - skipped;
    return { draft, result: { pack, rows, changed, skipped } };
  }

  function operation(pack, { expected, remove = false } = {}) {
    const passiveIds = {};
    pack.cards.forEach((card, i) => {
      if (card.mode === 'passive') passiveIds[i] = instanceId();
    });
    return {
      type: 'ruleCard.import',
      pack,
      ...(expected && { expected }),
      ...(remove && { remove }),
      ...(Object.keys(passiveIds).length ? { passiveIds } : {}),
    };
  }

  function apply(actor, op) {
    try {
      cardShape(op, ['type', 'pack'], ['expected', 'remove', 'passiveIds'], '导入操作');
      checkCard(op.remove === undefined || typeof op.remove === 'boolean', '移除参数须为布尔值');
      const passiveIds = { ...op.passiveIds };
      if (Array.isArray(op.pack?.cards)) {
        op.pack.cards.forEach((entry, i) => {
          if (entry?.mode === 'passive') passiveIds[i] ||= instanceId();
        });
      }
      const { draft, result } = plan(actor, op.pack, { ...op, passiveIds });
      if (!result.changed)
        return { changed: false, blocked: 'duplicate_rule_card', message: '这些卡片已在角色中，未重复添加' };
      actor.system = draft.system;
      return { changed: true, imported: result.changed, skipped: result.skipped };
    } catch (error) {
      if (!error.code) throw error;
      return { changed: false, blocked: error.code, message: error.message };
    }
  }

  function exportActor(actor) {
    const entries = [],
      unsupported = [];
    for (const f of actor.system.features || []) {
      if (f.ruleCard) entries.push(asPassive(passive.export(f)));
      else if (f.invalidRuleCard) unsupported.push(f.name);
      else if (passive.reference) {
        const reference = passive.reference(f);
        if (reference) {
          try {
            entries.push(passive.parseReference(reference, actor));
          } catch {
            unsupported.push(f.name);
          }
        }
      }
    }
    for (const action of actor.system.actions || []) {
      const entry = active.fromAction(action);
      if (entry?.grantedBy) continue;
      if (entry) entries.push(entry);
      else unsupported.push(action.name || action.id);
    }
    return { pack: wrap(entries), unsupported };
  }
  return Object.freeze({
    ruleset,
    wrap,
    parse,
    asPassive,
    operation,
    apply,
    exportActor,
    preview(actor, input, options) {
      const { draft, result } = plan(actor, input, options);
      active.previewRows?.(draft, result.pack.cards, result.rows, options?.effects);
      return result;
    },
    ...(passive.reference && {
      builtIn: Object.freeze({ catalog: passive.catalog, choice: passive.choice, reference: passive.reference }),
    }),
    active,
  });
}
