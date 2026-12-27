import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'vite';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { ruleBoundary } from './rule-boundary.mjs';
import { buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { mapFileHash } from '../src/packages/map-archive.js';
import { parseCompendiumPackJson } from '../src/content/exchange-format.js';
import { describeCompendium } from '../deployment/local-server/compendium-directory.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// Ship just the bound WebPs for this rule. Aliases and multiple uses share
// the same archive file. Authoring PNGs, prompts and previews stay outside.
async function addLibraryIcons(id, files, resources) {
  const base = path.join(root, '素材库', 'ui-icons');
  const index = JSON.parse(await readFile(path.join(base, 'index.json'), 'utf8'));
  const icons = new Map(index.icons.map(icon=>[icon.iconId, icon]));
  const captions = {};
  const primary = new Map(), families = new Map();
  for (const key of [...Object.keys(index.resources), ...Object.keys(index.legacyKeys || {})]) {
    const [rule, category, itemId] = key.split('/');
    if (rule !== id) continue;
    const row = index.resources[index.legacyKeys?.[key] ?? key];
    const icon = icons.get(row.iconId);
    if (!icon || !/^[a-z0-9_-]+$/i.test(icon.iconId) || !/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.webp$/i.test(icon.path)) {
      throw new Error('图标路径无效 ' + key);
    }
    const file = 'assets/icons/' + icon.iconId + '.webp';
    if (!files.has(file)) {
      const bytes = await readFile(path.join(base, icon.path));
      if (createHash('sha256').update(bytes).digest('hex') !== icon.sha256) throw new Error('图标摘要不符 ' + key);
      files.set(file, bytes);
    }
    const ref = 'icon.' + category + '.' + itemId;
    resources[ref] = file;
    // A crest may identify hundreds of distinct advances. Those are lookup
    // keys, not alternate names for the same power.
    if (index.legacyKeys?.[key]) continue;
    if (row.family) {
      // Some images have only family bindings in this rule package.
      // Retain one local representative for the picker in that case.
      if (!families.has(file)) families.set(file,{ref,name:row.name,label:icon.label,names:new Set()});
      const {names}=families.get(file);
      for (const name of [row.name,...(row.aliases || [])]) names.add(name);
      continue;
    }
    if (!primary.has(file)) primary.set(file,ref);
    const related = new Map();
    for (const iconId of [row.iconId, ...row.alternatives]) {
      for (const otherKey of icons.get(iconId).keys) {
        if (otherKey === key || related.has(otherKey)) continue;
        const other = index.resources[otherKey], [ruleId] = otherKey.split('/');
        if (other.family) continue;
        related.set(otherKey,{ name:other.name, rule:index.rulesetNames[ruleId] || ruleId,
          alternate:row.iconId!==other.iconId });
      }
    }
    captions[ref] = {name:row.name, label:icon.label, aliases:row.aliases || [], related:[...related.values()]};
  }
  // Keep lookup-only terms once per shared image, out of the reader's
  // similar rule list. The picker can find a crest by e.g. a variant name.
  for (const [file,{ref,name,label,names}] of families) {
    const key = primary.get(file) || ref;
    const caption = captions[key] ??= {name,label,aliases:[],related:[]};
    names.delete(caption.name);
    if (names.size) caption.keywords = [...names].join(' ');
  }
  if ([...files.keys()].some(file=>file.startsWith('assets/icons/crest-'))) {
    resources.crestLicense = 'assets/icons/crest-license.json';
    const text = await readFile(path.join(base, 'source', 'LICENSE-lucide.txt'), 'utf8');
    files.set(resources.crestLicense, Buffer.from(JSON.stringify({name:'Lucide', text})));
  }
  resources.libraryIcons = 'assets/library-icons.json';
  files.set(resources.libraryIcons,Buffer.from(JSON.stringify(captions)));
}

export async function publicRuleAssets(id) {
  const files = new Map(), resources = {};
  const add = (key, name, payload) => {
    if (files.has(name) || Object.hasOwn(resources, key)) throw new Error('重复的规则资源 ' + name);
    files.set(name, payload);
    resources[key] = name;
  };
  if (['pf1e', 'infinite-horror'].includes(id)) {
    const dir = path.join(root, 'packs', id);
    const reviewed = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const packs = [];
    for (const { file, packId, count } of reviewed.packs) {
      if (!/^[a-z0-9_-]+\.json$/i.test(file)) throw new Error('资料清单文件名无效');
      const bytes = await readFile(path.join(dir, file));
      const parsed = parseCompendiumPackJson(bytes.toString('utf8'), id, {includeBuckets:false});
      if (!parsed.ok || parsed.packId !== packId || parsed.pack.items.length !== count || bytes.length > 8*1024*1024) {
        throw new Error('规则资料清单不符 ' + file);
      }
      // Preserve every public field, including provenance outside the normalized
      // exchange schema. Only omit the whitespace of the authoring JSON.
      add('compendium.' + packId, 'assets/compendium/' + file, Buffer.from(JSON.stringify(JSON.parse(bytes))));
      packs.push(describeCompendium(parsed.pack));
    }
    add('compendiumDirectory', 'assets/compendium-directory.json',
      Buffer.from(JSON.stringify({ version:1, rulesetId:id, packs })));
    await addLibraryIcons(id, files, resources);
  }
  if (id === 'pf1e') {
    const builder = new Worker(new URL('./public-card-directory.mjs',import.meta.url),
      {workerData:{files,resources},execArgv:[]});
    const [index] = await once(builder,'message');
    add('cardDirectory','assets/card-directory.json',Buffer.from(index.cards));
    add('libraryDirectory','assets/library-directory.json',Buffer.from(index.library));
    add('spellGlyphs', 'assets/spell-glyphs.svg', await readFile(path.join(root, 'src/ui/spell-glyphs.svg')));
    add('notice', 'assets/PF1E-NOTICE.json', await readFile(path.join(root, 'desktop/PF1E-NOTICE.json')));
  }
  return { files, resources };
}

export async function buildRulesetPackage(ruleset, sourceCommit = 'uncommitted') {
  const { id, version, title } = ruleset;
  const owner = id === 'rpgmap-minimal-test' ? 'minimal' : id;
  if (!['pf1e', 'infinite-horror', 'minimal'].includes(owner)) throw new Error('Unknown distribution entry');
  const result = await build({
    configFile: false, root, logLevel: 'warn', plugins: [ruleBoundary({ owner })],
    build: { write: false, target: 'esnext', sourcemap: false, minify: true,
      lib: { entry: path.join(root, 'src/rulesets', owner, 'index.js'), formats: ['es'], fileName: () => 'entry.mjs' },
      rollupOptions: { output: { codeSplitting: false } },
    },
  });
  const emitted = (Array.isArray(result) ? result : [result]).flatMap(item => item.output || []);
  const [entry] = emitted;
  if (emitted.length !== 1 || !entry.isEntry || entry.imports.length || entry.dynamicImports.length) {
    throw new Error('规则入口必须是浏览器与服务端均可加载的单一模块');
  }
  const { files, resources } = await publicRuleAssets(id);
  const bytes = buildRulesetArchive({ ruleset, entry: entry.code, files, metadata: { sourceCommit, author:'RPGmap', resources } });
  const { fingerprint } = inspectRulesetArchive(bytes);
  const receipt = { id, version, title, filename: id + '-' + version + '.rpgrules',
    fingerprint, sha256: mapFileHash(bytes), size: bytes.length, sourceCommit, resources };
  return { bytes, receipt };
}
