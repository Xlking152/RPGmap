import { readFile } from 'node:fs/promises';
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
  }
  if (id === 'pf1e') {
    const builder = new Worker(new URL('./public-card-directory.mjs',import.meta.url),
      {workerData:{files,resources},execArgv:[]});
    const [index] = await once(builder,'message');
    add('cardDirectory','assets/card-directory.json',Buffer.from(index));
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
