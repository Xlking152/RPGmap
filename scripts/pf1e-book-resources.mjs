import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { developmentRules, distribution } from '../src/ruleset/source-defaults.js';
import { importDistribution, openDistribution } from '../deployment/local-server/bundled-rules.mjs';

// Source tools can run synchronously before a desktop distribution exists.
// The desktop worker has no development rules and never reads loose packs.
export function sourceBook() {
  const source = developmentRules.find(rule => rule.id === 'pf1e');
  if (!source) throw new Error('缺少 PF1e 规则包，无法读取导入配置。');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'packs', 'pf1e');
  const items = name => JSON.parse(readFileSync(path.join(root, name), 'utf8')).items;
  return {
    ...source.catalogue.book,
    get classes() { return items('classes.json'); },
    get archetypes() { return items('archetypes.json'); },
  };
}

// Use the same verified distribution module for the actor sizes, gear rules
// and starter IDs. Never trust an installed extension as a book converter.
export async function bundledBook(bundledDir) {
  const receipt = distribution?.find(item => item.id === 'pf1e');
  if (!receipt) throw new Error('发行清单缺少 PF1e 规则包。');
  const record = await openDistribution(bundledDir, receipt, '');
  await record.open();
  const { default: ruleset } = await importDistribution(record);
  if (ruleset.id !== receipt.id || ruleset.version !== receipt.version || !ruleset.catalogue?.book) {
    throw new Error('PF1e 规则包缺少对应版本的导入配置。');
  }
  const ids = new Set();
  const packs = new Map();
  for (const [key, name] of Object.entries(record.metadata.resources)) {
    if (!key.startsWith('compendium.')) continue;
    const pack = JSON.parse(new TextDecoder().decode(record.payloads.get(name)));
    if ('compendium.' + pack.packId !== key || !Array.isArray(pack.items)) throw new Error('PF1e 资料索引无效。');
    packs.set(name, pack.items);
    for (const item of pack.items) if (item?.id) ids.add(item.id);
  }
  const items = name => {
    const values = packs.get('assets/compendium/' + name);
    if (!values?.length) throw new Error('PF1e 资料缺失 ' + name);
    return values;
  };
  return {
    book: { ...ruleset.catalogue.book, classes:items('classes.json'), archetypes:items('archetypes.json') },
    starter: items('spells.json'), ids,
  };
}
