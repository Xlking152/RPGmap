export const CARD_FILE_BYTES = 1024 * 1024;
// A stored collection can contain multiple independently validated files.
// Keep it within the existing document transport ceiling.
export const CARD_COLLECTION_BYTES = 8 * CARD_FILE_BYTES;
export const CARD_PACK_LIMIT = 4096;
export const createCardInstanceId = () =>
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
export const bytes = (text) => encoder.encode(text).byteLength;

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

// Content is portable JSON. In-memory callers must obey the same constraints as
// file imports, including when a preview is replayed for approval.
const reserved = new Set(['__proto__', 'prototype', 'constructor']);
export function checkData(value, depth = 0) {
  checkCard(depth <= 32, '卡片数据嵌套过深或有循环');
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)) return;
  checkCard(value && typeof value === 'object', '卡片仅支持 JSON 数据');
  if (Array.isArray(value)) {
    checkCard(value.length <= 65536 && Object.keys(value).length === value.length, '卡片数组不完整或过长');
    for (const item of value) checkData(item, depth + 1);
    return;
  }
  checkCard([Object.prototype, null].includes(Object.getPrototypeOf(value)), '卡片仅支持普通数据对象');
  for (const key of Object.keys(value)) {
    checkCard(!reserved.has(key), '卡片中包含保留字段');
    checkData(value[key], depth + 1);
  }
}

export function checkSize(value, message = '规则卡包超过 1 MiB，请分包') {
  checkCard(bytes(JSON.stringify(value)) <= CARD_FILE_BYTES, message);
}

export function checkCollectionSize(value) {
  const size = bytes(JSON.stringify(value));
  checkCard(size <= CARD_COLLECTION_BYTES, '单次内容超过 8 MiB，请按来源分批处理');
  return size;
}

export function checkId(id, label = '编号') {
  checkCard(typeof id === 'string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.:-]{0,119}$/u.test(id) && !reserved.has(id),
    label + '无效');
}

export function checkText(text, label, max = 120) {
  checkCard(typeof text === 'string' && text.trim() && text.length <= max && !/[\u0000-\u001f]/.test(text),
    label + '应为 1 到 ' + max + ' 个字符');
}

export function checkDescription(text) {
  checkCard(typeof text === 'string' && text.length <= 65536 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text),
    '卡片说明只能包含文字和换行，最长 65536 个字符');
}

export function uniqueList(list, label, limit = 64) {
  checkCard(Array.isArray(list) && list.length <= limit && new Set(list).size === list.length,
    label + '须为不重复的列表，最多 ' + limit + ' 项');
  return list;
}

// Key order in JSON objects is not part of a definition's identity. Array order is.
export function sameData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && sameData(a[k], b[k]));
}
