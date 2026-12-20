import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export const VALID_PACK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
export const DEFAULT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export function isValidPackId(packId) {
  return typeof packId === 'string' && VALID_PACK_ID_RE.test(packId);
}

/**
 * 规范化允许的扩展名映射（支持 Map<ext, contentType> 或 Array/Set）。
 */
function normalizeExtensionMap(allowedExtensions) {
  if (allowedExtensions instanceof Map) return allowedExtensions;
  const map = new Map();
  if (Array.isArray(allowedExtensions) || allowedExtensions instanceof Set) {
    for (const item of allowedExtensions) {
      const ext = String(item || '').toLowerCase();
      if (ext) map.set(ext.startsWith('.') ? ext : `.${ext}`, 'application/octet-stream');
    }
  }
  return map;
}

/**
 * 严格校验相对资源路径：禁止绝对路径、盘符、空字节、反斜杠、编码穿越（%2e%2e / %2f / %5c）与 . / .. 段。
 */
export function sanitizeRelativeAssetPath(rawPath, allowedExtensions = null) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, code: 'invalid_asset_path', error: '资源路径不能为空' };
  }
  if (rawPath.includes('\0') || /%00/i.test(rawPath)) {
    return { ok: false, code: 'invalid_asset_path', error: '资源路径包含非法空字节' };
  }
  if (/(?:^|[\\/])\.\.(?:$|[\\/])|%2e%2e|%2f|%5c|\\/i.test(rawPath)) {
    return { ok: false, code: 'path_traversal_blocked', error: '检测到非法路径穿越字符' };
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { ok: false, code: 'invalid_asset_path', error: '资源路径 URI 编码无效' };
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\') || decoded.startsWith('/') || /^[a-zA-Z]:/.test(decoded)) {
    return { ok: false, code: 'path_traversal_blocked', error: '禁止绝对路径或盘符路径' };
  }
  const segments = decoded.split('/').filter(Boolean);
  if (!segments.length || segments.some(seg => seg === '.' || seg === '..')) {
    return { ok: false, code: 'path_traversal_blocked', error: '禁止包含 . 或 .. 路径段' };
  }
  const normalized = segments.join('/');
  const ext = path.extname(normalized).toLowerCase();
  if (allowedExtensions) {
    const extMap = normalizeExtensionMap(allowedExtensions);
    if (!extMap.has(ext)) {
      return { ok: false, code: 'unsupported_asset_type', error: `不支持的资源类型：${ext || '(无扩展名)'}` };
    }
    return { ok: true, normalized, ext, contentType: extMap.get(ext) };
  }
  return { ok: true, normalized, ext, contentType: 'application/octet-stream' };
}

/**
 * 计算 SHA-256 截断 ETag。
 */
export function computeAssetEtag(buffer) {
  return `"${createHash('sha256').update(buffer).digest('hex').slice(0, 24)}"`;
}

/**
 * 校验 SVG 内容安全性：拦截脚本、嵌入文档、foreignObject、事件属性、javascript: 与外部 http(s) 链接。
 */
export function validateSvgSafety(input) {
  const text = Buffer.isBuffer(input) || input instanceof Uint8Array
    ? Buffer.from(input).toString('utf8')
    : String(input || '');
  if (!text.trim()) {
    return { ok: false, code: 'invalid_svg', error: 'SVG 内容不能为空' };
  }
  const rules = [
    { re: /<\s*script\b/i, reason: '禁止包含 <script> 标签' },
    { re: /<\s*iframe\b/i, reason: '禁止包含 <iframe> 标签' },
    { re: /<\s*foreignObject\b/i, reason: '禁止包含 <foreignObject> 标签' },
    { re: /\bon[a-z]+\s*=/i, reason: '禁止包含内联事件处理器 (on*=)' },
    { re: /javascript\s*:/i, reason: '禁止包含 javascript: 协议' },
    { re: /\b(?:https?:)?\/\//i, reason: '禁止包含外部链接 (http/https)' },
  ];
  for (const { re, reason } of rules) {
    if (re.test(text)) {
      return { ok: false, code: 'unsafe_svg_blocked', error: `SVG 安全校验未通过：${reason}` };
    }
  }
  return { ok: true };
}

/**
 * 解析 HTTP Range 单区间请求头（预留供音频包等大文件分片读取复用）。
 */
export function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return { invalid: true };
  if (!Number.isFinite(totalSize) || totalSize <= 0) return { invalid: true };

  let start;
  let end;
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Number(endStr) : totalSize - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= totalSize || end < start) {
      return { invalid: true };
    }
    end = Math.min(end, totalSize - 1);
  }
  return { invalid: false, start, end, length: end - start + 1 };
}

/**
 * 安全解析资源绝对路径并执行 realpath 双重校验以阻止符号链接越界。
 */
export async function resolveSafeAssetPath({
  root,
  packId,
  rawAssetPath,
  allowedExtensions = null,
  label = '资源包',
}) {
  if (!isValidPackId(packId)) {
    return { ok: false, status: 400, code: 'invalid_pack_id', error: `无效的${label} ID` };
  }
  const sanitized = sanitizeRelativeAssetPath(rawAssetPath, allowedExtensions);
  if (!sanitized.ok) {
    return { ok: false, status: 400, code: sanitized.code, error: sanitized.error };
  }

  const packDir = path.join(path.resolve(root), packId);
  let realPackDir;
  try {
    realPackDir = await realpath(packDir);
  } catch {
    return { ok: false, status: 404, code: 'pack_not_found', error: `未找到指定${label}` };
  }

  const candidate = path.resolve(realPackDir, sanitized.normalized);
  if (candidate !== realPackDir && !candidate.startsWith(`${realPackDir}${path.sep}`)) {
    return { ok: false, status: 403, code: 'path_traversal_blocked', error: `禁止越界访问${label}外文件` };
  }

  let realAsset;
  try {
    realAsset = await realpath(candidate);
  } catch {
    return { ok: false, status: 404, code: 'asset_not_found', error: `未找到指定${label}资源` };
  }
  if (!realAsset.startsWith(`${realPackDir}${path.sep}`)) {
    return { ok: false, status: 403, code: 'symlink_escape_blocked', error: '禁止通过符号链接越界读取文件' };
  }

  return {
    ok: true,
    realPackDir,
    realAsset,
    sanitized,
  };
}

/**
 * 通用安全读取外置资产包单文件（含扩展名、realpath 越界、体积上限、可选内容校验、ETag 与可选 Range 切片）。
 */
export async function readPackAsset({
  root,
  packId,
  rawAssetPath,
  allowedExtensions,
  maxBytesForExt,
  validateContent = null,
  rangeHeader = null,
  cacheControl = DEFAULT_CACHE_CONTROL,
  label = '资源包',
}) {
  const resolved = await resolveSafeAssetPath({
    root,
    packId,
    rawAssetPath,
    allowedExtensions,
    label,
  });
  if (!resolved.ok) return resolved;

  const { realAsset, sanitized } = resolved;
  const fileStat = await stat(realAsset);
  if (!fileStat.isFile()) {
    return { ok: false, status: 404, code: 'asset_not_found', error: '目标不是有效文件' };
  }

  const limit = typeof maxBytesForExt === 'function'
    ? maxBytesForExt(sanitized.ext)
    : Number(maxBytesForExt || 0);
  if (limit > 0 && fileStat.size > limit) {
    return {
      ok: false,
      status: 413,
      code: 'asset_too_large',
      error: `资源体积超过上限（${fileStat.size} B > ${limit} B）`,
    };
  }

  const fullBody = await readFile(realAsset);
  if (typeof validateContent === 'function') {
    const check = validateContent(fullBody, sanitized);
    if (check && check.ok === false) {
      return {
        ok: false,
        status: check.status || 400,
        code: check.code || 'invalid_asset_content',
        error: check.error || '资源内容校验失败',
      };
    }
  }

  const etag = computeAssetEtag(fullBody);
  if (rangeHeader) {
    const range = parseByteRange(rangeHeader, fullBody.byteLength);
    if (range?.invalid) {
      return {
        ok: false,
        status: 416,
        code: 'range_not_satisfiable',
        error: '请求的字节区间超出文件范围',
        totalSize: fullBody.byteLength,
      };
    }
    if (range) {
      return {
        ok: true,
        status: 206,
        contentType: sanitized.contentType,
        etag,
        cacheControl,
        body: fullBody.subarray(range.start, range.end + 1),
        size: fullBody.byteLength,
        range,
      };
    }
  }

  return {
    ok: true,
    status: 200,
    contentType: sanitized.contentType,
    etag,
    cacheControl,
    body: fullBody,
    size: fileStat.size,
    range: null,
  };
}

/**
 * 统一输出资产 HTTP 响应（支持 ETag/304、Range/206、HEAD 与 nosniff）。
 */
export function sendAssetResponse(req, res, result, { method = 'GET' } = {}) {
  const cacheControl = result.cacheControl || DEFAULT_CACHE_CONTROL;
  if (result.status === 200 && req?.headers?.['if-none-match'] === result.etag) {
    res.writeHead(304, {
      ETag: result.etag,
      'Cache-Control': cacheControl,
    });
    res.end();
    return;
  }

  const headers = {
    'Content-Type': result.contentType,
    'Content-Length': String(result.body.byteLength),
    ETag: result.etag,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  };
  if (result.status === 206 && result.range) {
    headers['Content-Range'] = `bytes ${result.range.start}-${result.range.end}/${result.size}`;
  }
  res.writeHead(result.status || 200, headers);
  res.end(String(method).toUpperCase() === 'HEAD' ? undefined : result.body);
}
