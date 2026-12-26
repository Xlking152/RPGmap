import { withoutOwnedGrants } from '../rule-cards/links.js';
import { CARD_PACK_LIMIT, cardShape, checkCard, checkSize, createCardInstanceId, readCardFile } from '../rule-cards/data.js';

// Compatibility entry point used by the existing v1/v2 editor and callers.
// File limits, validation and instance IDs are shared with the v3 library.
export { CARD_FILE_BYTES, CARD_PACK_LIMIT, cardShape, checkCard, readCardFile, splitCardPack, stringifyCardFile } from '../rule-cards/data.js';
export const CARD_FORMAT_VERSION = 2;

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
    checkSize(normalized, '补全默认值后卡包超过 1 MiB，请分成较小的卡包');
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
      if (card.mode === 'passive') passiveIds[i] = createCardInstanceId();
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
          if (entry?.mode === 'passive') passiveIds[i] ||= createCardInstanceId();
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
    // A v2-only caller cannot represent a v3 definition. Report it once,
    // instead of exporting its native actions and bonuses as separate cards.
    for (const group of actor.system.cardLibrary || []) {
      for (const card of group.pack.cards) unsupported.push(card.name);
    }
    actor = withoutOwnedGrants(actor);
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
      builtIn: Object.freeze({
        catalog: passive.catalog, choice: passive.choice, reference: passive.reference, parseReference: passive.parseReference,
      }),
    }),
    active,
  });
}
