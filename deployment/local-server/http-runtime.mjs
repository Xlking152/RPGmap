import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gzipPublicAsset, maxEncodedSourceBytes, selectStaticEncoding } from './static-encoding.mjs';

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.ico', 'image/x-icon'], ['.woff2', 'font/woff2'],
]);

export function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body, null, 2));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

export function safePublicPath(publicDirectory, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch { return null; }
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(publicDirectory, relative || 'index.html');
  if (candidate !== publicDirectory && !candidate.startsWith(publicDirectory + path.sep)) return null;
  return candidate;
}

export async function servePublicFile(req, res, filePath, { compress = false } = {}) {
  const info = await stat(filePath);
  if (!info.isFile()) throw Object.assign(new Error('not file'), { code: 'ENOENT' });
  const ext = path.extname(filePath).toLowerCase();
  const negotiable = compress && info.size <= maxEncodedSourceBytes && ['.js', '.css'].includes(ext);
  const encoding = negotiable ? selectStaticEncoding(req.headers['accept-encoding']) : 'identity';
  if (!encoding) {
    res.writeHead(406, { Vary: 'Accept-Encoding', 'Cache-Control': 'no-store' });
    return res.end();
  }
  const encoded = encoding === 'gzip' ? await gzipPublicAsset(filePath, info) : null;
  res.writeHead(200, {
    'Content-Type': MIME.get(ext) || 'application/octet-stream',
    'Content-Length': encoded?.length ?? info.size,
    ...(negotiable ? { Vary: 'Accept-Encoding' } : {}),
    ...(encoded ? { 'Content-Encoding': encoding } : {}),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') return res.end();
  if (encoded) return res.end(encoded);
  createReadStream(filePath).pipe(res);
}

export function networkUrls(port) {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}`);
    }
  }
  return [...new Set(urls)];
}
