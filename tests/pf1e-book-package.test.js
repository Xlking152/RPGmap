import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { build } from 'vite';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pf1eRuleset } from '../src/rulesets/pf1e/index.js';
import { buildRulesetPackage } from '../scripts/build-ruleset.mjs';
import { ruleBoundary } from '../scripts/rule-boundary.mjs';
import { parseBestiary } from '../scripts/pf1e-bestiary.mjs';
import { changeBook } from '../scripts/pf1e-local.mjs';

function preview(workerFile, options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData:{ task:'pf1e-book', op:'preview', ...options } });
    worker.once('error', reject);
    let result;
    worker.once('message', message => { result = message; });
    worker.once('exit', code => code || !result ? reject(new Error('book worker exited ' + code)) : resolve(result));
  });
}

test('desktop book worker reads only verified distribution resources and rejects a partial reference without activation', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'rpgmap-book-package-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const dir = name => path.join(root, name);
  const bundledDir = dir('bundled-rules'), userDir = dir('private'), extractedDir = dir('sample');
  await mkdir(bundledDir);
  await mkdir(extractedDir);
  const input = dir('sample.chm');
  await writeFile(path.join(extractedDir, 'page_299.html'),
    '<p>测试兽 (Sample) 起始数据 体型 小型 速度 30尺; 攻击 啮咬 (1d6); 属性 力量12 敏捷14 体质10 智力2 感知8 魅力6</p>');
  const { monsters } = await parseBestiary(extractedDir);
  assert.equal(monsters.length, 1);
  assert.equal(monsters[0].system.actions[0].check.bonusFormula, '3');
  assert.equal(monsters[0].system.tokenAppearance.diameterMeters, pf1eRuleset.catalogue.book.sizes.small.diameterMeters);
  const options = { input, userDir, extractedDir };
  const builtinDir = fileURLToPath(new URL('../packs/', import.meta.url));
  const incomplete = /原书数据不完整/;
  await assert.rejects(changeBook({ ...options, builtinDir, op:'preview' }), incomplete);
  const { bytes, receipt } = await buildRulesetPackage(pf1eRuleset);
  const archive = path.join(bundledDir, receipt.filename);
  await writeFile(archive, bytes);
  const entry = fileURLToPath(new URL('../scripts/pf1e-local.mjs', import.meta.url));
  const outDir = dir('server');
  await build({
    configFile: false, logLevel: 'error', ssr: { noExternal:true },
    plugins:[ruleBoundary({ distribution:[receipt] })],
    build: { ssr: true, target:'es2022', minify:false, outDir,
      rollupOptions: { external: id => id.startsWith('node:'), output: { entryFileNames: 'worker.mjs' } },
      lib: { entry, formats: ['es'] },
    },
  });
  const worker = path.join(outDir, 'worker.mjs');
  assert.match((await preview(worker, { ...options, bundledDir })).error, incomplete);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  await writeFile(archive, damaged);
  // Even valid loose data supplied by the caller cannot override the receipt.
  assert.match((await preview(worker, { ...options, builtinDir, bundledDir })).error, /完整性校验失败/);
  assert.deepEqual(await readdir(path.join(userDir, '.reference')), []);
});
