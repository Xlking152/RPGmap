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
import readline from 'node:readline';

function parseArgs(argv) {
  let url = process.env.RPGMAP_MCP_URL || `http://127.0.0.1:${process.env.PORT || 30000}/mcp`;
  let secret = process.env.RPGMAP_MCP_SECRET || process.env.RPGMAP_GM_SECRET || '';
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
  if (!url.endsWith('/mcp')) {
    url = `${url.replace(/\/+$/, '')}/mcp`;
  }
  return { url, secret };
}

const { url: endpointUrl, secret } = parseArgs(process.argv.slice(2));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function writeJson(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

let queue = Promise.resolve();

rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  queue = queue.then(async () => {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeJson({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
      headers['X-RPGmap-GM-Secret'] = secret;
    }

    try {
      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(parsed),
      });
      if (response.status === 202 || response.status === 204) return;
      const text = await response.text();
      if (!text.trim()) return;
      const body = JSON.parse(text);
      writeJson(body);
    } catch (error) {
      if (parsed?.id !== undefined) {
        writeJson({
          jsonrpc: '2.0',
          id: parsed.id,
          error: {
            code: -32000,
            message: `无法连接到 RPGmap MCP 服务 (${endpointUrl})：${error?.message || error}。请确认 RPGmap 桌面端或本地服务器正在运行。`,
          },
        });
      }
    }
  });
});

rl.on('close', () => {
  queue.finally(() => process.exit(0));
});
