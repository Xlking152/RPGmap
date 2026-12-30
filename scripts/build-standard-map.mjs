import { readFile, writeFile, mkdir, lstat, open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { constants, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { assembleStandardMap } from '../src/map-package/standard-assembly.js';
import { applySurfaceLayers } from '../src/map-package/surface-layers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EDITOR_PROJECT_FILE='project.rpgmap-project.json';
export const editorProjectReference=bytes=>({file:EDITOR_PROJECT_FILE,sha256:createHash('sha256').update(bytes).digest('hex')});

// The blueprint exporter writes metre geometry plus an exact local project.
// Its image ids refer to embedded, validated bytes, not the public index.
// Never interpret a user-supplied path or resolve any asset beside this pair.
async function fromEditor(dir,source) {
  const {editorProject:ref,...geometry}=source;
  if(ref?.file!==EDITOR_PROJECT_FILE || !/^[a-f0-9]{64}$/.test(ref.sha256))
    throw Error('工程引用必须指向同目录的 '+EDITOR_PROJECT_FILE+' 并带有校验值。');
  const {PROJECT_BYTES}=await import('../src/map-editor/project.js');
  const root=await realpath(dir);
  if((await lstat(dir)).isSymbolicLink() || !(await lstat(path.join(root,'map-source.json'))).isFile())
    throw Error('地图工程目录或装配输入不能使用链接。');
  const file=path.join(root,EDITOR_PROJECT_FILE);
  const before=await lstat(file);
  if(!before.isFile() || before.nlink!==1 || before.size>PROJECT_BYTES || await realpath(file)!==file)
    throw Error('请使用同目录的独立工程文件，不能使用链接或超出 32 MiB。');
  const handle=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  let bytes;
  try {
    const current=await handle.stat();
    if(current.ino!==before.ino || current.dev!==before.dev || current.size!==before.size)
      throw Error('核对期间工程文件发生变化，请重试。');
    bytes=await handle.readFile();
  } finally {await handle.close();}
  if(!isDeepStrictEqual(editorProjectReference(bytes),ref)) throw Error('工程内容已更改，请从当前工程重新生成装配输入。');
  const project=JSON.parse(bytes.toString('utf8'));
  const {projectMapSource,projectArchiveParts}=await import('../src/map-editor/export.js');
  if(!isDeepStrictEqual(JSON.parse(JSON.stringify(projectMapSource(project))),geometry))
    throw Error('装配几何与工程不一致，请在工程中修改并重新生成。');
  const compiled=await projectArchiveParts(project);
  return {...compiled,source,runtimeData:applySurfaceLayers(compiled.data)};
}

// File access is a CLI capability. The desktop editor supplies data only.
function sourceFiles(repoRoot, sourceDir) {
  const indexed = file => [path.resolve(repoRoot, file), path.resolve(sourceDir, file)];
  return {
    exists(file) { return indexed(file).some(candidate => existsSync(candidate)); },
    readBaked(file) { return readFile(path.join(sourceDir, file)); },
    async load(file, assets, kind) {
      if (!file) return null;
      const candidates = kind === 'indexed' ? indexed(file) : [path.resolve(sourceDir, file)];
      if (kind === 'image') candidates.push(path.resolve(sourceDir, 'assets', path.basename(file)));
      const source = candidates.find(candidate => existsSync(candidate));
      if (!source) return null;
      const destination = 'assets/' + path.basename(source);
      if (!assets.has(destination)) {
        const bytes=await readFile(source);
        const digest=/^assets\/img-([a-f0-9]{64})\./.exec(destination);
        if(digest && createHash('sha256').update(bytes).digest('hex')!==digest[1])
          throw Error('贴图文件与登记指纹不符 '+destination);
        assets.set(destination,bytes);
      }
      return destination;
    },
  };
}

export async function buildStandardMapFromSource(sourceDir, options = {}) {
  const absDir = path.resolve(sourceDir);
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : ROOT;
  const source = JSON.parse(await readFile(path.join(absDir, 'map-source.json'), 'utf8'));
  if (Object.hasOwn(source,'editorProject')) return fromEditor(absDir,source);
  const indexPath = path.join(repoRoot, '素材库', '资源索引.json');
  const assetIndex = options.assetIndex !== undefined
    ? options.assetIndex
    : (existsSync(indexPath) ? JSON.parse(await readFile(indexPath, 'utf8')) : null);
  const built=await assembleStandardMap(source, {
    files: sourceFiles(repoRoot, absDir), assetIndex, bakeL1: options.bakeL1,
    bakingTools: () => import('./bake-ruin-surface.mjs'),
  });
  if(source.appearanceSource!==undefined){
    if(typeof source.appearanceSource!=='string'||!/^[a-f0-9]{64}$/.test(source.appearanceSource))
      throw Error('外观来源指纹无效。');
    built.metadata={author:'RPGmap',appearanceSource:source.appearanceSource};
  }
  return built;
}

// Composition is outside the file inventory. Check it explicitly, then
// independently reassemble the public layout from the packaged images.
export async function checkEditorArchive(bytes, expected) {
  const inspected=inspectMapArchive(bytes);
  const record=inspected.manifest.composition;
  if(!expected || !isDeepStrictEqual(record,JSON.parse(JSON.stringify(expected))))
    throw Error('归档缺少工程组合信息或与原工程不符。');
  const {readComposition}=await import('../src/map-editor/composition.js');
  const {project}=readComposition(inspected.manifest,inspected.files);
  const {assembleProject}=await import('../src/map-editor/export.js');
  const rebuilt=inspectMapArchive(buildMapArchive(await assembleProject(project)));
  if(!isDeepStrictEqual(inspected.manifest.files,rebuilt.manifest.files))
    throw Error('归档中的工程组合与地图、图形或素材不符。');
  return inspected;
}

async function runCli() {
  const sourceDir = process.argv[2];
  const outIdx = process.argv.indexOf('--out');
  const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;
  if (!sourceDir || !outPath) {
    console.error('Usage: node scripts/build-standard-map.mjs <sourceDir> --out <output.rpgmap> [--bake-l1]');
    process.exit(2);
  }
  const { validateMapSource } = await import('./validate-map-source.mjs');
  const built = await buildStandardMapFromSource(sourceDir, { bakeL1: process.argv.includes('--bake-l1') });
  const report = validateMapSource({ data: built.data, svg: built.svg, assets: built.assets });
  if (!report.ok) {
    console.error(JSON.stringify(report, null, 2));
    process.exit(1);
  }
  const bytes = buildMapArchive({ data: built.data, svg: built.svg, assets: built.assets, metadata: built.metadata ?? { author: 'RPGmap' } });
  if(built.source.editorProject) await checkEditorArchive(bytes,built.metadata?.composition);
  const target = path.resolve(outPath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  console.log(`Built ${target} (${bytes.length} bytes; ${built.data.features.length} features)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
