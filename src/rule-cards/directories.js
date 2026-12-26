import { cardShape, checkCard, checkId, checkText } from './data.js';

// Flat references keep packages editable and allow parent-after-child files.
// A missing catalogue is the earlier v3 free-form category format.
export function categoryIndex(categories, templates = [], cards = []) {
  const rows = categories === undefined ? [] : categories;
  checkCard(Array.isArray(rows) && rows.length <= 256, '分类列表无效或超过 256 项');
  const map = new Map(), paths = new Map();
  for (const entry of rows) {
    cardShape(entry, ['id', 'name'], ['parent', 'icon'], '分类');
    checkId(entry.id, '分类编号');
    checkText(entry.name, '分类名称');
    if (entry.parent !== undefined) checkId(entry.parent, '父分类');
    if (entry.icon !== undefined) checkId(entry.icon, '分类图标');
    checkCard(!map.has(entry.id), '分类编号重复 ' + entry.id);
    map.set(entry.id, entry);
  }
  function chain(id, seen = []) {
    if (paths.has(id)) return paths.get(id);
    const row = map.get(id);
    checkCard(row, '缺少分类 ' + [...seen, id].join(' → '));
    checkCard(!seen.includes(id), '分类循环 ' + [...seen, id].join(' → '));
    const path = [...(row.parent ? chain(row.parent, [...seen, id]) : []), id];
    paths.set(id, path);
    return path;
  }
  for (const id of map.keys()) chain(id);
  const needed = new Set();
  if (categories !== undefined) {
    for (const row of [...templates, ...cards]) {
      if (row?.category !== undefined) for (const id of chain(row.category)) needed.add(id);
    }
  }
  return {
    path: id => [...(paths.get(id) || [])],
    label: id => paths.has(id) ? paths.get(id).map(key => map.get(key).name).join(' / ') : id,
    dependencies: () => structuredClone(rows.filter(row => needed.has(row.id))),
  };
}
