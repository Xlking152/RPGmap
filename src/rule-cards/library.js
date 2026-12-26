import {
  CARD_PACK_LIMIT, cardShape, checkCard, checkData, checkDescription, checkId, checkSize, checkText,
  createCardInstanceId, sameData, splitCardPack, uniqueList,
} from './data.js';
import { EXTENSION_KIND, LIBRARY_VERSION, isLibraryPack, parseLibraryPack, readLibraryInput, selectDefinitions, splitLibraryPack } from './format.js';
import { createTemplateIndex, resolveFieldValues } from './templates.js';
import { categoryIndex } from './directories.js';
import { attachGrants, releaseGrants } from './ownership.js';
import { definitionDiff } from './revisions.js';
import { holdings, linkedCard, ownsGrant, withoutOwnedGrants } from './links.js';

const conflict = 'document_field_conflict';
const findInstance = (system, id) => {
  for (const record of holdings(system)) if (record.instance.id === id) return record;
  checkCard(false, '角色已不再持有这张卡', conflict);
};

export function mergeDefinitions(current, incoming) {
  if (!current) return structuredClone(incoming);
  checkCard(current.ruleset === incoming.ruleset && current.packId === incoming.packId &&
    current.revision === incoming.revision, '卡包来源或版本发生变化，未覆盖已有定义', conflict);
  for (const key of ['title','description','compatibility']) {
    checkCard(sameData(current[key],incoming[key]), '来源包信息发生变化，请先比较版本', conflict);
  }
  const merged = { ...current };
  for (const key of ['templates', 'categories', 'cards']) {
    if (!current[key] && !incoming[key]) continue;
    const byId = new Map((current[key] || []).map(row => [row.id, row]));
    for (const row of incoming[key] || []) {
      if (byId.has(row.id)) checkCard(sameData(byId.get(row.id), row), '同一编号的定义有变化 ' + row.id, conflict);
      else byId.set(row.id, structuredClone(row));
    }
    merged[key] = [...byId.values()];
  }
  createTemplateIndex(merged.templates);
  categoryIndex(merged.categories, merged.templates, merged.cards);
  return merged;
}

export function validateOverrides(overrides, card, template) {
  cardShape(overrides, [], ['name', 'description', 'values'], '角色自定义内容');
  if (overrides.name !== undefined) checkText(overrides.name, '角色自定义名称');
  if (overrides.description !== undefined) {
    checkDescription(overrides.description);
    checkCard(template.modules.length || overrides.description.trim(), '文字卡需要完整描述');
  }
  if (overrides.values !== undefined) cardShape(overrides.values, [], template.fields.map(f => f.id), '角色自定义字段');
  return resolveFieldValues(template, { ...card.values, ...overrides.values });
}

function describe(group, instance) {
  const { pack } = group;
  const card = pack.cards.find(c => c.id === instance.cardId);
  checkCard(card, '缺少持有卡片的定义');
  const template = createTemplateIndex(pack.templates).resolve(card.templateId);
  const values = validateOverrides(instance.overrides, card, template);
  return structuredClone({
    ruleset: pack.ruleset, packId: pack.packId, revision: pack.revision, template, definition: card, instance,
    card: { ...card, ...instance.overrides, values },
  });
}

function selectionFor(adapter, actor, card, requested, id, existing) {
  cardShape(requested, [], ['bindings', 'overrides', 'enabled'], '学习选项');
  const enabled = requested.enabled === undefined ? (adapter.defaultEnabled?.(card) ?? true) : requested.enabled;
  checkCard(typeof enabled === 'boolean', '启用状态须为布尔值');
  const bindings = adapter.bind(actor, card, requested.bindings === undefined ? {} : requested.bindings, undefined, existing);
  return { id, cardId: card.id, bindings, overrides: structuredClone(requested.overrides === undefined ? {} : requested.overrides), enabled };
}

function reviewRow(card, instance, disposition, details = [], notes = []) {
  return {
    id: instance.id, cardId: card.id, name: card.name, disposition,
    detail: disposition === 'skip' ? '已持有，保留现有选择' : details.join(' · ') || '仅文字说明',
    notes: instance.enabled ? notes : ['已停用'],
  };
}

function planImport(actor, pack, selections, adapter, replay) {
  checkData(selections);
  checkCard(Array.isArray(selections) && (!selections.length && !replay || selections.length === pack.cards.length),
    '学习选项须与卡片逐一对应');
  const draft = { ...actor, system: structuredClone(actor.system) };
  const groups = draft.system.cardLibrary ||= [];
  let group = groups.find(g => g.pack.packId === pack.packId);
  const definitions = mergeDefinitions(group?.pack, pack);
  if (!group) {
    group = { pack: definitions, instances: [] };
    groups.push(group);
  } else group.pack = definitions;
  const index = createTemplateIndex(pack.templates);
  const ids = new Set([...holdings(draft.system)].map(h => h.instance.id));
  // The parser already disallows duplicate definitions in this batch.
  // Only instances from previous imports can match a card being reviewed.
  const held = new Map();
  for (const instance of group.instances) {
    if (!held.has(instance.cardId)) held.set(instance.cardId,[]);
    held.get(instance.cardId).push(instance);
  }
  const rows = [], instances = [];
  for (const [i, card] of pack.cards.entries()) {
    try {
      const options = selections.length ? selections[i] : {};
      let id, requested;
      if (replay) {
        cardShape(options, ['id', 'cardId', 'bindings', 'overrides', 'enabled'], [], '持有记录');
        checkCard(options.cardId === card.id && typeof options.id === 'string' &&
          /^card-[a-zA-Z0-9_-]{1,96}$/.test(options.id), '卡片或实例编号无效');
        id = options.id;
        requested = { bindings: options.bindings, enabled: options.enabled, overrides: options.overrides };
      } else {
        id = createCardInstanceId();
        requested = options;
      }
      const existing = held.get(card.id) || [];
      const selection = selectionFor(adapter, draft, card, requested, id, existing);
      if (replay) checkCard(sameData(selection, options), '角色或绑定选择已变化', conflict);
      validateOverrides(selection.overrides, card, index.resolve(card.templateId));
      const found = existing.find(r => sameData(r.bindings, selection.bindings));
      if (found) {
        checkCard(!replay || found.id === id, '预览后已由其他操作学会这张卡，请重新预览', conflict);
        instances.push({ ...selection, id: found.id });
        rows.push(reviewRow(card, found, 'skip'));
        continue;
      }
      checkCard(ids.size < CARD_PACK_LIMIT, '角色持有的规则卡达到上限');
      checkCard(!ids.has(id), '重复的卡片实例编号', conflict);
      ids.add(id);
      instances.push(selection);
      const instance = { ...selection, generation: 1, links: [] };
      const grants = adapter.grants(draft, card, instance);
      const notes = instance.enabled ? attachGrants(draft.system, instance, grants) : [];
      group.instances.push(instance);
      rows.push(reviewRow(card, instance, 'add', grants.map(g => g.detail), notes));
    } catch (error) {
      checkCard(false, '第 ' + (i + 1) + ' 张 · ' + error.message, error.code);
    }
  }
  adapter.sync?.(draft.system);
  const skipped = rows.filter(row => row.disposition === 'skip').length;
  const op = { type: 'ruleCard.import', pack, instances };
  // A deferred approval must never re-create something the preview skipped.
  if (!replay && skipped && skipped < rows.length) {
    op.instances = instances.filter((_,i) => rows[i].disposition !== 'skip');
    op.pack = selectDefinitions(pack, op.instances.map(row => row.cardId));
  }
  checkSize(instances);
  return { draft, preview: { pack, operation: op, rows, changed: rows.length - skipped, skipped } };
}

function planUpdate(actor, input, adapter, previous) {
  const draft = { ...actor, system:structuredClone(actor.system) };
  const group = draft.system.cardLibrary?.find(g => g.pack.packId === input.packId);
  checkCard(group && group.pack.revision !== input.revision,'请先核对角色持有的卡包版本',conflict);
  const expected = {revision:group.pack.revision, instances:group.instances.map(r => [r.id,r.generation])};
  if (previous !== undefined) checkCard(sameData(previous,expected),'预览后持有记录或角色选择已变化',conflict);
  const pack = selectDefinitions(input,group.instances.map(i => i.cardId));
  const diff = new Map(definitionDiff(group.pack,pack).map(row => [row.card.id,row]));
  const index = createTemplateIndex(pack.templates);
  const rows = [];
  for (const instance of group.instances) {
    const {card,previous:old,fields} = diff.get(instance.cardId);
    validateOverrides(instance.overrides,card,index.resolve(card.templateId));
    const bindings = adapter.bind(draft,card,instance.bindings,old);
    checkCard(sameData(bindings,instance.bindings),'原有选择不适用于新版本 ' + card.name,conflict);
    const changed = !sameData(old.modules,card.modules) || old.name !== card.name;
    // An adapter can use the first name as a stable key for native rows
    // shared with an older card. A new label must not award a second bonus.
    if (old.name !== card.name) instance.grantName ??= old.name;
    const notes = [];
    if (changed && instance.enabled) releaseGrants(draft.system,instance,adapter.keepGrant);
    const grants = adapter.grants(draft,card,instance);
    if (changed && instance.enabled) notes.push(...attachGrants(draft.system,instance,grants));
    instance.generation++;
    const details = [expected.revision + ' → ' + pack.revision, ...grants.map(g => g.detail)];
    if (Object.keys(instance.overrides).length) details.push('保留个人设置');
    rows.push({...reviewRow(card,instance,'update',details,notes),fields});
  }
  group.pack = pack;
  adapter.sync?.(draft.system);
  const operation = {type:'ruleCard.update',pack,expected};
  return {draft,preview:{pack,operation,rows,changed:rows.length,skipped:0}};
}

function planChange(actor, op, adapter) {
  checkData(op);
  cardShape(op, ['type', 'instanceId', 'expectedGeneration', 'action'], ['overrides'], '卡片操作');
  checkCard(op.type === 'ruleCard.change' && ['enable', 'disable', 'remove', 'customize'].includes(op.action),
    '未知的卡片操作');
  checkCard((op.action === 'customize') === Object.hasOwn(op, 'overrides'), '自定义内容与操作不符');
  const draft = { ...actor, system: structuredClone(actor.system) };
  const { group, instance } = findInstance(draft.system, op.instanceId);
  checkCard(instance.generation === op.expectedGeneration, '角色持有的规则卡已变化', conflict);
  const { definition, template } = describe(group, instance);
  const details = [];
  if (op.action === 'customize') {
    validateOverrides(op.overrides, definition, template);
    checkSize(op.overrides);
    instance.overrides = structuredClone(op.overrides);
  } else if (op.action === 'enable') {
    checkCard(!instance.enabled, '这张卡已经启用', conflict);
    const current = selectDefinitions(group.pack, [definition.id]);
    parseLibraryPack(current, adapter, draft);
    const bindings = adapter.bind(draft, definition, instance.bindings, definition);
    checkCard(sameData(bindings, instance.bindings), '原卡的绑定选择已经变化', conflict);
    instance.enabled = true;
    const grants = adapter.grants(draft, definition, instance);
    details.push(...grants.map(g => g.detail), ...attachGrants(draft.system, instance, grants));
  } else {
    checkCard(instance.enabled || op.action === 'remove', '这张卡已经停用', conflict);
    releaseGrants(draft.system, instance, adapter.keepGrant);
    instance.enabled = false;
    if (op.action === 'remove') {
      group.instances = group.instances.filter(r => r !== instance);
      if (group.instances.length) group.pack = selectDefinitions(group.pack, group.instances.map(r => r.cardId));
      else draft.system.cardLibrary = draft.system.cardLibrary.filter(g => g !== group);
    }
  }
  instance.generation++;
  adapter.sync?.(draft.system);
  return { draft, preview: { name: definition.name, details, operation: structuredClone(op), changed: 1 } };
}

// A ruleset must opt into each executable module. An adapter without modules
// can exchange text, but cannot turn a payload into an actor operation.
export function createCardLibrary(config, legacy = null) {
  checkId(config?.ruleset, '规则集编号');
  const modules = Object.freeze([...uniqueList(config.modules ?? [], '支持的模块')]);
  checkCard(!modules.length || typeof config.validate === 'function' && typeof config.grants === 'function',
    '执行模块需要校验和应用接口');
  const adapter = {
    bind(_actor, _card, requested) {
      cardShape(requested, [], [], '角色选择');
      return {};
    },
    grants: () => [],
    ...config, modules,
  };
  function parse(input, actor) {
    const file = readLibraryInput(input);
    if (isLibraryPack(file) || file?.kind === EXTENSION_KIND) return parseLibraryPack(file, adapter, actor);
    checkCard(legacy, '当前规则集不支持这种旧卡包');
    return legacy.parse(file, actor);
  }
  function collection(input, actor) {
    if (!isLibraryPack(input)) return parse(input,actor);
    checkData(input);
    return parseLibraryPack(input,adapter,actor,true);
  }
  function preview(actor, input, options = {}) {
    const pack = collection(input, actor);
    if (!isLibraryPack(pack)) {
      const result = legacy.preview(actor, pack, options);
      // Keep the full v1/v2 preview for review, but never re-grant a skipped
      // entry if the character loses it while a mixed batch awaits approval.
      const requested = result.changed && result.skipped ? {
        ...result.pack, cards:result.pack.cards.filter((_,i)=>result.rows[i].disposition !== 'skip'),
      } : result.pack;
      return { ...result, operation: legacy.operation(requested, options) };
    }
    cardShape(options, [], ['selections'], '学习选项');
    return planImport(actor, pack, options.selections === undefined ? [] : options.selections, adapter, false).preview;
  }
  function plan(actor, op) {
    if (op?.type === 'ruleCard.change') return planChange(actor, op, adapter);
    if (op?.type === 'ruleCard.update') {
      cardShape(op,['type','pack','expected'],[],'更新卡包');
      checkData(op.expected);
      checkCard(isLibraryPack(op.pack),'请选择通用规则卡包');
      return planUpdate(actor,collection(op.pack,actor),adapter,op.expected);
    }
    cardShape(op, ['type', 'pack', 'instances'], [], '规则卡导入');
    checkCard(op.type === 'ruleCard.import' && isLibraryPack(op.pack), '规则卡操作格式不匹配');
    return planImport(actor, collection(op.pack, actor), op.instances, adapter, true);
  }
  function apply(actor, op) {
    try {
      if (legacy && op?.type === 'ruleCard.import' && !isLibraryPack(op.pack)) return legacy.apply(actor, op);
      const { draft, preview: result } = plan(actor, op);
      if (!result.changed) return { changed: false, blocked: 'duplicate_rule_card', message: '角色已拥有这些规则卡' };
      actor.system = draft.system;
      if (op.type === 'ruleCard.change') return { changed: true, instanceId: op.instanceId, action: op.action };
      return { changed: true, imported: result.changed, skipped: result.skipped || 0 };
    } catch (error) {
      if (!error.code) throw error;
      return { changed: false, blocked: error.code, message: error.message };
    }
  }
  return Object.freeze({
    ruleset: adapter.ruleset, version: LIBRARY_VERSION, modules, parse, collection, preview, apply, ownsGrant, linkedCard,
    inspect: adapter.inspect, summary: adapter.summary, native: adapter.native, checks: () => structuredClone(adapter.checks || []),
    resources: actor => structuredClone(adapter.resources?.(actor) || []),
    // Only for definitions already parsed together in a validated batch.
    bindingFields: (actor,card) => adapter.choices?.(actor,card) || [],
    choices(actor, input, cardId) {
      const pack = collection(input, actor);
      const card = isLibraryPack(pack) && pack.cards.find(c => c.id === cardId);
      checkCard(card, '请选择有效的通用规则卡');
      return structuredClone(adapter.choices?.(actor, card) || []);
    },
    handles(op) { return op?.type === 'ruleCard.update' || op?.type === 'ruleCard.change' ||
      op?.type === 'ruleCard.import' && isLibraryPack(op.pack); },
    update(actor,input) {
      const pack = collection(input,actor);
      checkCard(isLibraryPack(pack),'请选择通用规则卡包');
      return planUpdate(actor,pack,adapter).preview;
    },
    previewOperation(actor, op) { return plan(actor, op).preview; },
    change(actor, instanceId, action, overrides) {
      const { instance } = findInstance(actor.system, instanceId);
      return planChange(actor, { type: 'ruleCard.change', instanceId, action, expectedGeneration: instance.generation,
        ...(overrides === undefined ? {} : { overrides }) }, adapter).preview;
    },
    get(actor, instanceId) {
      const { group, instance } = findInstance(actor.system, instanceId);
      return describe(group, instance);
    },
    // Installation and permissions belong to the corresponding stores.
    compare(input, installed, target, actor) {
      checkCard(['world', 'compendium'].includes(target), '未知的规则卡目标');
      const pack = collection(input, actor);
      checkCard(isLibraryPack(pack), '此操作需要通用规则卡包');
      const old = installed?.find(g => g.ruleset === pack.ruleset && g.packId === pack.packId);
      if (!old || old.revision !== pack.revision) return {target,status:old ? 'version' : 'add',pack};
      // Re-importing a subset of one edition never deletes the unselected
      // rows. New ids may be appended, but overlapping definitions must agree.
      const before = {templates:[],...old};
      let merged;
      try { merged = mergeDefinitions(before,pack); }
      catch (err) {
        if (err.code !== conflict) throw err;
        return {target,status:'conflict',pack};
      }
      const retained = merged.cards.length - pack.cards.length;
      if (sameData(before,merged)) return {target,status:'skip',pack:before,retained};
      return {target,status:'extend',pack:collection(merged,actor),retained};
    },
    exportActor(actor) {
      const packs = [];
      const old = legacy?.exportActor(withoutOwnedGrants(actor));
      if (old?.pack.cards.length) packs.push(...splitCardPack(old.pack));
      for (const { pack, instances } of actor.system.cardLibrary || []) {
        const selected = selectDefinitions(pack, instances.map(r => r.cardId));
        packs.push(...splitLibraryPack(selected));
      }
      return { packs, unsupported: old?.unsupported || [] };
    },
  });
}
