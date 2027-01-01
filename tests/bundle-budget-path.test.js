import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const execute = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/check-bundle-budget.mjs', import.meta.url));
async function fixture(callback) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-budget-path-'));
  try {
    for (const name of ['dist', 'app']) {
      await mkdir(path.join(root, name, '.vite'), { recursive: true });
      await writeFile(path.join(root, name, 'index.js'), 'export const ready = true;');
      await writeFile(path.join(root, name, '.vite/manifest.json'), JSON.stringify({
        'index.html': { isEntry: true, file: 'index.js' },
      }));
    }
    await callback(root);
  } finally {
    assert(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
    assert(path.basename(root).startsWith('rpgmap-budget-path-'));
    await rm(root, { recursive: true, force: true });
  }
}

test('an isolated app build uses the same bundle measurement and fixed limits as dist', async () => {
  await fixture(async root => {
    const normal = JSON.parse((await execute(process.execPath, [script, root, '--strict-budget'])).stdout);
    const isolated = JSON.parse((await execute(process.execPath, [script, root, '--dist', 'app', '--strict-budget'])).stdout);
    assert.deepEqual(isolated, normal);
    assert.deepEqual(isolated.limits, { initialJsGzip: 11726, totalJsGzip: 328432, totalCssGzip: 7429 });
  });
});

test('explicit build paths do not bypass a budget failure', async () => {
  await fixture(async root => {
    await writeFile(path.join(root, 'app', 'oversized.js'), randomBytes(400000).toString('base64'));
    await assert.rejects(execute(process.execPath, [script, root, '--dist', 'app', '--strict-budget']), error => {
      assert.match(error.stderr, /totalJsGzip .* exceeds budget 328432/);
      assert(JSON.parse(error.stdout).measured.totalJsGzip > 328432);
      return true;
    });
  });
});

test('inline CSS is visible in the build report and counted once in UI transfer size', async () => {
  await fixture(async root => {
    const dir = path.join(root, 'dist', 'assets');
    await mkdir(dir);
    const styles = ['.a { color: silver; }', '.b { color: gold; }'];
    const ui = JSON.stringify({ messages: ['示例'], styles });
    const legacy = JSON.stringify(['旧版文案']);
    const rules = JSON.stringify({ labels: ['速度'] });
    await writeFile(path.join(dir, 'zh-CN-123456abcdef.json'), ui);
    await writeFile(path.join(dir, 'zh-CN-fedcba654321.json'), legacy);
    await writeFile(path.join(dir, 'rules-catalogues-ab_CD-09.json'), rules);
    const { measured, catalogues } = JSON.parse((await execute(process.execPath, [script, root, '--strict-budget'])).stdout);
    const uiGzip = gzipSync(ui).length + gzipSync(legacy).length;
    const rulesGzip = gzipSync(rules).length;
    assert.deepEqual(catalogues, {
      uiGzip, rulesGzip, inlineStyleCount: styles.length, inlineStylesGzip: gzipSync(styles.join('\n')).length,
      jsCssAndCataloguesGzip: measured.totalJsGzip + measured.totalCssGzip + uiGzip + rulesGzip,
    });
  });
});

test('desktop 3.1.0+ has fixed whole-app gates and the unchanged bootstrap gate for both output paths', async () => {
  await fixture(async root => {
    const project = path.join(root, 'package.json');
    const check = (...args) => execute(process.execPath, [script, root, '--strict-budget', ...args]);
    const limits = { initialJsGzip: 11726, totalJsGzip: 355000, totalCssGzip: 18500 };
    for (const version of ['3.1.0', '3.2.0']) {
      await writeFile(project, JSON.stringify({ name: 'rpgmap', version }));
      for (const args of [[], ['--dist', 'app']]) {
        assert.deepEqual(JSON.parse((await check(...args)).stdout).limits, limits);
      }
    }
    for (const [file, metric] of [['lazy.css', 'totalCssGzip'], ['worker.js', 'totalJsGzip'], ['index.js', 'initialJsGzip']]) {
      const target = path.join(root, 'app', file);
      await writeFile(target, randomBytes(limits[metric] + 1000).toString('base64'));
      await assert.rejects(check('--dist', 'app'), error => {
        assert.ok(error.stderr.includes('exceeds budget ' + limits[metric]));
        assert.ok(JSON.parse(error.stdout).measured[metric] > limits[metric]);
        return true;
      });
      await writeFile(target, '');
    }
    await writeFile(project, JSON.stringify({ name: 'rpgmap', version: '3.0.0' }));
    assert.deepEqual(JSON.parse((await check()).stdout).limits,
      { initialJsGzip: 11726, totalJsGzip: 328432, totalCssGzip: 7429 });
  });
});

test('desktop 3.3.0+ uses relaxed whole-app and bootstrap gates while still blocking overages', async () => {
  await fixture(async root => {
    const project = path.join(root, 'package.json');
    const check = (...args) => execute(process.execPath, [script, root, '--strict-budget', ...args]);
    const limits33 = { initialJsGzip: 15000, totalJsGzip: 600000, totalCssGzip: 40000 };
    const limits34 = { initialJsGzip: 15000, totalJsGzip: 830000, totalCssGzip: 40000 };
    await writeFile(project, JSON.stringify({ name: 'rpgmap', version: '3.3.0' }));
    for (const args of [[], ['--dist', 'app']]) {
      assert.deepEqual(JSON.parse((await check(...args)).stdout).limits, limits33);
    }
    for (const version of ['3.4.0', '3.5.0', '4.0.0', '4.0.1']) {
      await writeFile(project, JSON.stringify({ name: 'rpgmap', version }));
      for (const args of [[], ['--dist', 'app']]) {
        assert.deepEqual(JSON.parse((await check(...args)).stdout).limits, limits34);
      }
    }
    for (const version of ['4.1.0-rc.1', '4.1.0', '4.1.1', '4.2.0', '4.2.1', '4.2.2', '4.3.0', '4.4.0', '4.4.1']) {
      await writeFile(project, JSON.stringify({ name: 'rpgmap', version }));
      assert.deepEqual(JSON.parse((await check('--dist', 'app')).stdout).limits, { ...limits34, totalJsGzip: 930000 });
    }
    await writeFile(path.join(root, 'app/worker.js'), randomBytes(932000).toString('base64'));
    await assert.rejects(check('--dist', 'app'), /exceeds budget 930000/);
    for (const metadata of [{version:'4.4.1',developmentVersion:'4.5.0'}, {version:'4.5.0'}]) {
      await writeFile(project, JSON.stringify({name:'rpgmap', ...metadata}));
      assert.deepEqual(JSON.parse((await check('--dist','app')).stdout).limits,{...limits34,totalJsGzip:945000});
    }
    await writeFile(path.join(root, 'app/worker.js'), randomBytes(946000).toString('base64'));
    await assert.rejects(check('--dist', 'app'), /exceeds budget 945000/);
    await writeFile(path.join(root, 'app/worker.js'), '');
    await writeFile(project, JSON.stringify({ name: 'rpgmap', version: '3.3.0' }));
    for (const [file, metric] of [['lazy.css', 'totalCssGzip'], ['worker.js', 'totalJsGzip'], ['index.js', 'initialJsGzip']]) {
      const target = path.join(root, 'app', file);
      await writeFile(target, randomBytes(limits33[metric] + 1000).toString('base64'));
      await assert.rejects(check('--dist', 'app'), error => {
        assert.ok(error.stderr.includes('exceeds budget ' + limits33[metric]));
        assert.ok(JSON.parse(error.stdout).measured[metric] > limits33[metric]);
        return true;
      });
      await writeFile(target, '');
    }
  });
});

test('bundle budget hard-rejects dice-3d async chunk leaking into initialFiles or staticRoom2d', async () => {
  await fixture(async root => {
    const directory = path.join(root, 'app');
    await writeFile(path.join(directory, 'dice-3d-engine-abc.js'), 'export const dice = true;');
    await writeFile(path.join(directory, '.vite/manifest.json'), JSON.stringify({
      'index.html': { isEntry: true, file: 'index.js', imports: ['dice-3d-engine'] },
      'dice-3d-engine': { file: 'dice-3d-engine-abc.js' },
    }));
    await assert.rejects(
      execute(process.execPath, [script, root, '--dist', 'app', '--strict-budget']),
      /3D dice async chunk must not appear in initialFiles/,
    );

    await writeFile(path.join(directory, 'room.js'), 'export const room = true;');
    await writeFile(path.join(directory, '.vite/manifest.json'), JSON.stringify({
      'index.html': { isEntry: true, file: 'index.js' },
      'src/runtime/hosted-map-runtime.js': { file: 'room.js', imports: ['dice-3d-engine'] },
      'dice-3d-engine': { file: 'dice-3d-engine-abc.js' },
    }));
    await assert.rejects(
      execute(process.execPath, [script, root, '--dist', 'app', '--strict-budget']),
      /3D dice async chunk must not appear in staticRoom2d/,
    );
  });
});

test('an empty build directory option fails instead of measuring a different directory', async () => {
  await assert.rejects(execute(process.execPath, [script, '.', '--dist', '--strict-budget']), /requires a build directory/);
});

test('room weights count shared imports once while whole-app gates also include lazy tools and workers', async () => {
  await fixture(async root => {
    const directory = path.join(root, 'app');
    const manifest = {
      worker: { file: 'worker.js', isEntry: true },
      'index.html': { file: 'boot.js', isEntry: true, imports: ['shared'] },
      shared: { file: 'shared.js' },
      'src/runtime/hosted-map-runtime.js': { file: 'room.js', imports: ['shared'], css: ['table.css'] },
      'lazy-tools': { file: 'tools.js', imports: ['shared','src/runtime/hosted-map-runtime.js'], css: ['tools.css'] },
    };
    const size = (...names) => names.reduce((sum, name) => sum + gzipSync(name).length, 0);
    for (const { file, css = [] } of Object.values(manifest)) {
      for (const name of [file, ...css]) await writeFile(path.join(directory, name), name);
    }
    await writeFile(path.join(directory,'.vite/manifest.json'), JSON.stringify(manifest));
    const r = JSON.parse((await execute(process.execPath, [script, root, '--dist', 'app'])).stdout);
    assert.equal(r.measured.initialJsGzip, size('boot.js', 'shared.js'));
    assert.deepEqual(r.staticRoom2d, { jsGzip: size('boot.js','shared.js','room.js'), cssGzip: size('table.css') });
    assert.equal(r.measured.totalJsGzip, r.staticRoom2d.jsGzip + size('tools.js','worker.js','export const ready = true;'));
    assert.equal(r.measured.totalCssGzip, size('table.css','tools.css'));
  });
});
