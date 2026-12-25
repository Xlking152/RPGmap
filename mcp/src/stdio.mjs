#!/usr/bin/env node
/**
 * RPGmap Native MCP Stdio Bridge
 *
 * Bridges newline-delimited JSON-RPC 2.0 MCP traffic over stdin/stdout to a
 * running RPGmap Local Server's native `/mcp` Streamable HTTP endpoint.
 *
 * Usage:
 *   node mcp/src/stdio.mjs [--url http://127.0.0.1:30000/mcp] [--secret <GM_SECRET>]
 */
import { once } from 'node:events';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseStdioArgs(argv, env = process.env) {
  let url = env.RPGMAP_MCP_URL || `http://127.0.0.1:${env.PORT || 30000}/mcp`;
  let secret = env.RPGMAP_MCP_SECRET || env.RPGMAP_GM_SECRET || '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if ((arg === '--url' || arg === '-u') && argv[i + 1]) {
      url = argv[++i];
    } else if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length);
    } else if ((arg === '--secret' || arg === '-s') && argv[i + 1]) {
      secret = argv[++i];
    } else if (arg.startsWith('--secret=')) {
      secret = arg.slice('--secret='.length);
    }
  }
  const endpoint = new URL(url);
  const base = endpoint.pathname.replace(/\/+$/, '');
  endpoint.pathname = base.endsWith('/mcp') ? base : base + '/mcp';
  url = endpoint.href;
  return { url, secret };
}

function isJsonRpcResponse(value) {
  if (Array.isArray(value)) return value.length > 0 && value.every(item => item && typeof item === 'object' && item.jsonrpc === '2.0');
  return Boolean(value && typeof value === 'object' && value.jsonrpc === '2.0' && ('result' in value || 'error' in value));
}

function wrapHttpErrorAsJsonRpc(id, status, body, rawText = '') {
  const code = status === 403 ? -32001 : status === 404 ? -32004 : -32000;
  const detail = (body && typeof body === 'object' && (body.message || body.error))
    || rawText.trim()
    || `HTTP ${status}`;
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message: `RPGmap MCP HTTP 错误 (${status})：${detail}`,
      data: {
        httpStatus: status,
        ...(body && typeof body === 'object' && body.error ? { error: body.error } : {}),
      },
    },
  };
}

export async function forwardStdioLine(line, {
  endpointUrl,
  secret = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
  }

  const hasId = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.id !== undefined;
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (secret) {
    headers.Authorization = `Bearer ${secret}`;
    headers['X-RPGmap-GM-Secret'] = secret;
    headers['X-RPGmap-MCP-Secret'] = secret;
  }

  try {
    const response = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed),
    });
    if (response.status === 202 || response.status === 204) return null;
    const text = await response.text();
    let body = null;
    if (text.trim()) {
      try { body = JSON.parse(text); } catch { body = null; }
    }
    if (!response.ok) {
      if (isJsonRpcResponse(body)) return body;
      if (hasId) return wrapHttpErrorAsJsonRpc(parsed.id, response.status, body, text);
      return null;
    }
    if (!text.trim()) return null;
    if (body !== null && isJsonRpcResponse(body)) return body;
    if (hasId) return wrapHttpErrorAsJsonRpc(parsed.id, response.status, body, text || 'Invalid JSON-RPC response');
    return null;
  } catch (error) {
    if (hasId) {
      return {
        jsonrpc: '2.0',
        id: parsed.id,
        error: {
          code: -32000,
          message: `无法连接到 RPGmap MCP 服务 (${endpointUrl})：${error?.message || error}。请确认 RPGmap 桌面端或本地服务器正在运行。`,
        },
      };
    }
    return null;
  }
}

export function startStdioBridge({
  argv = process.argv.slice(2),
  env = process.env,
  input = process.stdin,
  output = process.stdout,
  fetchImpl = globalThis.fetch,
  exitOnClose = true,
} = {}) {
  const { url: endpointUrl, secret } = parseStdioArgs(argv, env);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let queue = Promise.resolve();

  rl.on('line', line => {
    queue = queue.then(async () => {
      const reply = await forwardStdioLine(line, { endpointUrl, secret, fetchImpl });
      if (reply !== null) {
        if (output.write(`${JSON.stringify(reply)}\n`) === false) await once(output, 'drain');
      }
    });
  });

  // On Windows, forcing process.exit() while fetch is releasing its handles
  // can abort libuv, or truncate a large card pack still in the stdout pipe.
  // The CLI naturally exits once queued replies and active I/O have drained.
  if (exitOnClose) rl.once('close', () => {
    queue.then(() => { process.exitCode ??= 0; });
  });

  return { rl, getQueue: () => queue };
}

const currentFile = fileURLToPath(import.meta.url);
const isEntry = Boolean(
  process.argv[1]
  && path.basename(currentFile) === 'stdio.mjs'
  && path.resolve(process.argv[1]) === currentFile,
);
if (isEntry) {
  startStdioBridge();
}
