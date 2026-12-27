// Authoring tool. No world, actor or gameplay data is read or modified here.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectImage } from '../src/content/image.js';
import { renderCanvas } from './v4-map-canvas.mjs';

const library = fileURLToPath(new URL('../素材库/ui-icons/', import.meta.url));

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const validTag = s => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]*$/i.test(s);
const text = s => typeof s === 'string' && s.length > 0 && s.trim() === s && !/[\x00-\x1f]/.test(s);
const check = (ok, why) => { if (!ok) throw new Error(why); };
const edge = 128;

export function resourceKey({ rulesetId, category, id }) {
  return [rulesetId, category, id].join('/');
}

// Old preset identifiers belong to the same rule and category. Keep them
// out of the list of playable entries and never use translated names as IDs.
export function buildLegacyKeys(icons, resources) {
  const keys = new Map();
  for (const { uses } of icons) for (const use of uses) {
    if (use.legacyIds === undefined) continue;
    const target = resourceKey(use);
    check(Array.isArray(use.legacyIds), `${target} 旧编号须为数组`);
    for (const id of use.legacyIds) {
      check(text(id) && !/[\\/]/.test(id), `${target} 旧编号无效`);
      const old = resourceKey({ ...use, id });
      check(!Object.hasOwn(resources, old) && (!keys.has(old) || keys.get(old) === target),
        `${old} 旧编号冲突`);
      keys.set(old, target);
    }
  }
  return Object.fromEntries(keys);
}

export function findUiIcon(index, resource) {
  const key = resourceKey(resource);
  const entry = index.resources[index.legacyKeys?.[key] ?? key];
  return entry ? index.icons.find(icon => icon.iconId === entry.iconId) ?? null : null;
}

// One physical icon can be the default for many different rule entries.
// A resource can have several alternatives, but at most one default.
export function buildBindings(icons) {
  const resources = new Map(), ids = new Set(), paths = new Set();
  for (const icon of icons) {
    const where = `${icon.batch} ${icon.cell}`;
    check(validTag(icon.iconId) && !ids.has(icon.iconId), `${where} 图标编号无效或重复 ${icon.iconId}`);
    ids.add(icon.iconId);
    check(text(icon.path) && /^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_.-]+\.webp$/u.test(icon.path)
      && !/^source\//i.test(icon.path) && !paths.has(icon.path.toLowerCase()), `${where} 路径无效或重复 ${icon.path}`);
    paths.add(icon.path.toLowerCase());
    const local = new Set();
    for (const use of icon.uses) {
      check(use && validTag(use.rulesetId) && validTag(use.category) && text(use.id)
        && !/[\\/]/.test(use.id) && text(use.name), `${where} 规则、类别、编号或名称无效`);
      const key = resourceKey(use);
      check(!local.has(key), `${where} 重复关联 ${key}`);
      local.add(key);
      const row = resources.get(key) ?? { name: use.name, iconId: null, alternatives: [] };
      check(row.name === use.name, `${where} ${key} 名称不一致`);
      if (use.alternate === true) {
        row.alternatives.push(icon.iconId);
      } else {
        check(use.alternate === undefined || use.alternate === false, `${where} alternate 须为布尔值`);
        check(!row.iconId, `${where} ${key} 有多个默认图标`);
        row.iconId = icon.iconId;
        if (use.family !== undefined) {
          check(typeof use.family === 'boolean', `${where} family 须为布尔值`);
          if (use.family) row.family = true;
        }
      }
      if (use.aliases !== undefined) {
        check(Array.isArray(use.aliases) && use.aliases.every(text), `${where} 别名无效`);
        row.aliases = [...new Set([...(row.aliases ?? []), ...use.aliases])];
      }
      resources.set(key, row);
    }
  }
  for (const [key, row] of resources) check(row.iconId, `${key} 缺少默认图标`);
  return Object.fromEntries(resources);
}

export function parseAtlas(batch, doc, { width, height }) {
  const { grid, cells } = doc;
  check(doc.schemaVersion === 1 && grid?.rows === 4 && grid.columns === 4, `${batch} 只支持第 1 版 4×4 图集`);
  check(cells && Object.keys(cells).length === 16, `${batch} 须列出 16 个坐标，空格用 null`);
  for (const axis of [grid.x, grid.y]) {
    if (axis !== undefined) check(Array.isArray(axis) && axis.length === 4
      && axis.every(Number.isSafeInteger), `${batch} 坐标轴须包含 4 个整数`);
  }
  const icons = [];
  for (let i = 0; i < 16; i++) {
    const col = i % 4, row = Math.floor(i / 4), cell = `${row+1}-${col+1}`;
    const entry = cells[cell], where = `${batch} ${cell}`;
    if (entry === null) continue;
    check(entry && text(entry.label) && Array.isArray(entry.uses) && entry.uses.length, `${where} 缺少名称或关联`);
    const side = grid.side ?? Math.floor(Math.min(width, height) / 4) - 4;
    const x = grid.x ? grid.x[col] : Math.round((col + .5) * width / 4 - side / 2);
    const y = grid.y ? grid.y[row] : Math.round((row + .5) * height / 4 - side / 2);
    const rect = [x, y, side, side];
    check(rect.every(Number.isSafeInteger) && side > 0 && x >= Math.floor(width*col/4)
      && y >= Math.floor(height*row/4) && x+side <= Math.ceil(width*(col+1)/4)
      && y+side <= Math.ceil(height*(row+1)/4), `${where} 裁切区域超出当前格`);
    icons.push({ batch, order:i+1, cell, iconId:entry.iconId, label:entry.label,
      path:entry.path ?? `shared/${entry.iconId}.webp`, sourceRect:rect, uses:entry.uses });
  }
  return icons;
}

async function encodeCells(bytes, cells) {
  const result = await renderCanvas(async ({ image, rects, edge }) => {
    const atlas = new Image();
    atlas.src = image;
    await atlas.decode();
    const buffer = document.createElement('canvas');
    buffer.width = buffer.height = edge;
    const g = buffer.getContext('2d', { willReadFrequently:true });
    g.imageSmoothingQuality = 'high';
    return rects.map(rect => {
      g.clearRect(0, 0, edge, edge);
      g.drawImage(atlas, ...rect, 0, 0, edge, edge);
      const url = buffer.toDataURL('image/webp', .90);
      if (!url.startsWith('data:image/webp;base64,')) throw new Error('WebP 编码失败');
      return url.split(',')[1];
    });
  }, { image:'data:image/png;base64,' + bytes.toString('base64'), rects:cells.map(c=>c.sourceRect), edge });
  return result.map(data => Buffer.from(data, 'base64'));
}

async function optional(file) {
  try { return await readFile(file); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}

async function checkLocation(root, relative) {
  let directory = root;
  for (const part of relative.split('/')) {
    directory = path.join(directory, part);
    try { check(!(await lstat(directory)).isSymbolicLink(), `路径含符号链接 ${relative}`); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
  }
}

export async function indexUiIcons(root = library, { write = false } = {}) {
  const source = path.join(root, 'source');
  await checkLocation(root, 'source');
  const files = (await readdir(source)).sort();
  const jsonFiles = files.filter(f => f.endsWith('.json'));
  check(jsonFiles.length && files.filter(f => f.endsWith('.png')).length === jsonFiles.length,
    '每张原图须配一份同名 JSON');
  const indexFile = path.join(root, 'index.json');
  await checkLocation(root, 'index.json');
  const previous = (await optional(indexFile))?.toString('utf8').replaceAll('\r\n','\n');
  const old = previous ? JSON.parse(previous) : { icons:[], batches:[] };
  const byPath = new Map(old.icons.map(t => [t.path, t]));
  const batches = [], icons = [], rulesetNames = Object.create(null);
  for (const file of jsonFiles) {
    const id = file.slice(0,-5), png = `${id}.png`;
    check(validTag(id) && files.includes(png), `${file} 缺少同名 PNG 或图集编号无效`);
    for (const name of [file, png]) await checkLocation(root, 'source/'+name);
    const doc = JSON.parse((await readFile(path.join(source,file),'utf8')).replace(/^\uFEFF/,''));
    const bytes = await readFile(path.join(source,png));
    const items = parseAtlas(id, doc, inspectImage(bytes, 'image/png'));
    for (const [key,name] of Object.entries(doc.rulesetNames ?? {})) {
      check(validTag(key) && text(name) && (!rulesetNames[key] || rulesetNames[key] === name), `规则名称冲突 ${key}`);
      rulesetNames[key] = name;
    }
    const atlas = { id, status:doc.status ?? 'pending-review', count:items.length, bytes:0,
      width:edge, height:edge, format:'webp', source:`source/${png}`, sourceSha256:hash(bytes),
      mapping:`source/${file}` };
    if (files.includes(`${id}.md`)) atlas.notes = `source/${id}.md`;
    batches.push(atlas);
    icons.push(...items);
  }
  const resources = buildBindings(icons);
  const legacyKeys = buildLegacyKeys(icons, resources);
  const pending = new Map(), output = [];
  for (const batch of batches) {
    const list = icons.filter(o=>o.batch === batch.id);
    const data = new Map(), missing = [];
    const original = old.batches.find(b=>b.id === batch.id);
    for (const item of list) {
      await checkLocation(root,item.path);
      const buf = await optional(path.join(root,item.path));
      const ref = byPath.get(item.path);
      if (!buf || !ref) {
        check(write, `${item.path} 缺图或缺少索引，请检查原图并运行 --write`);
        if (buf) data.set(item.path, buf);
        missing.push(item);
        continue;
      }
      check(ref.batch === item.batch && original?.sourceSha256 === batch.sourceSha256
        && ref.sha256 === hash(buf) && String(ref.sourceRect) === String(item.sourceRect),
        `${item.path} 已有文件与来源不符，请核对或给新图指定独立路径`);
      data.set(item.path, buf);
    }
    if (missing.length) {
      const buffer = await readFile(path.join(root,batch.source));
      check(hash(buffer) === batch.sourceSha256, `${batch.id} 处理时原图发生变化`);
      const results = await encodeCells(buffer,missing);
      // An interrupted first import may have written WebPs but no index.
      // Adopt them only after a byte-for-byte comparison, never overwrite.
      missing.forEach((item,i)=>{
        const existing = data.get(item.path);
        if (existing) check(existing.equals(results[i]), `${item.path} 已存在不同图片，未覆盖`);
        else pending.set(item.path,results[i]);
      });
    }
    for (const item of list) {
      const buf = data.get(item.path) ?? pending.get(item.path);
      const image = inspectImage(buf, 'image/webp');
      check(image.width === edge && image.height === edge, `${item.path} 应为 128 × 128`);
      const { uses, ...art } = item;
      // Retain the original flat inventory fields for existing readers.
      const { rulesetId, category, id, name } = uses.find(use=>!use.alternate) ?? uses[0];
      output.push({ ...art, rulesetId, category, id, name, bytes:buf.length, sha256:hash(buf), keys:uses.map(resourceKey) });
      batch.bytes += buf.length;
    }
  }
  const index = { schemaVersion:1, batches, icons:output, rulesetNames, resources, legacyKeys };
  const next = JSON.stringify(index,null,2)+'\n';
  if (write) {
    for (const [file,bytes] of pending) {
      const target = path.join(root,file);
      await mkdir(path.dirname(target), { recursive:true });
      await writeFile(target,bytes,{flag:'wx'});
    }
    if (next !== previous) {
      const temp = `${indexFile}.${randomUUID()}.tmp`;
      await writeFile(temp,next,{flag:'wx'});
      try { await rename(temp,indexFile); }
      catch (e) { await unlink(temp); throw e; }
    }
  } else check(next === previous, '图标索引和源清单不一致，请运行 --write');
  return index;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  check(args.length <= 1 && (!args.length || ['--check','--write'].includes(args[0])),
    'node scripts/index-ui-icons.mjs [--check|--write]');
  const result = await indexUiIcons(library, {write:args[0] === '--write'});
  const links = result.icons.reduce((n,t)=>n+t.keys.length,0);
  console.log(`${result.batches.length} 张图集，${result.icons.length} 枚图标，${Object.keys(result.resources).length} 项资源，${links} 项关联`);
}
