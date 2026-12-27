import { createReadStream } from 'node:fs';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { gzipPublicAsset, maxEncodedSourceBytes, selectStaticEncoding } from './static-encoding.mjs';

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.ico', 'image/x-icon'], ['.woff2', 'font/woff2'],
]);

const zip = promisify(gzip);

// Negotiate the representation only after verifying the original bytes.
// No shared HTTP cache for user collections, search results or permissions.
async function sendEncoded(req,res,bytes,headers,guard) {
  const encoding = selectStaticEncoding(req.headers['accept-encoding']);
  if (!encoding) {
    res.writeHead(406, { Vary:'Accept-Encoding', 'Cache-Control':'no-store' });
    return res.end();
  }
  const compressed = encoding === 'gzip';
  const payload = compressed ? await zip(bytes,{level:3}) : bytes;
  if (res.destroyed) return;
  guard?.();
  res.writeHead(200, { ...headers, Vary:'Accept-Encoding', 'Content-Length':payload.length,
    'X-Content-Type-Options':'nosniff', ...(compressed && {'Content-Encoding':'gzip'}) });
  res.end(req.method === 'HEAD' ? undefined : payload);
}

export function serveRulesetAsset(req, res, name, bytes, pinned) {
  const ext = path.extname(name).toLowerCase();
  const headers = {
    'Content-Type': MIME.get(ext) || 'application/octet-stream',
    'Cache-Control': pinned ? 'public, max-age=31536000, immutable' : 'no-store',
    'Referrer-Policy': 'same-origin',
  };
  if (pinned && ['.mjs','.js','.css','.json','.svg'].includes(ext) && bytes.length <= maxEncodedSourceBytes) {
    return sendEncoded(req,res,bytes,headers);
  }
  res.writeHead(200, {...headers,'X-Content-Type-Options':'nosniff','Content-Length':bytes.length});
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

export function sendCatalogue(req,res,status,body,guard) {
  if (status !== 200 || !['GET','HEAD'].includes(req.method)) return sendJson(res,status,body);
  return sendEncoded(req,res,Buffer.from(JSON.stringify(body)),{
    'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',
  },guard);
}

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
  // Only public client build outputs. Never negotiate arbitrary JSON or package files.
  const name = path.basename(filePath);
  const negotiable = compress && info.size <= maxEncodedSourceBytes && (
    /^[\w.-]+-[\w-]{8}\.(?:js|css)$/.test(name) ||
    /^(?:zh-CN-[a-f0-9]{12}|(?:dice-shaders|rules-catalogues)-[\w-]{8})\.json$/.test(name)
  );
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
    // A live room owns a WebSocket and a renderer. Keep assets cacheable across room switches.
    'Cache-Control': name === 'index.html' ? 'no-store' : ext === '.html' ? 'no-cache' : 'public, max-age=3600',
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
