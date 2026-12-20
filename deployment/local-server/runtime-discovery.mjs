import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DISCOVERY_SCHEMA_VERSION = 1;
export const RUNTIME_ENDPOINT_FILENAME = 'runtime-endpoint.json';
export const INSTALL_MANIFEST_FILENAME = 'install-manifest.json';

/**
 * 解析跨应用发现握手目录：
 * - 优先读取环境变量 RPGMAP_DISCOVERY_DIR（供测试或自定义隔离使用）；
 * - 否则固定落盘到 %LOCALAPPDATA%\RPGmap（非 Windows 回退至 ~/.RPGmap 对应的 homedir/RPGmap）。
 */
export function resolveDiscoveryDir(env = process.env) {
  const override = env?.RPGMAP_DISCOVERY_DIR;
  if (typeof override === 'string' && override.trim()) {
    return path.resolve(override.trim());
  }
  return path.join(env?.LOCALAPPDATA || os.homedir(), 'RPGmap');
}

async function atomicWriteJson(targetPath, data) {
  const dir = path.dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.tmp.${suffix}`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  try {
    await writeFile(tmpPath, serialized, 'utf8');
    await rename(tmpPath, targetPath);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * 原子写入运行态握手文件 runtime-endpoint.json。
 * 安全红线：仅白名单字段落盘，严禁写入 gmSecret、managerSecret、joinCode 或任何密钥。
 */
export async function writeRuntimeEndpoint(
  {
    version = 'unknown',
    pid = process.pid,
    url = '',
    mcpEndpoint = '',
    userDataDir = '',
    worldId = '',
    startedAt = new Date().toISOString(),
  } = {},
  { discoveryDir = resolveDiscoveryDir(process.env) } = {},
) {
  const safePid = Number.isInteger(Number(pid)) && Number(pid) > 0 ? Number(pid) : process.pid;
  const payload = {
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
    app: 'rpgmap',
    version: String(version || 'unknown'),
    pid: safePid,
    url: String(url || ''),
    mcpEndpoint: String(mcpEndpoint || ''),
    userDataDir: String(userDataDir || ''),
    worldId: worldId === null || worldId === undefined ? '' : String(worldId),
    startedAt: String(startedAt || new Date().toISOString()),
  };
  const filePath = path.join(discoveryDir, RUNTIME_ENDPOINT_FILENAME);
  await atomicWriteJson(filePath, payload);
  return { filePath, payload };
}

/**
 * 清理运行态握手文件 runtime-endpoint.json。
 * 仅当文件中记录的 pid 与当前进程 pid 一致时才删除，避免旧进程退出误删新实例。
 */
export async function clearRuntimeEndpoint({
  pid = process.pid,
  discoveryDir = resolveDiscoveryDir(process.env),
} = {}) {
  const filePath = path.join(discoveryDir, RUNTIME_ENDPOINT_FILENAME);
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Number(parsed?.pid) !== Number(pid)) {
      return { removed: false, reason: 'pid_mismatch', filePath };
    }
    await rm(filePath, { force: true });
    return { removed: true, reason: 'cleared', filePath };
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { removed: false, reason: 'not_found', filePath };
    }
    return { removed: false, reason: 'error', filePath, error };
  }
}

/**
 * 原子写入安装清单 install-manifest.json，供外部插件在 RPGmap 未启动时拉起桌面端。
 */
export async function writeInstallManifest(
  {
    version = 'unknown',
    exePath = process.execPath,
    installDir = path.dirname(process.execPath),
    userDataDir = '',
    updatedAt = new Date().toISOString(),
  } = {},
  { discoveryDir = resolveDiscoveryDir(process.env) } = {},
) {
  const payload = {
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
    app: 'rpgmap',
    version: String(version || 'unknown'),
    exePath: String(exePath || ''),
    installDir: String(installDir || ''),
    userDataDir: String(userDataDir || ''),
    updatedAt: String(updatedAt || new Date().toISOString()),
  };
  const filePath = path.join(discoveryDir, INSTALL_MANIFEST_FILENAME);
  await atomicWriteJson(filePath, payload);
  return { filePath, payload };
}
