import { createMcpRuntime } from './runtime.mjs';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isMcpAuthorized(req, {
  mcpSecret = '',
  gmSecret = '',
  managerSecret = '',
  allowLoopback = true,
} = {}) {
  const local = LOOPBACK_ADDRESSES.has(req?.socket?.remoteAddress);
  const headers = req?.headers || {};
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(String(headers.authorization || '').trim());
  const supplied = String(
    headers['x-rpgmap-mcp-secret']
    || headers['x-rpgmap-gm-secret']
    || headers['x-rpgmap-manager']
    || bearerMatch?.[1]
    || '',
  ).trim();
  if (mcpSecret) return supplied === mcpSecret;
  if (supplied && ((gmSecret && supplied === gmSecret) || (managerSecret && supplied === managerSecret))) return true;
  if (local && allowLoopback) return true;
  return false;
}

export function createMcpHttpHandler({
  enabled = true,
  endpoint = '/mcp',
  mcpSecret = '',
  gmSecret = '',
  managerSecret = '',
  allowLoopback = true,
  appVersion = '3.1.0',
  getWorld,
  getMapForScene,
  commitOperations,
  createDamagePreview = null,
  commitDamageEvent = null,
  readBody,
  sendJson,
  getWorldInfo = null,
}) {
  const runtime = createMcpRuntime({
    getWorld,
    getMapForScene,
    commitOperations,
    createDamagePreview,
    commitDamageEvent,
    appVersion,
  });

  async function handleRequest(req, res, url) {
    if (url.pathname !== endpoint) return false;
    if (!enabled) {
      sendJson(res, 404, { error: 'mcp_disabled', message: 'MCP 服务已禁用（RPGMAP_MCP_ENABLED=0）' });
      return true;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-RPGmap-GM-Secret, X-RPGmap-MCP-Secret, Mcp-Session-Id',
      });
      res.end();
      return true;
    }
    if (!isMcpAuthorized(req, { mcpSecret, gmSecret, managerSecret, allowLoopback })) {
      sendJson(res, 403, { error: 'mcp_auth_required', message: 'MCP 访问需要本机连接或提供有效的 GM/MCP 密钥' });
      return true;
    }
    if (req.method === 'GET') {
      const worldSnapshot = getWorld?.();
      const extraInfo = typeof getWorldInfo === 'function' ? getWorldInfo() : {};
      sendJson(res, 200, {
        name: 'rpgmap-mcp',
        version: appVersion,
        transport: 'streamable-http',
        endpoint,
        worldId: extraInfo.worldId ?? worldSnapshot?.worldId ?? null,
        worldInitialized: Boolean(worldSnapshot?.state),
        tools: runtime.tools.map(tool => tool.name),
      });
      return true;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    let payload;
    try {
      const raw = await readBody(req, 4 * 1024 * 1024);
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return true;
    }
    if (Array.isArray(payload)) {
      const responses = [];
      for (const item of payload) {
        const reply = await runtime.handleRpcMessage(item);
        if (reply !== null) responses.push(reply);
      }
      if (!responses.length) {
        res.writeHead(202);
        res.end();
        return true;
      }
      sendJson(res, 200, responses);
      return true;
    }
    const reply = await runtime.handleRpcMessage(payload);
    if (reply === null) {
      res.writeHead(202);
      res.end();
      return true;
    }
    sendJson(res, 200, reply);
    return true;
  }

  return {
    runtime,
    tools: runtime.tools,
    handleRequest,
  };
}
