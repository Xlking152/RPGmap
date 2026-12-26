import { cardShape, checkCard, checkSize, sameData } from './data.js';
import { readLibraryInput } from './format.js';
import { categoryIndex } from './directories.js';
import { createTemplateIndex } from './templates.js';

export function templateFile(pack, ids) {
  const index = createTemplateIndex(pack.templates);
  const templates = ids ? index.dependencies(ids) : structuredClone(pack.templates || []);
  const categories = pack.categories ? categoryIndex(pack.categories, templates) : undefined;
  const file = { kind: 'rule-card-templates', version: 1, ruleset: pack.ruleset, templates };
  if (categories) file.categories = ids ? categories.dependencies() : structuredClone(pack.categories);
  checkSize(file);
  return file;
}

// Validate the entire set, including unused children and every existing card,
// before replacing the in-memory copy in the editor.
export function validateWorkspace(pack, library, actor) {
  templateFile(pack);
  checkCard(pack.ruleset === library.ruleset, '规则集不匹配');
  for (const template of pack.templates || []) {
    const unsupported = template.modules?.find(k => !library.modules.includes(k));
    checkCard(!unsupported, '当前规则不支持模块 ' + unsupported);
  }
  return pack.cards.length ? library.collection(pack, actor) : structuredClone(pack);
}

export function importTemplates(input, pack, library, actor) {
  const file = readLibraryInput(input);
  cardShape(file, ['kind', 'version', 'ruleset', 'templates'], ['categories'], '模板文件');
  checkCard(file.kind === 'rule-card-templates' && file.version === 1 && file.ruleset === library.ruleset,
    '模板文件格式、版本或规则集不匹配');
  templateFile(file);
  const next = structuredClone(pack);
  for (const key of ['templates','categories']) {
    if (!file[key]) continue;
    const list = next[key] ||= [];
    for (const row of file[key]) {
      const found = list.find(other => row.id === other.id);
      checkCard(!found || sameData(row, found), '同编号内容不同，未覆盖 ' + row.id);
      if (!found) list.push(structuredClone(row));
    }
  }
  return validateWorkspace(next, library, actor);
}


// A derived template often changes only its captions. Preserve existing
// mechanics, including costs, and values whose field contracts still match.
export function retargetCard(draft, before, after) {
  const card = structuredClone(draft), removed = [];
  card.templateId = after.id;
  for (const key of Object.keys(card.modules || {})) {
    if (after.modules.includes(key)) continue;
    removed.push(key);
    delete card.modules[key];
  }
  for (const [id,value] of Object.entries(card.values || {})) {
    const old = before.fields.find(f => f.id === id);
    const next = after.fields.find(f => f.id === id);
    if (next && next.type === old?.type && (next.type !== 'select' || next.options.includes(value))) continue;
    removed.push(old?.label || id);
    delete card.values[id];
  }
  if (!Object.keys(card.values || {}).length) delete card.values;
  if (!Object.keys(card.modules || {}).length) delete card.modules;
  return {card, removed};
}
