import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const BROWSER_EXE = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER_EXE) throw new Error('No Edge/Chrome executable found for WebP cutout conversion');

// Usage: node scripts/cutout-to-webp.mjs <jobs.json>
// Job fields: { src, dest, width, height, quality=0.88, bgMode='auto'|'white'|'green'|'magenta'|'none',
//               tolerance=38, softEdge=22, featherPx=1.5, trim=true, trimPad=6, radialFade=false, fit='contain'|'cover'|'stretch' }
const jobsPath = process.argv[2];
if (!jobsPath) {
  console.error('Usage: node scripts/cutout-to-webp.mjs <jobs.json>');
  process.exit(2);
}
const jobs = JSON.parse(await readFile(jobsPath, 'utf8'));
const prepared = [];
for (const job of jobs) {
  const bytes = await readFile(job.src);
  const ext = path.extname(job.src).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  prepared.push({ ...job, dataUrl: `data:${mime};base64,${bytes.toString('base64')}` });
}

const results = [];
let resolveAll;
const done = new Promise(r => { resolveAll = r; });

const html = `<!DOCTYPE html><html><body><script>
const jobs = ${JSON.stringify(prepared)};

function sampleCornerColor(d, w, h) {
  const pts = [
    [2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3],
    [Math.floor(w * 0.5), 2], [2, Math.floor(h * 0.5)],
    [w - 3, Math.floor(h * 0.5)], [Math.floor(w * 0.5), h - 3],
  ];
  let rs = 0, gs = 0, bs = 0;
  for (const [x, y] of pts) {
    const idx = (y * w + x) * 4;
    rs += d[idx]; gs += d[idx + 1]; bs += d[idx + 2];
  }
  return [rs / pts.length, gs / pts.length, bs / pts.length];
}

function colorDist(r, g, b, tr, tg, tb) {
  const dr = r - tr, dg = g - tg, db = b - tb;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function floodCutout(ctx, w, h, job) {
  const mode = job.bgMode || 'auto';
  if (mode === 'none') return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const target = mode === 'white'
    ? [255, 255, 255]
    : mode === 'green'
      ? [0, 255, 0]
      : mode === 'magenta'
        ? [255, 0, 255]
        : sampleCornerColor(d, w, h);
  const [tr, tg, tb] = target;
  const tol = Number(job.tolerance ?? (mode === 'white' ? 32 : 70));
  const soft = Number(job.softEdge ?? 26);

  const visited = new Uint8Array(w * h);
  const queue = [];
  const isBg = (p) => {
    const i = p * 4;
    const dist = colorDist(d[i], d[i+1], d[i+2], tr, tg, tb);
    if (mode === 'green') return d[i+1] > d[i] + 35 && d[i+1] > d[i+2] + 35;
    if (mode === 'magenta') return d[i] > d[i+1] + 40 && d[i+2] > d[i+1] + 40;
    return dist <= tol + soft;
  };
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = y * w + x;
    if (visited[p]) return;
    if (isBg(p)) { visited[p] = 1; queue.push(p); }
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }

  let qi = 0;
  while (qi < queue.length) {
    const p = queue[qi++];
    const x = p % w, y = (p / w) | 0;
    const i = p * 4;
    const dist = colorDist(d[i], d[i+1], d[i+2], tr, tg, tb);
    if (mode === 'green' || mode === 'magenta') {
      const spill = mode === 'green' ? (d[i+1] - Math.max(d[i], d[i+2])) : (Math.min(d[i], d[i+2]) - d[i+1]);
      if (spill > 55) {
        d[i+3] = 0;
      } else {
        const a = Math.max(0, Math.min(1, 1 - spill / 55));
        d[i+3] = Math.round(d[i+3] * a);
        // Defringe green/magenta color spill
        if (mode === 'green') d[i+1] = Math.min(d[i+1], Math.max(d[i], d[i+2]));
        else { d[i] = Math.min(d[i], d[i+1] + 20); d[i+2] = Math.min(d[i+2], d[i+1] + 20); }
      }
    } else if (dist <= tol) {
      d[i+3] = 0;
    } else {
      const a = Math.max(0, Math.min(1, (dist - tol) / Math.max(1, soft)));
      d[i+3] = Math.round(d[i+3] * a);
      // Defringe toward interior tint (remove white halo)
      const inv = 1 - a;
      d[i] = Math.max(0, Math.min(255, Math.round((d[i] - tr * inv) / Math.max(0.25, a))));
      d[i+1] = Math.max(0, Math.min(255, Math.round((d[i+1] - tg * inv) / Math.max(0.25, a))));
      d[i+2] = Math.max(0, Math.min(255, Math.round((d[i+2] - tb * inv) / Math.max(0.25, a))));
    }
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }

  // Optional 1-2px interior edge feathering pass for clean anti-aliased alpha
  const fpx = Number(job.featherPx ?? 1);
  if (fpx > 0) {
    const alphaCopy = new Uint8ClampedArray(w * h);
    for (let p = 0; p < w * h; p++) alphaCopy[p] = d[p * 4 + 3];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const a = alphaCopy[p];
        if (a === 0) continue;
        const minN = Math.min(alphaCopy[p - 1], alphaCopy[p + 1], alphaCopy[p - w], alphaCopy[p + w]);
        if (minN < 180) {
          const avg = (a * 2 + alphaCopy[p - 1] + alphaCopy[p + 1] + alphaCopy[p - w] + alphaCopy[p + w]) / 6;
          d[p * 4 + 3] = Math.round(Math.min(a, avg));
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

function applyRadialFade(ctx, w, h, innerRatio = 0.62, outerRatio = 0.96) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dist = Math.hypot(x - cx, y - cy) / maxR;
      if (dist <= innerRatio) continue;
      const t = Math.max(0, Math.min(1, 1 - (dist - innerRatio) / Math.max(0.01, outerRatio - innerRatio)));
      const smooth = t * t * (3 - 2 * t);
      const i = (y * w + x) * 4 + 3;
      d[i] = Math.round(d[i] * smooth);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function trimOpaque(srcCanvas, pad = 6) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const d = srcCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return srcCanvas;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1; out.height = maxY - minY + 1;
  out.getContext('2d').drawImage(srcCanvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

(async () => {
  for (const job of jobs) {
    const img = new Image();
    img.src = job.dataUrl;
    await img.decode();
    let work = document.createElement('canvas');
    work.width = img.naturalWidth; work.height = img.naturalHeight;
    const wctx = work.getContext('2d');
    wctx.drawImage(img, 0, 0);
    floodCutout(wctx, work.width, work.height, job);
    if (job.radialFade) applyRadialFade(wctx, work.width, work.height, job.innerRatio ?? 0.60, job.outerRatio ?? 0.96);
    if (job.trim !== false && job.bgMode !== 'none') work = trimOpaque(work, job.trimPad ?? 6);
    const out = document.createElement('canvas');
    out.width = job.width; out.height = job.height;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true; octx.imageSmoothingQuality = 'high';
    const sw = work.width, sh = work.height, dw = out.width, dh = out.height;
    if ((job.fit || 'contain') === 'cover') {
      const s = Math.max(dw / sw, dh / sh);
      octx.drawImage(work, (dw - sw * s) / 2, (dh - sh * s) / 2, sw * s, sh * s);
    } else if (job.fit === 'stretch') {
      octx.drawImage(work, 0, 0, dw, dh);
    } else {
      const s = Math.min(dw / sw, dh / sh);
      octx.drawImage(work, (dw - sw * s) / 2, (dh - sh * s) / 2, sw * s, sh * s);
    }
    const finalData = octx.getImageData(0, 0, dw, dh).data;
    let transparentPixels = 0;
    for (let i = 3; i < finalData.length; i += 4) if (finalData[i] < 20) transparentPixels++;
    const transparentRatio = Number((transparentPixels / (dw * dh)).toFixed(3));
    const webpUrl = out.toDataURL('image/webp', job.quality ?? 0.88);
    await fetch('/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dest: job.dest, width: dw, height: dh, transparentRatio, webpUrl }),
    });
  }
  await fetch('/done', { method: 'POST' });
})();
</script></body></html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
  if (req.url === '/save' && req.method === 'POST') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const abs = path.resolve(body.dest);
      await mkdir(path.dirname(abs), { recursive: true });
      const buf = Buffer.from(body.webpUrl.replace(/^data:image\/webp;base64,/, ''), 'base64');
      await writeFile(abs, buf);
      results.push({ dest: body.dest, width: body.width, height: body.height, bytes: buf.length, transparentRatio: body.transparentRatio });
      res.writeHead(200); res.end('ok');
    });
    return;
  }
  if (req.url === '/done' && req.method === 'POST') { res.writeHead(200); res.end('done'); resolveAll(); return; }
  res.writeHead(404); res.end();
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const tmpProfile = await mkdtemp(path.join(os.tmpdir(), 'nb-cutout-'));
const proc = spawn(BROWSER_EXE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--user-data-dir=${tmpProfile}`,
  `http://127.0.0.1:${server.address().port}/`,
], { stdio: 'ignore' });

try {
  await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('cutout-to-webp timeout')), 60000))]);
  console.log(JSON.stringify(results, null, 2));
} finally {
  try { proc.kill(); } catch {}
  server.close();
  await rm(tmpProfile, { recursive: true, force: true }).catch(() => {});
}
