import { readFile, readdir, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const root = path.resolve(process.argv[2] || '.');
const distOption = process.argv.indexOf('--dist');
if (distOption >= 0 && (!process.argv[distOption + 1] || process.argv[distOption + 1].startsWith('--'))) {
  throw new Error('--dist requires a build directory');
}
const dist = path.resolve(root, distOption >= 0 ? process.argv[distOption + 1] : 'dist');
const manifestPath = path.join(dist, '.vite', 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const entry = manifest['index.html'];
if (!entry?.isEntry) throw new Error('Vite manifest does not contain an application entry');

const recordsByFile = new Map(Object.values(manifest).map(item => [item.file, item]));
function collectStatic(record, files = new Set()) {
  if (!record) throw new Error('Static import missing from manifest');
  if (!files.has(record.file)) {
    files.add(record.file);
    for (const css of record.css || []) files.add(css);
    for (const key of record.imports || []) collectStatic(manifest[key] || recordsByFile.get(key), files);
  }
  return files;
}
const staticFiles = collectStatic(entry);

async function gzipSize(relative) {
  return gzipSync(await readFile(path.join(dist, relative))).length;
}

async function walk(directory, prefix = '') {
  const files = [];
  for (const entryValue of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entryValue.name);
    if (entryValue.isDirectory()) files.push(...await walk(path.join(directory, entryValue.name), relative));
    else files.push(relative);
  }
  return files;
}

const allFiles = await walk(dist);
for (const file of allFiles) {
  if (/(?:^|[\/._-])(?:tests?|fixtures?|temp|output|screenshots?|capture-phase\d*|capture-release|benchmark|performance-log|test-room)(?:[-._/]|$)|\.(?:log|rpgmap|ps1|test\.js)$/i.test(file)) {
    throw new Error(`Development artifact in client build: ${file}`);
  }
}
const initialJs = [...staticFiles].filter(file => file.endsWith('.js'));
const initialCss = [...staticFiles].filter(file => file.endsWith('.css'));
const allJs = allFiles.filter(file => file.endsWith('.js'));
const allCss = allFiles.filter(file => file.endsWith('.css'));
const sum = async files => (await Promise.all(files.map(gzipSize))).reduce((total, value) => total + value, 0);
const room = manifest['src/runtime/hosted-map-runtime.js'];
const rooms = room ? collectStatic(room, new Set(staticFiles)) : null;
const byType = async files => ({
  jsGzip: await sum([...files].filter(file => file.endsWith('.js'))),
  cssGzip: await sum([...files].filter(file => file.endsWith('.css'))),
});

// Historical comparison data is independent of the approved release budgets.
const baseline = Object.freeze({
  commit: 'dae58632844953c6f8edf061778e0d7f3d93d181',
  version: '2.3.4',
  initialJsGzip: 11713,
  totalJsGzip: 269252,
  totalCssGzip: 7076,
});
// Select by project version, never by output directory, chunk names or measured size.
const packageText = await readFile(path.join(root, 'package.json'), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '{}';
  throw error;
});
const project = JSON.parse(packageText);
const versionMatch = /^(\d+)\.(\d+)\.(\d+)/.exec(String(project.version || ''));
const isDesktop31OrLater = project.name === 'rpgmap' && Boolean(versionMatch)
  && (Number(versionMatch[1]) > 3 || (Number(versionMatch[1]) === 3 && Number(versionMatch[2]) >= 1));
const isDesktop33OrLater = project.name === 'rpgmap' && Boolean(versionMatch)
  && (Number(versionMatch[1]) > 3 || (Number(versionMatch[1]) === 3 && Number(versionMatch[2]) >= 3));
const isDesktop34OrLater = project.name === 'rpgmap' && Boolean(versionMatch)
  && (Number(versionMatch[1]) > 3 || (Number(versionMatch[1]) === 3 && Number(versionMatch[2]) >= 4));
const hasRuleCards = project.name === 'rpgmap' && Boolean(versionMatch)
  && (Number(versionMatch[1]) > 4 || (Number(versionMatch[1]) === 4 && Number(versionMatch[2]) >= 1));
// Keep historical release budgets. The 4.5 development tree still uses
// the 4.4.1 installer manifest until release packaging is authorized.
// 945 kB includes the editor, grid rendering and validated passage actions.
const stageOne = project.name==='rpgmap' && (project.version==='4.5.0' ||
  (project.version==='4.4.1' && project.developmentVersion==='4.5.0'));
const limits = Object.freeze({
  initialJsGzip: isDesktop33OrLater ? 15000 : 11726,
  totalJsGzip: stageOne ? 945000 : hasRuleCards ? 930000 : isDesktop34OrLater ? 830000 : isDesktop33OrLater ? 600000 : isDesktop31OrLater ? 355000 : 312048 + 16 * 1024,
  totalCssGzip: isDesktop33OrLater ? 40000 : isDesktop31OrLater ? 18500 : Math.floor(baseline.totalCssGzip * 1.05),
});
const measured = {
  initialJsGzip: await sum(initialJs),
  initialCssGzip: await sum(initialCss),
  totalJsGzip: await sum(allJs),
  totalCssGzip: await sum(allCss),
};
// Compare like-for-like payloads when data moves out of JS. The standalone
// estimate for inline CSS overlaps the UI files and is not added a second time.
const uiFiles = allFiles.filter(file => /^assets\/zh-CN-[a-f0-9]{12}\.json$/.test(file));
const uiGzip = await sum(uiFiles);
const rulesGzip = await sum(allFiles.filter(file => /^assets\/rules-catalogues-[\w-]{8}\.json$/.test(file)));
let inlineStyleCount = 0, inlineStylesGzip = 0;
for (const file of uiFiles) {
  const { styles = [] } = JSON.parse(await readFile(path.join(dist, file), 'utf8'));
  inlineStyleCount += styles.length;
  if (styles.length) inlineStylesGzip += gzipSync(styles.join('\n')).length;
}
const report = {
  baseline,
  limits,
  measured,
  catalogues: {
    uiGzip, rulesGzip, inlineStyleCount, inlineStylesGzip,
    jsCssAndCataloguesGzip: measured.totalJsGzip + measured.totalCssGzip + uiGzip + rulesGzip,
  },
  initialChange: measured.initialJsGzip / baseline.initialJsGzip - 1,
  totalJsChange: measured.totalJsGzip / baseline.totalJsGzip - 1,
  initialFiles: [...staticFiles].sort(),
  // Static dependencies only; actual cold browser requests are sampled in the room review.
  staticRoom2d: rooms && await byType(rooms),
};
console.log(JSON.stringify(report, null, 2));

for (const file of rooms || staticFiles) {
  if (/(?:^|\/)rule-card-editor[-.]/.test(file)) throw new Error('Rule card editor must be loaded on demand');
}
const isDice3dChunk = file => /(?:^|\/)dice-3d[^/]*\.js$/i.test(file);
for (const file of staticFiles) {
  if (isDice3dChunk(file)) {
    throw new Error(`3D dice async chunk must not appear in initialFiles: ${file}`);
  }
}
if (rooms) {
  for (const file of rooms) {
    if (isDice3dChunk(file)) {
      throw new Error(`3D dice async chunk must not appear in staticRoom2d dependencies: ${file}`);
    }
  }
}

for (const key of ['initialJsGzip', 'totalJsGzip', 'totalCssGzip']) {
  if (process.argv.includes('--strict-budget') && measured[key] > limits[key]) {
    throw new Error(`${key} ${measured[key]} exceeds budget ${limits[key]}`);
  }
}

for (const file of allFiles) await stat(path.join(dist, file));
