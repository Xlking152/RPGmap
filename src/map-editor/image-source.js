// Manager-only import. Neither the file name nor a client path is used to
// resolve resources. The same check runs on opened projects and on export.
import { createHash } from 'node:crypto';
import sax from 'sax';
import { inspectImage, MAX_IMAGE_BYTES, MAX_IMAGE_DIMENSION } from '../content/image.js';
import { validateStaticMapSvg } from '../packages/map-archive.js';

const svgType = 'image/svg+xml';
const ext = { [svgType]: 'svg', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };
const invalid = message => { throw new Error(message); };
const allowed = new Set(('svg title desc g rect circle ellipse line polygon polyline path text tspan defs ' +
  'linearGradient radialGradient stop clipPath').split(' '));
const paints = new Set(('fill fill-opacity fill-rule opacity stroke stroke-width stroke-linecap stroke-linejoin ' +
  'stroke-opacity stroke-dasharray stroke-dashoffset stroke-miterlimit color font-family font-size font-weight ' +
  'font-style text-anchor dominant-baseline letter-spacing word-spacing stop-color stop-opacity clip-path clip-rule ' +
  'display visibility paint-order shape-rendering vector-effect').split(' '));
const attrs = new Set(('id class x y width height rx ry cx cy r x1 x2 y1 y2 fx fy fr dx dy d points transform ' +
  'viewBox preserveAspectRatio version gradientUnits gradientTransform spreadMethod offset clipPathUnits ' +
  'role aria-label aria-hidden xml:space').split(' '));
const identity = [1, 0, 0, 1, 0, 0];
function multiply([a,b,c,d,e,f], [g,h,i,j,k,l]) {
  const out = [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f];
  if (out.some(n => !Number.isFinite(n) || Math.abs(n) > 1e9)) invalid('SVG 坐标或变换超出范围。');
  return out;
}
const numberPattern = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/ig;
function numbers(value) {
  if (typeof value !== 'string' || value.replace(numberPattern, '').replace(/[\s,]/g, '')) invalid('SVG 坐标格式无效。');
  const list = (value.match(numberPattern) || []).map(Number);
  if (!list.every(n => Number.isFinite(n) && Math.abs(n) <= 1e8)) invalid('SVG 坐标超出范围。');
  return list;
}
function transform(value) {
  let matrix = identity, end = 0;
  if (!value) return matrix;
  const bad = () => invalid('SVG 变换无效，请将图层变换应用后再导入。');
  for (const match of value.matchAll(/([a-zA-Z]+)\s*\(([^()]*)\)/g)) {
    if (value.slice(end, match.index).replace(/[\s,]/g, '')) bad();
    end = match.index + match[0].length;
    const n = numbers(match[2]), [x,y,z] = n;
    const angle = x * Math.PI / 180;
    let item;
    if (match[1] === 'matrix' && n.length === 6) item = n;
    if (match[1] === 'translate' && [1,2].includes(n.length)) item = [1,0,0,1,x,y ?? 0];
    if (match[1] === 'scale' && [1,2].includes(n.length)) item = [x,0,0,y ?? x,0,0];
    if (match[1] === 'rotate' && [1,3].includes(n.length)) {
      item = [Math.cos(angle),Math.sin(angle),-Math.sin(angle),Math.cos(angle),0,0];
      if (n.length === 3) item = multiply(multiply([1,0,0,1,y,z], item), [1,0,0,1,-y,-z]);
    }
    if (match[1] === 'skewX' && n.length === 1) item = [1,0,Math.tan(angle),1,0,0];
    if (match[1] === 'skewY' && n.length === 1) item = [1,Math.tan(angle),0,1,0,0];
    if (!item) bad();
    matrix = multiply(matrix, item);
  }
  if (!end || value.slice(end).trim()) bad();
  return matrix;
}

function viewport(a) {
  const box = a.viewBox ? numbers(a.viewBox) : null;
  if (box && (box.length !== 4 || box[2] <= 0 || box[3] <= 0)) invalid('SVG 的 viewBox 无效。');
  function dimension(value, dim) {
    if (value == null || value === '100%') return dim;
    if (!/^\d+(?:\.\d+)?(?:px)?$/.test(value)) invalid('SVG 画布请使用像素尺寸或提供 viewBox。');
    return parseFloat(value);
  }
  const width = dimension(a.width, box?.[2]), height = dimension(a.height, box?.[3]);
  if (![width,height].every(n => n > 0 && n <= MAX_IMAGE_DIMENSION)) invalid('SVG 须提供有效宽高或 viewBox，单边最多 8192 像素。');
  if (!box) return { width, height, matrix:identity };
  const [x,y,w,h] = box;
  let sx = width/w, sy = height/h, tx = 0, ty = 0;
  const fit = (a.preserveAspectRatio || 'xMidYMid meet').trim();
  if (fit !== 'none') {
    const align = /^x(Min|Mid|Max)Y(Min|Mid|Max)(?:\s+(meet|slice))?$/.exec(fit);
    if (!align) invalid('SVG 视口对齐方式不受支持。');
    sx = sy = (align[3] === 'slice' ? Math.max : Math.min)(sx,sy);
    const offset = { Min:0, Mid:0.5, Max:1 };
    tx = (width - sx*w)*offset[align[1]]; ty = (height - sy*h)*offset[align[2]];
  }
  return { width, height, matrix:[sx,0,0,sy,tx-sx*x,ty-sy*y] };
}

// Curves, compound paths and clipped art remain visible; tracing them is a
// deliberate author action. Only offer a path that can be reproduced exactly.
function straightPath(d) {
  if (!d || /[^0-9, .\s+\-eEMLHVZmlhvz]/.test(d)) return;
  const parts = d.match(/[mMlLhHvVZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/ig) || [];
  let x = 0, y = 0, command;
  const points = [];
  for (let i=0; i<parts.length;) {
    if (/^[a-z]$/i.test(parts[i])) command = parts[i++];
    if (!command || (points.length && /m/i.test(command)) || (!points.length && !/m/i.test(command))) return;
    if (/z/i.test(command)) return i === parts.length ? { points, closed:true } : undefined;
    const relative = command === command.toLowerCase();
    if (!/v/i.test(command)) x = (relative ? x : 0) + Number(parts[i++]);
    if (!/h/i.test(command)) y = (relative ? y : 0) + Number(parts[i++]);
    if (!Number.isFinite(x + y) || points.length >= 512) return;
    points.push([x,y]);
    if (/m/i.test(command)) command = relative ? 'l' : 'L';
  }
  return { points, closed:false };
}
function contour(tag, attrs) {
  const read = key => Number((attrs[key] || '0').replace(/px$/,''));
  if (tag === 'rect' && !attrs.rx && !attrs.ry) {
    const x=read('x'), y=read('y'), w=read('width'), h=read('height');
    if (w>0 && h>0) return { points:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]], closed:true };
  }
  if (tag === 'line') return { points:[[read('x1'),read('y1')],[read('x2'),read('y2')]], closed:false };
  if (tag === 'polygon' || tag === 'polyline') {
    const list = numbers(attrs.points);
    if (list.length % 2) invalid('SVG 多边形坐标不完整。');
    if (list.length <= 1024) return { points:Array.from({length:list.length/2}, (_,i) => list.slice(2*i,2*i+2)), closed:tag === 'polygon' };
  }
  if (tag === 'path') return straightPath(attrs.d);
}

function parseVector(bytes) {
  if (bytes.length > 2 * 1024 * 1024) invalid('静态 SVG 不能超过 2 MiB。');
  let text;
  try { text = new TextDecoder('utf-8', { fatal:true }).decode(bytes).trim(); }
  catch { invalid('请将 SVG 另存为 UTF-8。'); }
  text = text.replace(/^<\?xml\s+[^?]*\?>\s*/i,'').replace(/<!--[\s\S]*?-->/g,'').trim();
  if (!/^<svg(?:\s|>)/.test(text) || /<!|<\?/.test(text)) invalid('请导入静态 SVG，不允许文档类型、实体或处理指令。');
  const ids = new Map(), refs = [], candidates = [], stack = [];
  let size, nodes = 0, count = 0;
  const parser = sax.parser(true, { strictEntities:true, lowercase:false });
  const unsafe = () => invalid('SVG 含脚本、动画、外链、嵌入内容或不支持的样式，请导出为独立静态图。');
  const presentation = (key, value) => {
    if (!paints.has(key) || /[\\@{};]|\/\*|(?:https?|data|javascript|file):|expression\s*\(/i.test(value)) unsafe();
    if (/url\s*\(/i.test(value)) {
      const match = /^url\(\s*#([\w.-]+)\s*\)$/.exec(value);
      if (!match || !['clip-path','fill','stroke'].includes(key)) unsafe();
      refs.push([match[1], key]);
    }
  };
  parser.onerror = () => invalid('SVG 文档结构有误，请检查成对的标签和属性。');
  parser.onopentag = ({name, attributes:a}) => {
    if (++nodes > 15000 || stack.length > 48) invalid('SVG 图层过多，请先简化或导出为位图。');
    if (!allowed.has(name) || (name === 'svg') !== !stack.length) unsafe();
    if (!stack.length) {
      if (size || a.xmlns !== 'http://www.w3.org/2000/svg' || a.transform) invalid('需要单个带标准命名空间的 SVG 画布，变换请放在分组上。');
      size = viewport(a);
    }
    for (const [key, value] of Object.entries(a)) {
      if (!stack.length && (key === 'xmlns' || (key === 'xmlns:xlink' && value === 'http://www.w3.org/1999/xlink'))) continue;
      if (key === 'style') {
        for (const part of value.split(';').filter(s => s.trim())) {
          const colon = part.indexOf(':');
          if (colon < 1) unsafe();
          presentation(part.slice(0,colon).trim(), part.slice(colon+1).trim());
        }
      } else if (paints.has(key)) presentation(key,value);
      else if (!attrs.has(key) || /url\s*\(|[\\@;{}]|(?:https?|data|javascript|file):/i.test(value)) unsafe();
    }
    if (a.id) {
      if (ids.has(a.id)) invalid('SVG 图元编号重复，请保持每个 ID 唯一。');
      ids.set(a.id,name);
    }
    const parent = stack.at(-1);
    const matrix = multiply(parent?.matrix || size.matrix, transform(a.transform));
    const hidden = parent?.hidden || ['defs','clipPath','linearGradient','radialGradient'].includes(name)
      || a.visibility === 'hidden' || a.display === 'none' || a['clip-path'] || /display\s*:\s*none|clip-path|visibility\s*:\s*hidden/.test(a.style || '');
    const group = name === 'g' && a.id ? a.id : parent?.group;
    stack.push({matrix,hidden,group});
    if (hidden || candidates.length >= 256 || count >= 8192) return;
    const c = contour(name,a);
    if (!c || c.points.length < (c.closed ? 3 : 2)) return;
    const [m,n,p,q,u,v] = matrix;
    const points = c.points.map(([x,y]) => [m*x+p*y+u,n*x+q*y+v]);
    if (!points.every(([x,y]) => x>=-1e-6 && y>=-1e-6 && x<=size.width+1e-6 && y<=size.height+1e-6)) return;
    const label = [group,a.id || name+' '+nodes].filter(Boolean).join(' / ').slice(0,95);
    candidates.push({ label, points, closed:c.closed }); count+=points.length;
  };
  parser.onclosetag = () => stack.pop();
  parser.write(text).close();
  for (const [id,key] of refs) {
    if (!(key === 'clip-path' ? ids.get(id) === 'clipPath' : ['linearGradient','radialGradient'].includes(ids.get(id)))) {
      invalid('SVG 缺少可用的本地资源 #' + id + '。');
    }
  }
  try { validateStaticMapSvg(text); } catch { unsafe(); }
  return { bytes:Buffer.from(text), type:svgType, width:size.width, height:size.height, candidates };
}

export function inspectEditorImage(input, declaredType = '') {
  const raw = Buffer.from(input);
  if (!raw.length || raw.length > MAX_IMAGE_BYTES) invalid('单张图片大小须在 1 字节至 10 MiB 之间。');
  let image;
  if (raw[0] === 137 || raw[0] === 255 || raw.subarray(0,4).toString('ascii') === 'RIFF') {
    try { image = { ...inspectImage(raw), bytes:raw, candidates:[] }; }
    catch { invalid('图片内容损坏或尺寸超限，请使用 PNG、JPEG 或 WebP，单边最多 8192 像素。'); }
    if (image.type === 'image/webp' && raw.toString('ascii',12,16) === 'VP8X' && (raw[20] & 2)) invalid('请将动画导出为静态图片。');
    if (image.type === 'image/png') {
      for (let pos=8; pos+12<=raw.length; pos+=12+raw.readUInt32BE(pos)) {
        if (raw.toString('ascii',pos+4,pos+8) === 'acTL') invalid('请将动画导出为静态图片。');
      }
    }
  } else image = parseVector(raw);
  const { bytes, width, height, type, candidates } = image;
  if (declaredType && declaredType !== type) invalid('文件类型与图片内容不一致，请检查扩展名。');
  if (width * height > 24 * 1024 * 1024) invalid('单图解码后最多 24 兆像素，请降低分辨率。');
  const id = 'img-' + createHash('sha256').update(bytes).digest('hex');
  return { asset:{id, width, height, type, data:bytes.toString('base64')}, candidates };
}

export function projectResources(project) {
  const resources = new Map();
  for (const record of project.images || []) {
    const bytes = Buffer.from(record.data,'base64');
    const { asset } = inspectEditorImage(bytes,record.type);
    if (asset.id !== record.id || asset.data !== record.data || asset.width !== record.width || asset.height !== record.height) {
      invalid('图片内容或尺寸和工程记录不一致，请重新导入 ' + record.label);
    }
    resources.set(record.id, { bytes, path:'assets/' + record.id + '.' + ext[record.type] });
  }
  return resources;
}
