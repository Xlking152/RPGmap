import { cardShape, checkCard, checkData, checkDescription, checkId, checkText, uniqueList } from './data.js';

const base = [
  { id: 'base', name: '通用规则卡', modules: [], fields: [], labels: { use: '使用', learn: '学习', description: '描述' } },
  { id: 'active', name: '主动技能', modules: ['active'] },
  { id: 'passive', name: '被动技能', modules: ['passive'] },
  { id: 'spell', name: '法术', extends: 'active', modules: ['spell'], labels: { use: '施放' } },
  { id: 'check', name: '检定技能', modules: ['check'], labels: { use: '检定' } },
  { id: 'text', name: '纯文字', modules: [] },
];
const modules = new Set(['active', 'passive', 'spell', 'check']);
const labels = ['use', 'learn', 'description', 'source', 'resource', 'range', 'target', 'effect', 'requirements'];
export const cardBlocks = Object.freeze(['description', 'fields', 'mechanics', 'rules', 'source']);
const fieldProps = ['type', 'label', 'hidden', 'required', 'options', 'default', 'visibleWhen'];
const templateProps = ['name', 'icon', 'category', 'extends', 'revision', 'modules', 'labels', 'fields', 'order', 'blocks'];

function validateValue(field, value) {
  const invalid = '字段「' + field.label + '」的值与类型不符';
  switch (field.type) {
    case 'text': checkDescription(value); break;
    case 'number': checkCard(Number.isFinite(value), invalid); break;
    case 'boolean': checkCard(typeof value === 'boolean', invalid); break;
    case 'select': checkCard(field.options.includes(value), invalid); break;
    default: checkCard(false, '未知的模板字段类型');
  }
}

function mergeFields(parent, patch, order) {
  checkCard(Array.isArray(patch) && patch.length <= 64, '模板字段列表过长或无效');
  const merged = new Map(parent.map(field => [field.id, field]));
  const seen = new Set();
  for (const change of patch) {
    cardShape(change, ['id'], fieldProps, '模板字段');
    checkId(change.id, '字段编号');
    checkCard(!seen.has(change.id), '重复的模板字段 ' + change.id);
    seen.add(change.id);
    const previous = merged.get(change.id);
    const field = { ...previous, ...change };
    checkCard(!previous || field.type === previous.type, '继承字段类型冲突 ' + field.id);
    checkText(field.label, '字段名称');
    checkCard(['text', 'number', 'select', 'boolean'].includes(field.type), '无效的字段类型 ' + field.id);
    for (const key of ['hidden', 'required']) {
      checkCard(field[key] === undefined || typeof field[key] === 'boolean', key + ' 应为开关');
    }
    if (field.type === 'select') {
      const choices = uniqueList(field.options, '选项');
      checkCard(choices.length, '选择字段需要选项');
      for (const choice of choices) checkText(choice, '选项');
    } else checkCard(!Object.hasOwn(field, 'options'), '只有选择字段可以设置选项');
    if (Object.hasOwn(field, 'default')) validateValue(field, field.default);
    merged.set(field.id, field);
  }
  checkCard(merged.size <= 64, '继承后字段超过 64 项');
  for (const field of merged.values()) {
    const condition = field.visibleWhen;
    if (condition === undefined || condition === null) continue;
    cardShape(condition, ['field', 'equals'], [], field.label + ' 的显示条件');
    const controlling = merged.get(condition.field);
    checkCard(controlling, field.label + ' 的显示条件引用了未知字段 ' + condition.field);
    validateValue(controlling, condition.equals);
    const seen = new Set([field.id]);
    for (let next = controlling; next; next = merged.get(next.visibleWhen?.field)) {
      checkCard(!seen.has(next.id), field.label + ' 的显示条件循环引用 ' + next.id);
      seen.add(next.id);
    }
  }
  const first = uniqueList(order, '字段排序');
  for (const id of first) checkCard(merged.has(id), '排序引用了未知字段 ' + id);
  return [...new Set([...first, ...merged.keys()])].map(id => merged.get(id));
}

function expand(raw, parent) {
  const list = uniqueList(raw.modules === undefined ? parent.modules : raw.modules, '功能模块', modules.size);
  for (const key of list) checkCard(modules.has(key), '未知功能模块 ' + key);
  checkCard(!(list.includes('spell') && list.includes('active')), '法术和主动共用一个动作，请选择其一');
  if (raw.labels !== undefined) {
    cardShape(raw.labels, [], labels, '显示名称');
    for (const label of Object.values(raw.labels)) checkText(label, '显示名称');
  }
  const first = uniqueList(raw.blocks === undefined ? [] : raw.blocks, '区块排序', cardBlocks.length);
  for (const key of first) checkCard(cardBlocks.includes(key), '未知区块 ' + key);
  const template = {
    id: raw.id,
    revision: raw.revision === undefined ? '1' : raw.revision,
    name: raw.name === undefined ? parent.name : raw.name,
    modules: list,
    blocks: [...new Set([...first, ...(parent.blocks || cardBlocks)])],
    labels: { ...parent.labels, ...raw.labels },
    fields: mergeFields(parent.fields, raw.fields === undefined ? [] : raw.fields, raw.order === undefined ? [] : raw.order),
  };
  checkId(template.revision, '模板版本');
  checkText(template.name, '模板名称');
  const category = raw.category === undefined ? parent.category : raw.category;
  if (category !== undefined) {
    checkId(category, '模板分类');
    template.category = category;
  }
  const icon = raw.icon === undefined ? parent.icon : raw.icon;
  if (icon !== undefined) {
    checkId(icon, '图标编号');
    template.icon = icon;
  }
  return template;
}

// Resolve the entire graph, including unused templates, before accepting a
// single card. Keep sparse overrides for export and derived fields for display.
export function createTemplateIndex(templates = []) {
  checkData(templates);
  checkCard(Array.isArray(templates) && templates.length <= 256, '模板列表无效或超过 256 项');
  const raw = new Map(base.map(t => [t.id, t]));
  const custom = structuredClone(templates);
  for (const item of custom) {
    cardShape(item, ['id'], templateProps, '卡片模板');
    checkId(item.id, '模板编号');
    if (item.extends !== undefined) checkId(item.extends, '父模板编号');
    checkCard(!raw.has(item.id), '模板重复或试图替换内置模板 ' + item.id);
    raw.set(item.id, item);
  }
  const resolved = new Map();
  function visit(id, path = []) {
    if (resolved.has(id)) return resolved.get(id);
    const chain = [...path, id];
    checkCard(!path.includes(id), '模板循环继承 ' + chain.join(' → '));
    const item = raw.get(id);
    checkCard(item, '找不到模板 ' + chain.join(' → '));
    const parent = id === 'base' ? { fields: [] } : visit(item.extends ?? 'base', chain);
    try {
      const template = expand(item, parent);
      resolved.set(id, template);
      return template;
    } catch (error) {
      checkCard(false, '模板 ' + id + ' · ' + error.message);
    }
  }
  for (const id of raw.keys()) visit(id);
  return Object.freeze({
    resolve(id) { return structuredClone(visit(id)); },
    list() { return structuredClone([...resolved.values()]); },
    dependencies(ids) {
      const needed = new Set();
      for (const id of ids) {
        visit(id);
        for (let key = id; key && !needed.has(key); key = raw.get(key).extends) needed.add(key);
      }
      return structuredClone(custom.filter(t => needed.has(t.id)));
    },
  });
}

// Removing an override restores inheritance. In particular false, zero and
// the empty string are real values, not instructions to inherit.
export function restoreTemplateValue(template, section, key, property) {
  const next = structuredClone(template);
  checkCard(templateProps.includes(section), '未知的模板设置');
  if (section === 'fields' && key !== undefined) {
    const field = next.fields?.find(f => f.id === key);
    if (property !== undefined) {
      checkCard(fieldProps.includes(property), '未知的字段设置');
      if (field) delete field[property];
    }
    if (field && (property === undefined || Object.keys(field).length === 1)) {
      next.fields = next.fields.filter(f => f !== field);
    }
  } else if (section === 'labels' && key !== undefined) {
    checkCard(labels.includes(key), '未知的显示名称');
    if (next.labels) delete next.labels[key];
  } else delete next[section];
  return next;
}

// Conditions only control presentation, never modules, costs or permissions.
export function visibleFields(template, values = {}) {
  const byId = new Map(template.fields.map(f => [f.id, f]));
  return template.fields.filter(field => {
    for (let current = field; current; ) {
      if (current.hidden) return false;
      const when = current.visibleWhen;
      if (!when) return true;
      current = byId.get(when.field);
      if (!current || (Object.hasOwn(values, current.id) ? values[current.id] : current.default) !== when.equals) return false;
    }
  });
}

export function resolveFieldValues(template, values = {}) {
  cardShape(values, [], template.fields.map(f => f.id), '自定义字段');
  const result = {};
  const visible = new Set(visibleFields(template, values));
  for (const field of template.fields) {
    const value = Object.hasOwn(values, field.id) ? values[field.id] : field.default;
    checkCard(!field.required || !visible.has(field) || (value !== undefined && (typeof value !== 'string' || value.trim())),
      '缺少必填字段「' + field.label + '」');
    if (value !== undefined) {
      validateValue(field, value);
      result[field.id] = value;
    }
  }
  return result;
}
