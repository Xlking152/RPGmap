import { listProfile } from './tool-profiles.mjs';
import { createMcpRuntime } from './runtime.mjs';

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_ORIGIN_PATTERN = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;

function suppliedSecret(req) {
  const headers = req?.headers || {};
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(String(headers.authorization || '').trim());
  return String(
    headers['x-rpgmap-mcp-secret']
    || headers['x-rpgmap-gm-secret']
    || headers['x-rpgmap-manager']
    || bearerMatch?.[1]
    || '',
  ).trim();
}

function isTrustedOrigin(origin, allowedOrigins = []) {
  if (!origin) return true;
  if (LOOPBACK_ORIGIN_PATTERN.test(origin)) return true;
  return Array.isArray(allowedOrigins) && allowedOrigins.includes(origin);
}

function corsHeadersFor(req, allowedOrigins = []) {
  const origin = String(req?.headers?.origin || '').trim();
  if (!origin || !isTrustedOrigin(origin, allowedOrigins)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-RPGmap-GM-Secret, X-RPGmap-MCP-Secret, Mcp-Session-Id',
  };
}

export function isMcpAuthorized(req, {
  mcpSecret = '',
  gmSecret = '',
  managerSecret = '',
  allowLoopback = true,
  allowedOrigins = [],
} = {}) {
  const local = LOOPBACK_ADDRESSES.has(req?.socket?.remoteAddress);
  const origin = String(req?.headers?.origin || '').trim();
  const supplied = suppliedSecret(req);
  if (mcpSecret) return supplied === mcpSecret;
  if (supplied && ((gmSecret && supplied === gmSecret) || (managerSecret && supplied === managerSecret))) return true;
  // Block cross-origin browser requests from untrusted sites even on loopback
  // unless an explicit secret header was authenticated above.
  if (origin && !isTrustedOrigin(origin, allowedOrigins)) return false;
  if (local && allowLoopback) return true;
  return false;
}

export function createMcpHttpHandler({
  enabled = true,
  readOnly = false,
  endpoint = '/mcp',
  mcpSecret = '',
  gmSecret = '',
  managerSecret = '',
  allowLoopback = true,
  allowedOrigins = [],
  appVersion = '3.8.2',
  getWorld,
  getEncounterUsers,
  getPartyUsers,
  getAudienceState,
  getMapForScene,
  getMapById = null,
  commitOperations,
  getRuleset = () => null,
  getUndoMove,
  compendiumStore = null,
  validateTokenMovePath = null,
  audioPackStore = null,
  onAudioSync = null,
  onPingMap = null,
  onPushHandout = null,
  readBody,
  sendJson,
  getWorldInfo = null,
}) {
  const runtime = createMcpRuntime({
    getWorld,
    getEncounterUsers,
    getPartyUsers,
    getAudienceState,
    getMapForScene,
    getMapById,
    commitOperations,
    getRuleset,
    getUndoMove,
    compendiumStore,
    validateTokenMovePath,
    audioPackStore,
    onAudioSync,
    onPingMap,
    onPushHandout,
    readOnly,
    appVersion,
  });

  function sendWithCors(req, res, status, payload) {
    const cors = corsHeadersFor(req, allowedOrigins);
    if (cors && typeof res?.setHeader === 'function') {
      for (const [key, value] of Object.entries(cors)) {
        res.setHeader(key, value);
      }
    }
    sendJson(res, status, payload);
  }

  async function handleRequest(req, res, url) {
    if (url.pathname !== endpoint) return false;
    if (!enabled) {
      sendWithCors(req, res, 404, { error: 'mcp_disabled', message: 'MCP 服务已禁用（RPGMAP_MCP_ENABLED=0）' });
      return true;
    }
    if (req.method === 'OPTIONS') {
      const cors = corsHeadersFor(req, allowedOrigins);
      if (!cors && req?.headers?.origin) {
        sendJson(res, 403, { error: 'mcp_origin_forbidden', message: '拒绝来自不受信任 Origin 的 MCP 跨域预检' });
        return true;
      }
      res.writeHead(204, cors || {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-RPGmap-GM-Secret, X-RPGmap-MCP-Secret, Mcp-Session-Id',
      });
      res.end();
      return true;
    }
    if (!isMcpAuthorized(req, { mcpSecret, gmSecret, managerSecret, allowLoopback, allowedOrigins })) {
      sendWithCors(req, res, 403, { error: 'mcp_auth_required', message: 'MCP 访问需要本机连接或提供有效的 GM/MCP 密钥' });
      return true;
    }
    const profile = url.searchParams?.get('profile') ?? 'all';
    const tools = listProfile(runtime.tools, profile);
    if (!tools) {
      sendWithCors(req, res, 400, { error: 'invalid_tool_profile', message: '请选择 all、play、rules 或 scene 工具组' });
      return true;
    }
    if (req.method === 'GET') {
      const worldSnapshot = getWorld?.();
      const extraInfo = typeof getWorldInfo === 'function' ? getWorldInfo() : {};
      sendWithCors(req, res, 200, {
        name: 'rpgmap-mcp',
        version: appVersion,
        transport: 'streamable-http',
        endpoint,
        readOnly: runtime.readOnly,
        worldId: extraInfo.worldId ?? worldSnapshot?.worldId ?? null,
        worldInitialized: Boolean(worldSnapshot?.state),
        tools: tools.map(tool => tool.name),
      });
      return true;
    }
    if (req.method !== 'POST') {
      sendWithCors(req, res, 405, { error: 'method_not_allowed' });
      return true;
    }
    let payload;
    try {
      const raw = await readBody(req, 4 * 1024 * 1024);
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      sendWithCors(req, res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return true;
    }
    if (Array.isArray(payload)) {
      if (!payload.length) {
        sendWithCors(req, res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
        return true;
      }
      const responses = [];
      for (const item of payload) {
        const reply = await runtime.handleRpcMessage(item, profile);
        if (reply !== null) responses.push(reply);
      }
      if (!responses.length) {
        const cors = corsHeadersFor(req, allowedOrigins);
        res.writeHead(202, cors || undefined);
        res.end();
        return true;
      }
      sendWithCors(req, res, 200, responses);
      return true;
    }
    const reply = await runtime.handleRpcMessage(payload, profile);
    if (reply === null) {
      const cors = corsHeadersFor(req, allowedOrigins);
      res.writeHead(202, cors || undefined);
      res.end();
      return true;
    }
    sendWithCors(req, res, 200, reply);
    return true;
  }

  return {
    runtime,
    tools: runtime.tools,
    readOnly: runtime.readOnly,
    handleRequest,
  };
}
