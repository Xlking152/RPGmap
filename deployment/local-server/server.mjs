import http from 'node:http';
import { movementKind, checkMovementBinding } from '../../src/movement/operation-id.js';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFile, stat, writeFile, rename, copyFile, readdir, rm, open } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { MapPackageStore } from './package-store.mjs';
import { seedSceneTriggers } from './trigger-presets.mjs';
import { createBundledMapManager } from './bundled-maps.mjs';
import { RulesetPackageStore } from './ruleset-store.mjs';
import { ManagedWorldStore, writeManagedJson, ensureManagedDirectory } from './managed-worlds.mjs';
import { importLegacyDirectory } from './legacy-import.mjs';
import { inspectContentPackage } from './package-inspection.mjs';
import { PROJECT_BYTES } from '../../src/map-editor/project.js';
import { pairedExport,pairedStudio } from './paired-export.mjs';
import { buildProjectArchive } from '../../src/map-editor/export.js';
import { studioRequest } from '../../src/map-editor/rehearsal.js';
import { blueprintStudioRequest } from './blueprint-studio.mjs';
import { createDesignSync } from './design-sync.mjs';
import { requiredDesigns, packDesignFiles, installDesignFiles, matchesDesign } from './design-files.mjs';
import { designExportKey } from '../../src/scene/design-references.js';
import { readContentArchive, MAX_ARCHIVE_BYTES } from '../../src/content/archive.js';
import { previewEnvironment } from '../../src/scene/environment-change.js';
import { previewPreset } from '../../src/scene/environment-presets.js';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';
import { editorMaterials } from './map-materials.mjs';
import { MAX_IMAGE_BYTES } from '../../src/content/image.js';
import { listRulesets, rulesetRegistry, setActiveRuleset } from '../../src/ruleset/index.js';
import { bindWorldRules } from '../../src/ruleset/context.js';
import { resolveWorldRulesetReference } from '../../src/world/package-upgrades.js';
import { HUD_MACRO_LIMIT, HUD_PIN_LIMIT, HUD_OPERATIONS, validHudLayoutOperation } from '../../src/actor/hud-layout.js';
import { applyActorEditPatchToState, summarizeActorEditPatch } from '../../src/actor/edit-patch.js';
import { planStatusRemoval } from './status-removal.mjs';
import { protectedStatus } from '../../src/status/targets.js';
import { buildGhostDiceHint } from '../../src/contracts/dice3d.js';
import { findScenePortal, includePortalCompanions, planScenePortalTransfer, validatePortalUse } from '../../src/engine/portals.js';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { canPermission, canPlaceActorTemplate } from './permissions-model.mjs';
import {
  ACCESS_SCHEMA_VERSION,
  OWNERSHIP,
  actorCatalogFromWorld,
  claimUser,
  createAccessState,
  createBoundUser,
  createClaimableUser,
  currentCombatTokenId,
  hashCredential,
  normalizeAccessState,
  normalizeOwnership,
  publicUser,
  resetUserClaim,
  updateUserRecord,
  verifyUserCredential,
} from './access-control.mjs';
import { createPortableStorage, ensurePortableStorage, migrateLegacyStorage } from './portable-storage.mjs';
import { assertCurrentScene, assertSceneOrigin, resolveSceneContext } from '../../src/world/scene-context.js';
import { partyOf } from '../../src/world/scene-parties.js';
import { assertSafeJson, assertWorldState, createCanonicalWorldValidator, createWorldSnapshotSizeValidator, isSameChat } from './world-schema.mjs';
import {
  STATUS_OPERATION_CACHE_LIMIT,
  STATUS_SCHEMA_VERSION,
  applyStatusMessage,
  assertStatusOperationId,
} from './status-operations.mjs';
import {
  activateStateScene,
  stateForScene,
  applyWorldOperationsAsync,
  applyWorldOperationPatch,
  assertDocumentBatchMessage,
  assertWorldOperationMessage,
  createDocumentChanges,
  createFogDocumentChanges,
  createMovementHistory,
  createWorldOperationPatch,
  documentWritesToWorldOperations,
  migrateLegacySceneFeatureStates,
  migrateWorldSchema3State,
  projectWorldOperationState,
  WORLD_OPERATION_SCHEMA_VERSION,
} from './world-operations.mjs';
import {
  canUserControlToken,
  describeVisionForToken,
  describeServerVision,
  motionPathPreciselyVisible,
  playerActionReceipt,
  projectStateForAudience,
  advanceFogProjectionMetadata,
  advancePublicChatProjectionMetadata,
  matchesSourceFreeProjectionScope,
  projectionCollectionChanges,
  canonicalMovementCollectionChanges,
  serverRuleset,
  configureServerRuleset,
  sphereGroundRadiusMeters,
  sceneExplorationContext,
  createCanonicalExplorationFogMerger,
  validateSceneOcclusion,
  createExplorationOperationCapture,
  createServerMovementAdjudicationActorResolver,
} from './ruleset-authority.mjs';
import {
  networkUrls as listNetworkUrls,
  safePublicPath as resolvePublicPath,
  sendJson,
  servePublicFile, serveRulesetAsset, sendCatalogue,
} from './http-runtime.mjs';
import { sendInstalledMap } from './static-encoding.mjs';
import { editorAppearance, installedMapView, mapSkin, followBundledArt } from './map-appearance.mjs';
import {
  attachFrameReader as attachWebSocketReader,
  closeSocket as closeWebSocket,
  hasSameOrigin as requestHasSameOrigin,
  sendSocket as sendWebSocket,
  websocketAccept,
} from './websocket-runtime.mjs';
import { createWorldWal } from './world-wal.mjs';
import { encodeResumePatch, decodeResumePatch } from './resume-patch-codec.mjs';
import { createWorldCheckpoint } from './world-checkpoint.mjs';
import { mapForScene, setServerMapResolver, validateAuthoritativeTokenMovePath } from './movement-authority.mjs';
import { createContentStorage, prepareContentUpgrade, publishManagedContentReplacements } from './content-storage.mjs';
import { createDicePackStore, resolveDefaultDicePacksDir } from './dice-pack-store.mjs';
import { createIconPackStore, resolveDefaultIconPacksDir } from './icon-pack-store.mjs';
import { createAuraPackStore, resolveDefaultAuraPacksDir } from './aura-pack-store.mjs';
import { createAudioPackStore, resolveDefaultAudioPacksDir } from './audio-pack-store.mjs';
import { createSmtcBridge } from './smtc-bridge.mjs';
import { createRuleCardEndpoint, RuleCardStore } from './rule-card-store.mjs';
import { createCompendiumStore, resolveDefaultBuiltinCompendiumsDir, resolveDefaultCompendiumsDir } from './compendium-store.mjs';
import { distribution, developmentRules } from '../../src/ruleset/source-defaults.js';
import { developmentArchive } from './source-rules.mjs';
import { listBuiltInRulesets } from '../../src/ruleset/metadata.js';
import { builtinCardProvider } from './pf1e-card-catalogue.mjs';
import { clearRuntimeEndpoint, writeRuntimeEndpoint } from './runtime-discovery.mjs';
import { hasRetainedContentReference } from './content-history.mjs';
import { commitStorageUpgrade, recoverStorageUpgrade } from './storage-upgrade.mjs';
import { emptyExploration, validateExploration, enqueueExploration, explorationDelta,
  invalidateExploration, finishExplorationChunk, selectExplorationJob } from './exploration-queue.mjs';
import { createExplorationFogSender } from './exploration-fog-transfer.mjs';
import { createMcpHttpHandler } from '../../mcp/index.mjs';
import { resolveTokenActor } from '../../src/token/actor.js';
import { applySpellCastToState, isSupportedSpell, previewSpellCast } from '../../src/actions/spell-cast.js';
import { isOpportunity, prepareWeaponCast } from '../../src/actions/weapon-attack.js';
import { prepareReactions } from '../../src/actions/reaction-window.js';
import { dismissResolution } from '../../src/actions/resolution.js';
import { retainResolution } from '../../src/world/settlements.js';
import { retainChat } from '../../src/chat/model.js';
import { attackRollSummary } from '../../src/actions/attack-summary.js';
import { DICE_MODES, formatRollSummary, rollWithRules } from '../../src/dice/index.js';
import {
  applyActionResolutionToState,
  buildActionResolutionData,
  consumeCasterResourceInState, spendAttackCharges,
  executeActionPipeline,
  formatActionSummaryText,
  normalizeSituationalModifiers,

  resolveActionTargets,
  revertActionResolutionInState,
  validateActionDefinition,
} from '../../src/actions/index.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MANAGEMENT_ROOT = path.resolve(process.env.RPGMAP_DATA_DIR || process.env.RPGMAP_PACKAGE_DATA_DIR || path.join(ROOT, 'data'));
const MANAGED = Boolean(process.env.RPGMAP_DATA_DIR);
const MANAGER_SECRET = String(process.env.RPGMAP_MANAGER_SECRET || '');
const mapPackages = await new MapPackageStore({ root: path.join(MANAGEMENT_ROOT, 'packages', 'maps') }).initialize({ allowDamaged: MANAGED });
const shipped = process.env.RPGMAP_VERIFY_BUNDLED==='1'
  ? JSON.parse(await readFile(path.join(ROOT,'VERSION.json'),'utf8')) : null;
const bundledMaps = createBundledMapManager({
  expected:shipped ? shipped.bundledMaps??null : undefined,
  bundledDir: process.env.RPGMAP_BUNDLED_MAPS_DIR || '',
  stateFile: path.join(MANAGEMENT_ROOT, 'config', 'bundled-content.json'),
  mapPackages,
});
await bundledMaps.seedMissing();
const rulePackages = await new RulesetPackageStore({
  root: path.join(MANAGEMENT_ROOT, 'packages', 'rulesets'), builtins: listRulesets(),
  distribution: distribution ?? [], bundledDir: path.join(ROOT, '..', 'bundled-rules'),
}).initialize();
const managedWorlds = await new ManagedWorldStore({ root: MANAGEMENT_ROOT, maps: mapPackages, rulesets: rulePackages, validateState: assertWorldState }).initialize();
if (MANAGED) await ensureManagedDirectory(MANAGEMENT_ROOT, 'uploads/content');
setServerMapResolver(scene => scene ? mapPackages.mapForScene(scene) : null);
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 30000);
const WORLD_ID = process.env.RPGMAP_WORLD_ID || managedWorlds.activeId() || 'default';
managedWorlds.worldDirectory(WORLD_ID);
const STORAGE = createPortableStorage({ root: ROOT, worldId: WORLD_ID, env: { ...process.env,
  ...(MANAGED ? { RPGMAP_MAP_DIR: managedWorlds.worldDirectory(WORLD_ID), RPGMAP_UPLOAD_DIR: path.join(MANAGEMENT_ROOT, 'uploads') } : {}) } });
const PUBLIC_DIR = STORAGE.appDir;
const MAP_DIR = STORAGE.mapDir;
const WORLD_FILE = STORAGE.worldFile;
const WORLD_OPERATIONS_FILE = STORAGE.operationsFile;
const ACCESS_FILE = STORAGE.usersFile;
const PLAYER_JOIN_CODE = String(process.env.RPGMAP_JOIN_CODE || '').trim();
const GM_SECRET = String(process.env.RPGMAP_GM_SECRET || randomBytes(4).toString('hex').toUpperCase());
const MCP_ENABLED = process.env.RPGMAP_MCP_ENABLED !== '0';
const MCP_READONLY = process.env.RPGMAP_MCP_READONLY === '1';
const MCP_SECRET = String(process.env.RPGMAP_MCP_SECRET || '').trim();
const MCP_ALLOW_LOOPBACK = process.env.RPGMAP_MCP_ALLOW_LOOPBACK !== '0';
const MAX_WS_PAYLOAD = 8 * 1024 * 1024;
const BACKUP_RETENTION = 10;
const TEST_ALLOW_MISSING_ORIGIN = process.env.NODE_ENV === 'test' && process.env.RPGMAP_TEST_ALLOW_MISSING_ORIGIN === '1';

async function ensureRuntimeDirs() {
  await ensurePortableStorage(STORAGE);
}

function json(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body, null, 2));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function safePublicPath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); }
  catch { return null; }
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(PUBLIC_DIR, relative || 'index.html');
  if (candidate !== PUBLIC_DIR && !candidate.startsWith(PUBLIC_DIR + path.sep)) return null;
  return candidate;
}

function networkUrls(port) {
  const urls = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}`);
    }
  }
  return [...new Set(urls)];
}

function sanitizeName(value) {
  const text = String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  return text || 'Player';
}

function wsAccept(key) {
  return createHash('sha1').update(String(key) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}

function hasSameOrigin(req) {
  const host = String(req.headers.host || '').trim();
  const origin = String(req.headers.origin || '').trim();
  if (!origin && TEST_ALLOW_MISSING_ORIGIN) return true;
  if (!host || !origin) return false;
  // The server only serves HTTP Local/LAN URLs.  A browser cannot forge Origin,
  // so matching it to the WebSocket target blocks hostile web pages on loopback.
  return origin === `http://${host}`;
}

function encodeFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.allocUnsafe(2);
    header[1] = length;
  } else if (length <= 0xffff) {
    header = Buffer.allocUnsafe(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([header, data]);
}

function sendSocket(socket, message) {
  return sendWebSocket(socket, message);
}

function closeSocket(socket, code = 1000, reason = '') {
  return closeWebSocket(socket, code, reason);
}

function attachFrameReader(socket, onText, onClose) {
  let buffer = Buffer.alloc(0);
  let fragments = [];
  let fragmentedOpcode = null;
  let fragmentBytes = 0;

  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const first = buffer[0];
      const second = buffer[1];
      const fin = Boolean(first & 0x80);
      const opcode = first & 0x0f;
      const masked = Boolean(second & 0x80);
      let length = second & 0x7f;
      let offset = 2;

      if (first & 0x70) return closeSocket(socket, 1002, 'extensions unsupported');
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_WS_PAYLOAD)) return closeSocket(socket, 1009, 'payload too large');
        length = Number(big);
        offset = 10;
      }
      if (length > MAX_WS_PAYLOAD) return closeSocket(socket, 1009, 'payload too large');
      if (opcode >= 0x8 && length > 125) return closeSocket(socket, 1002, 'control frame too large');
      if (!masked) return closeSocket(socket, 1002, 'client frames must be masked');
      if (buffer.length < offset + 4 + length) return;

      const mask = buffer.subarray(offset, offset + 4);
      offset += 4;
      const payload = Buffer.from(buffer.subarray(offset, offset + length));
      buffer = buffer.subarray(offset + length);
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= mask[index % 4];

      if (opcode === 0x8) return closeSocket(socket, 1000, 'bye');
      if (opcode === 0x9) {
        try { socket.write(encodeFrame(payload, 0xA)); } catch {}
        continue;
      }
      if (opcode === 0xA) continue;

      if (opcode === 0x1 && !fin) {
        if (fragmentedOpcode !== null) return closeSocket(socket, 1002, 'nested fragments');
        fragmentedOpcode = opcode;
        fragments = [payload];
        fragmentBytes = payload.length;
        continue;
      }
      if (opcode === 0x0 && fragmentedOpcode !== null) {
        fragmentBytes += payload.length;
        if (fragmentBytes > MAX_WS_PAYLOAD) return closeSocket(socket, 1009, 'payload too large');
        fragments.push(payload);
        if (!fin) continue;
        const combined = Buffer.concat(fragments);
        fragments = [];
        fragmentedOpcode = null;
        fragmentBytes = 0;
        onText(combined.toString('utf8'));
        continue;
      }
      if (opcode === 0x0) return closeSocket(socket, 1002, 'unexpected continuation');
      if (fragmentedOpcode !== null) return closeSocket(socket, 1002, 'fragment sequence incomplete');
      if (opcode !== 0x1) return closeSocket(socket, 1003, 'text only');
      onText(payload.toString('utf8'));
    }
  });
  socket.on('close', onClose);
  socket.on('end', onClose);
  socket.on('error', onClose);
}

await ensureRuntimeDirs();
await recoverStorageUpgrade(STORAGE);
const legacyMigrations = await migrateLegacyStorage(STORAGE);
async function quarantineCorruptFile(filePath, label, error) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(STORAGE.backupsDir, `${label}.corrupt.${stamp}.json`);
  try {
    await rename(filePath, target);
  } catch (moveError) {
    throw new Error(`${label} 损坏且无法隔离（${moveError.message}）。原文件未被覆盖。`);
  }
  throw new Error(`${label} 损坏，已隔离到 ${target}。请检查或恢复备份后重启。（${error.message}）`);
}

async function loadRequiredJson(filePath, label) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    return quarantineCorruptFile(filePath, label, error);
  }
}

async function pruneBackups(label) {
  const entries = await readdir(STORAGE.backupsDir, { withFileTypes: true });
  const backups = entries.filter(entry => entry.isFile() && entry.name.startsWith(`${label}.backup.`))
    .sort((left, right) => right.name.localeCompare(left.name));
  await Promise.all(backups.slice(BACKUP_RETENTION).map(entry => rm(path.join(STORAGE.backupsDir, entry.name), { force: true })));
}

async function renameAtomicWithRetry(source, target, attempts = 6) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === attempts - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 15 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function writeJsonWithBackup(filePath, label, value, { backup = true, serialized = null } = {}) {
  const snapshot = typeof serialized === 'string' ? serialized : JSON.stringify(value, null, 2);
  if (backup) {
    try {
      await stat(filePath);
      const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
      await copyFile(filePath, path.join(STORAGE.backupsDir, `${label}.backup.${stamp}.json`));
      await pruneBackups(label);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx');
    try { await handle.writeFile(snapshot, 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    await renameAtomicWithRetry(temp, filePath);
    const published = await open(filePath, 'r+');
    try { await published.sync(); } finally { await published.close(); }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

let version = { app: 'RPGmap', version: 'unknown', serverMode: 'multiplayer' };
try { version = JSON.parse(await readFile(path.join(STORAGE.packageRoot, 'VERSION.json'), 'utf8')); }
catch {
  try { version = JSON.parse(await readFile(path.join(ROOT, 'VERSION.json'), 'utf8')); } catch {}
}
const packageVersion = version.version || version.packageVersion || 'unknown';

const movementHistory = createMovementHistory();
let world = {
  schemaVersion: 1,
  worldId: WORLD_ID,
  revision: 0,
  updatedAt: null,
  state: null,
  recentStatusOperations: [],
  exploration: emptyExploration(),
};
const loadedWorld = await loadRequiredJson(WORLD_FILE, 'world');
if (loadedWorld !== undefined) {
  if (!loadedWorld || typeof loadedWorld !== 'object' || Array.isArray(loadedWorld)) await quarantineCorruptFile(WORLD_FILE, 'world', new Error('root must be an object'));
  world = {
    schemaVersion: 1,
    worldId: WORLD_ID,
    revision: Math.max(0, Number(loadedWorld.revision) || 0),
    updatedAt: loadedWorld.updatedAt || null,
    state: loadedWorld.state || null,
    exploration: loadedWorld.exploration ? validateExploration(loadedWorld.exploration) : world.exploration,
    recentStatusOperations: Array.isArray(loadedWorld.recentStatusOperations)
      ? loadedWorld.recentStatusOperations.slice(-STATUS_OPERATION_CACHE_LIMIT).flatMap(record => {
        try {
          const operationId = assertStatusOperationId(record?.operationId);
          const revision = Math.max(0, Number(record?.revision) || 0);
          const results = Array.isArray(record?.results) ? structuredClone(record.results) : [];
          return [{ operationId, revision, results,
            ...(record.preservesJourney===true && {preservesJourney:true}),
            ...(typeof record.shortMoveOwner==='string' && {shortMoveOwner:record.shortMoveOwner}),
            ...(typeof record.movementKey==='string' && {movementKey:record.movementKey}),
            ...(record.journey?.revision===revision && {journey:structuredClone(record.journey)}) }];
        } catch { return []; }
      })
      : [],
  };
}

const worldWal = createWorldWal({
  filePath: WORLD_OPERATIONS_FILE,
  applyPatch: (state, patch) => applyWorldOperationPatch(state, patch, { project: false, acceptedSchemaVersions: [3, WORLD_OPERATION_SCHEMA_VERSION] }),
});
world = await worldWal.replay(world, { repairTail: false });
let access = createAccessState();
const loadedAccess = await loadRequiredJson(ACCESS_FILE, 'users');
if (loadedAccess !== undefined) {
  if (!loadedAccess || typeof loadedAccess !== 'object' || Array.isArray(loadedAccess) || !Array.isArray(loadedAccess.users)) {
    throw Object.assign(new Error('Access users must be an array'), { code: 'invalid_access' });
  }
  access = normalizeAccessState(loadedAccess);
}
let upgradeRequired = loadedAccess !== undefined && JSON.stringify(access) !== JSON.stringify(loadedAccess);
let upgradeContents = {};
let recoveryOnly = false;
let recoveryCode = 'ruleset_recovery_required';
const startupWorld = world.state?.preferences?.worldV2;
if (startupWorld?.ruleset || !serverRuleset && world.state) {
  const reference = startupWorld?.ruleset ? resolveWorldRulesetReference(startupWorld) : listBuiltInRulesets()[0];
  try {
    const selectedRuleset = await rulePackages.get(reference);
    rulesetRegistry.register(selectedRuleset);
    setActiveRuleset(reference);
    configureServerRuleset(selectedRuleset);
  } catch (error) {
    if (!MANAGED || !rulePackages.isKnown(reference)) throw error;
    // Keep management available, without projecting a save under the default
    // ruleset, committing upgrades, trimming its WAL or accepting sessions.
    recoveryOnly = true;
    world = { ...world, state: null };
    access = createAccessState();
    upgradeRequired = false;
  }
}
if (world.state) {
  try {
    if (managedWorlds.missingMaps(startupWorld).length) {
      throw Object.assign(Error('地图或修正依赖的已安装版本不匹配。'), { code:'map_package_not_found' });
    }
  } catch (error) {
    if (!MANAGED) throw error;
    // Do not rewrite a checkpoint whose active or historical maps cannot be
    // resolved. Leave setup and recovery available for the host.
    console.warn('地图依赖缺失，请从管理页恢复地图或备份。',error.code||error.message);
    recoveryCode='map_recovery_required';
    recoveryOnly=true;
    world={...world,state:null};
    access=createAccessState();
    upgradeRequired=false;
  }
}
const servingWorldId = recoveryOnly ? null : WORLD_ID;
if (world.state) {
  const oldCanonical = startupWorld;
  const oldStatusSchema = world.state.preferences?.entitySystem?.schemaVersion;
  const contentMigration = await prepareContentUpgrade(world.state, path.join(STORAGE.uploadsDir, 'content'));
  upgradeContents = contentMigration.replacements;
  upgradeRequired ||= contentMigration.migrated;
  const featureMigration = migrateLegacySceneFeatureStates(contentMigration.state);
  const schemaMigration = migrateWorldSchema3State(featureMigration.state, {
    statusDefinitions: serverRuleset.statuses?.definitions,
  });
  if (schemaMigration.state.preferences?.worldV2) {
    schemaMigration.state.preferences.worldV2 = mapPackages.completeRegionWorld(schemaMigration.state.preferences.worldV2);
  }
  assertWorldState(schemaMigration.state);
  for (const scene of schemaMigration.state.preferences?.worldV2?.scenes || []) validateSceneOcclusion(scene, visionMapForScene(scene));
  world.state = schemaMigration.state;
  const schemaChanged = JSON.stringify(oldCanonical) !== JSON.stringify(schemaMigration.state.preferences?.worldV2)
    || oldStatusSchema !== schemaMigration.state.preferences?.entitySystem?.schemaVersion;
  upgradeRequired ||= featureMigration.migrated || schemaChanged;
}
if (upgradeRequired) {
  if (MANAGED) await publishManagedContentReplacements(path.join(STORAGE.uploadsDir, 'content'), upgradeContents);
  await commitStorageUpgrade(STORAGE, {
    ...(MANAGED ? {} : upgradeContents),
    'world.json': Buffer.from(JSON.stringify(world)),
    'world.operations.ndjson': Buffer.alloc(0),
    ...(loadedAccess === undefined ? {} : { 'users.json': Buffer.from(JSON.stringify(access)) }),
  });
}
// The catalogue is derived from the committed world. Also reconcile on a
// clean restart if a previous launch stopped between these two writes.
if (MANAGED && world.state?.preferences?.worldV2?.id === WORLD_ID) {
  await managedWorlds.syncRulesetReference(WORLD_ID, world.state.preferences.worldV2.ruleset);
}
// No upgrade is needed now. Only after validation may a torn WAL tail be trimmed.
if (!recoveryOnly) world = await worldWal.replay(world);
if (world.state?.preferences?.worldV2) world.state = projectWorldOperationState(world.state);
const canonicalDiagnostics = process.env.RPGMAP_CANONICAL_DIAGNOSTICS === '1';
const assertCanonicalWorldState = createCanonicalWorldValidator({ diagnostics: canonicalDiagnostics, compactMetadata: true });
const mergeCanonicalExplorationFog = createCanonicalExplorationFogMerger(assertCanonicalWorldState.isImmutableData);
if (canonicalDiagnostics) process.once('exit', () => {
  console.error(JSON.stringify({ canonicalValidationDiagnostics: assertCanonicalWorldState.getDiagnostics() }));
});
const prepareMovementAdjudicationActor = createServerMovementAdjudicationActorResolver({
  isCanonicalData: assertCanonicalWorldState.isImmutableData,
});
if (world.state) assertCanonicalWorldState(world.state);
const assertWorldSnapshotSize = createWorldSnapshotSizeValidator(assertCanonicalWorldState, { maxStateBytes: MAX_WS_PAYLOAD });

// Idempotency is intentionally bounded. A reconnect can safely retry a recent
// GM status mutation without applying it twice, while unbounded client keys can
// never grow server memory for the lifetime of the process.
const completedStatusOperations = new Map();
for (const record of world.recentStatusOperations || []) {
  completedStatusOperations.set(record.operationId, {
    revision: record.revision,
    movementKey: record.movementKey,
    results: structuredClone(record.results),
  });
}
function rememberStatusOperation(operationId, revision, results, movementKey) {
  completedStatusOperations.set(operationId, { revision, movementKey, results: structuredClone(results) });
  while (completedStatusOperations.size > STATUS_OPERATION_CACHE_LIMIT) {
    completedStatusOperations.delete(completedStatusOperations.keys().next().value);
  }
}

function recentStatusOperationsWith(operationId, revision, results, movementKey, journey, preservesJourney=false, shortMoveOwner) {
  const records = (world.recentStatusOperations || [])
    .filter(record => record.operationId !== operationId);
  records.push({ operationId, revision, ...(shortMoveOwner && {shortMoveOwner}), ...(preservesJourney && {preservesJourney:true}), ...(movementKey && {movementKey}), ...(journey && {journey}), results: structuredClone(results) });
  return records.slice(-STATUS_OPERATION_CACHE_LIMIT);
}

function statusOperationIdForReply(value) {
  if (typeof value !== 'string') return null;
  const result = value.trim().slice(0, 160);
  return result || null;
}

let persistChain = Promise.resolve();
let lastWorldBackupRevision = Number(world.revision) || 0;
let lastWorldBackupAt = Date.now();
function durableWorld(snapshot) {
  const state = snapshot.state ? {
    ...snapshot.state,
    preferences: { ...(snapshot.state.preferences || {}) },
  } : snapshot.state;
  if (state?.preferences) {
    delete state.preferences.featureStates;
    delete state.preferences.featureInteractions;
  }
  return {
    ...snapshot,
    state,
  };
}

function persistWorld(snapshot, { forceBackup = false } = {}) {
  try { assertWorldSnapshotSize(snapshot); }
  catch (error) { return Promise.reject(error); }
  const durable = durableWorld(snapshot);
  const serialized = JSON.stringify(durable);
  const revision = Number(snapshot.revision) || 0;
  const backup = forceBackup
    || revision - lastWorldBackupRevision >= 25
    || Date.now() - lastWorldBackupAt >= 60_000;
  const task = persistChain.catch(() => {}).then(() => writeJsonWithBackup(
    WORLD_FILE,
    'world',
    durable,
    { backup, serialized },
  ));
  persistChain = task;
  return task.then(value => {
    if (backup) {
      lastWorldBackupRevision = revision;
      lastWorldBackupAt = Date.now();
    }
    return value;
  });
}

let accessPersistChain = Promise.resolve();
let lastPersistedAccess = structuredClone(access);
function persistAccess(snapshot = access) {
  // Access handlers mutate small in-memory records before awaiting this write.
  // If the atomic disk write fails, restore the last durable record before the
  // serialized message queue accepts another request.
  const rollback = structuredClone(lastPersistedAccess);
  if (snapshot === access) snapshot.revision = Math.max(0, Number(snapshot.revision) || 0) + 1;
  const task = accessPersistChain.then(() => writeJsonWithBackup(ACCESS_FILE, 'users', snapshot));
  accessPersistChain = task.catch(() => {});
  return task.then(() => {
    lastPersistedAccess = structuredClone(snapshot);
  }, error => {
    if (snapshot === access) access = rollback;
    throw error;
  });
}

const sessions = new Map();

// A table has one active scene, so only one scene-change vote can be open.
let pendingPortal = null;
const portalOrigin = Symbol('portalOrigin');
function portalNotice(socket, message, code = null) {
  if (sessions.has(socket)) sendSocket(socket, { type: 'portal.result', code, message });
}
function endPortalRequest(message, code) {
  const request = pendingPortal;
  if (!request) return;
  pendingPortal = null;
  clearTimeout(request.timer);
  if (message && sessions.has(request.gm)) sendSocket(request.gm, { type: 'portal.closed', requestId: request.id });
  if (message) portalNotice(request.socket, message, code);
  return request;
}
function cancelInactivePortal() {
  if (!pendingPortal) return;
  if (!pendingPortal.groupId && !world.state?.preferences?.worldV2?.sceneRouting) {
    if (world.state?.preferences?.worldV2?.activeSceneId !== pendingPortal.sceneId)
      endPortalRequest('场景已切换，请重新申请', 'portal_scene_changed');
    return;
  }
  try { checkPortalRequest(pendingPortal); }
  catch (error) { endPortalRequest('进出条件已变化，请重新申请', error.code || 'portal_scene_changed'); }
}
function checkPortalRequest({ socket, sceneId, portalId, tokenIds, groupKey }) {
  const user = sessions.get(socket);
  if (!user || user.role !== 'player' || user.identityStatus !== 'active' || !user.userId || findUser(user.userId)?.disabled !== false) {
    operationDenied('portal_identity_required', '需要有效玩家身份');
  }
  const current = world.state?.preferences?.worldV2;
  if (!current) operationDenied('portal_scene_changed', '当前场景已切换');
  const scope = resolveSceneContext(current, user);
  const sourceScene = scope.scene;
  if (sourceScene.id !== sceneId) operationDenied('portal_scene_changed', '当前场景已切换');
  const group = partyOf(current, user.userId);
  if (current.sceneRouting && !group) operationDenied('portal_group_required', '请由 GM 将你加入分队，或结束分队后再申请进出');
  const key = JSON.stringify(group ? [group.id, group.userIds, group.tokenIds] : null);
  if (groupKey !== undefined && groupKey !== key) operationDenied('portal_scene_changed', '队伍已变更，请重新申请');
  if (sourceScene.settings?.partyMovementLocked === true) operationDenied('party_movement_locked', 'GM 已锁定队伍移动');
  const mapPackage = visionMapForScene(sourceScene);
  const portal = findScenePortal(portalId, { scene: sourceScene, mapPackage });
  if (portal?.kind !== 'scene') operationDenied('portal_not_found', '场景入口不存在');
  if (!Array.isArray(tokenIds) || tokenIds.length < 1 || tokenIds.length > 32) operationDenied('portal_token_required', '请选择要进出的棋子');
  const movers = sourceScene.tokens.filter(token => tokenIds.includes(token.id));
  if (movers.length !== tokenIds.length || movers.some(token => token.locked)) {
    operationDenied('portal_permission_denied', '请选择自己可控制的未锁定棋子');
  }
  const result = validatePortalUse({ portal, tokens: movers, scene: sourceScene, mapPackage,
    canControlToken: id => sessionControlsToken(user, id, scope), requireAllInRange: true });
  if (!result.valid) operationDenied(result.code, result.reason);
  if (group) {
    const otherIds = new Set(current.sceneRouting.groups.filter(g => g !== group && g.sceneId === sceneId).flatMap(g => g.tokenIds));
    if (movers.some(token => otherIds.has(token.id))) operationDenied('portal_permission_denied', '不能移动其他分队的棋子');
    // A player can request entry only with their own controlled tokens.
    // Additional group members are listed in the GM's approval prompt.
    const rest = sourceScene.tokens.filter(t => group.tokenIds.includes(t.id) && !tokenIds.includes(t.id));
    if (rest.some(t => t.locked)) operationDenied('party_token_unavailable', '同行棋子已锁定');
    movers.push(...rest);
    const together = validatePortalUse({ portal, tokens: movers, scene: sourceScene, mapPackage, isGm: true, requireAllInRange: true });
    if (!together.valid) operationDenied(together.code, together.reason);
    includePortalCompanions({ portal, movers, mapPackage,
      sourceTokens: sourceScene.tokens.filter(t => !t.locked && !otherIds.has(t.id)),
      actorsById: new Map(current.actors.map(a => [a.id, a])) });
  }
  return { world: current, sourceScene, portal, mapPackage, movers, group, groupKey: key };
}
const resumeHistory = [];
const committedPatches = new WeakMap();
const RESUME_HISTORY_LIMIT = 256;
const RESUME_HISTORY_MAX_AGE_MS = 5 * 60_000;
let resumeBaseRevision = Number(world.revision) || 0;
let resumeBaseState = world.state ? structuredClone(world.state) : null;
function audienceFingerprint(session, state) {
  // Unrelated users do not affect this recipient's projection. Hash the
  // complete current recipient record instead of the global access revision;
  // future recipient fields therefore still invalidate an old projection.
  const user = session.userId ? findUser(session.userId) : null;
  return createHash('sha256').update(JSON.stringify({
    worldId: WORLD_ID,
    opaqueSeed: GM_SECRET,
    accessSchema: access.schemaVersion,
    role: session.role,
    userId: session.userId || null,
    identityStatus: session.identityStatus,
    visionSourceTokenId: session.visionSourceTokenId || null,
    route: audienceRoute(state, session),
    user,
  })).digest('hex').slice(0, 24);
}
function audienceRoute(state, session) {
  const route = state?.preferences?.worldV2?.sceneRouting;
  if (!route || session.role === 'gm') return undefined;
  const own = route.groups?.find(group => group.userIds?.includes(session.userId));
  return JSON.stringify([own?.id || null, own?.sceneId || route.homeSceneId]);
}
function advanceResumeBase(entry) {
  if (!resumeBaseState || Number(entry.baseRevision) !== resumeBaseRevision) {
    resumeBaseState = null;
    resumeBaseRevision = Number(entry.revision);
    return;
  }
  // This base is a private detached replay copy; resume responses clone it.
  // Advancing it cannot mutate canonical state or a recipient projection.
  let patch;
  try { patch = decodeResumePatch(entry.patch); }
  catch { discardResumeHistory(); return; }
  resumeBaseState = applyWorldOperationPatch(resumeBaseState, patch, { mutate: true });
  resumeBaseRevision = Number(entry.revision);
}
function resetResumeHistory() {
  resumeHistory.length = 0;
  resumeBaseRevision = Number(world.revision) || 0;
  resumeBaseState = world.state ? structuredClone(world.state) : null;
}
function discardResumeHistory() {
  // The authoritative commit is already durable. A private codec failure
  // must cause a full audience sync, never fail that commit's ACK or keep the
  // old live patch graph. A missing base is also a valid full-sync fallback.
  resumeHistory.length = 0;
  resumeBaseRevision = Number(world.revision) || 0;
  try { resumeBaseState = world.state ? structuredClone(world.state) : null; }
  catch { resumeBaseState = null; }
}
function rememberResumeCommit({
  beforeState, afterState, operationId, baseRevision, revision, updatedAt,
  results, originSessionId, documentBatch, fog, patch, backgroundFogOnly = false,
}) {
  const now = Date.now();
  let encodedPatch;
  try { encodedPatch = encodeResumePatch(patch || createWorldOperationPatch(beforeState, afterState)); }
  catch { discardResumeHistory(); return; }
  if (!resumeHistory.length) {
    resumeBaseRevision = Number(baseRevision);
    resumeBaseState = structuredClone(beforeState);
  }
  resumeHistory.push({
    baseRevision: Number(baseRevision),
    revision: Number(revision),
    at: now,
    patch: encodedPatch,
    operationId: String(operationId),
    updatedAt: String(updatedAt),
    results: structuredClone(results || []),
    originSessionId: originSessionId || null,
    documentBatch: documentBatch === true,
    backgroundFogOnly: backgroundFogOnly === true,
    fog: structuredClone(fog || []),
  });
  while (resumeHistory.length > RESUME_HISTORY_LIMIT
    || (resumeHistory[0] && now - resumeHistory[0].at > RESUME_HISTORY_MAX_AGE_MS)) {
    advanceResumeBase(resumeHistory.shift());
  }
}
function canRebaseOverBackgroundFog(baseRevision, operations, documentBatch) {
  // Only a contiguous run of durable, background-only Fog commits may
  // intervene. Retain the original operation ID, target and permissions.
  // Never replay an operation or guess a relative form transition.
  const [first] = operations;
  const rule = world.state?.preferences?.worldV2?.ruleset?.id;
  const edit = operations.length === 1 && first.type === 'actor.runtime.perform' && first.payload?.actorId
    ? first.payload.operation : null;
  const fieldEdit = edit?.type === 'skill.adjust' && edit.skillId && Object.hasOwn(edit, 'before') &&
    ((rule === 'pf1e' && ['classSkill', 'ranks', 'misc'].includes(edit.field)) ||
     (rule === 'infinite-horror' && edit.formId && ['level', 'bonus', 'specialties'].includes(edit.field)));
  const meterStep = ['pf1e', 'infinite-horror'].includes(rule) &&
    ['resource.step', 'resource.customDelta'].includes(edit?.type) && edit.resourceId &&
    (edit.amount === 1 || edit.amount === -1);
  const formChange = rule === 'infinite-horror' && edit?.type === 'variant.set' &&
    typeof edit.variantId === 'string' && edit.variantId && typeof edit.expectedValue === 'string' && edit.expectedValue;
  // The actor editor may save while exploration from selecting that actor
  // is still draining. Only one explicitly targeted definition is eligible.
  // Ownership, card links and action validation still run on the current state.
  const actionSave = operations.length === 1 && first.type === 'actor.action.upsert'
    && typeof first.payload?.actorId === 'string' && first.payload.actorId.trim()
    && typeof first.payload.action?.id === 'string' && first.payload.action.id.trim();
  if (documentBatch !== true || !operations.length
    || (!fieldEdit && !meterStep && !formChange && !actionSave
      && !operations.every(operation => operation.type === 'token.movePath')
      && !operations.every(operation => ['status.apply', 'status.remove'].includes(operation.type)))
    || !Number.isSafeInteger(baseRevision) || baseRevision < 0 || baseRevision >= world.revision
    || !resumeBaseState || baseRevision < resumeBaseRevision) return false;
  const now = Date.now();
  let expected = world.revision;
  for (let index = resumeHistory.length - 1; index >= 0; index--) {
    const entry = resumeHistory[index];
    if (entry.revision !== expected || entry.baseRevision !== expected - 1
      || entry.backgroundFogOnly !== true || now < entry.at
      || now - entry.at > RESUME_HISTORY_MAX_AGE_MS) return false;
    expected = entry.baseRevision;
    if (expected === baseRevision) return true;
  }
  return false;
}
function resumableCommits(session, revision, fingerprint) {
  const requested = Number(revision);
  const currentFingerprint = audienceFingerprint(session, world.state);
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > world.revision
    || String(fingerprint || '') !== currentFingerprint) return null;
  if (requested === world.revision) return [];
  if (!resumeBaseState || requested < resumeBaseRevision) return null;
  let canonical = structuredClone(resumeBaseState);
  let expected = resumeBaseRevision;
  let beforeProjection = null;
  const result = [];
  for (const entry of resumeHistory) {
    if (entry.baseRevision !== expected || entry.revision !== expected + 1) return null;
    let patch;
    try { patch = decodeResumePatch(entry.patch); }
    catch { discardResumeHistory(); return null; }
    const nextCanonical = applyWorldOperationPatch(canonical, patch);
    if (entry.revision <= requested) {
      canonical = nextCanonical;
      expected = entry.revision;
      continue;
    }
    if (expected !== requested && !beforeProjection) return null;
    // A disconnect can span an outward trip and return to the original
    // group. Never replay the intermediate audience, even if both endpoints
    // would have identical fingerprints.
    if (audienceRoute(canonical, session) !== audienceRoute(nextCanonical, session)) return null;
    beforeProjection ||= audienceStateFor(session, canonical);
    const afterProjection = audienceStateFor(session, nextCanonical);
    const motion = projectMotionForSession(entry.results, beforeProjection, afterProjection, session);
    result.push({
      type: entry.documentBatch ? 'document.batch.committed' : 'world.operation.committed',
      operationId: entry.operationId,
      baseRevision: entry.baseRevision,
      revision: entry.revision,
      updatedAt: entry.updatedAt,
      changes: createDocumentChanges(beforeProjection, afterProjection, null, { motion, fog: entry.fog }),
      ...(motion.length ? { motion } : {}),
      originSessionId: entry.originSessionId,
      audienceRevision: session.audienceRevision,
    });
    beforeProjection = afterProjection;
    canonical = nextCanonical;
    expected = entry.revision;
    if (expected === world.revision) return result;
  }
  return null;
}
function findUser(userId) { return access.users.find(user => user.id === String(userId || '')) || null; }
function validatePartyRequest(payload) {
  if (payload?.action !== 'assign') return;
  const users = payload.userIds || world.state.preferences.worldV2.sceneRouting?.groups?.find(g => g.id === payload.groupId)?.userIds;
  if (!Array.isArray(users) || !users.length || users.some(id => {
    const user = findUser(id);
    return !user || user.disabled || user.role === 'gm';
  })) operationDenied('invalid_party_member', '请选择已获准加入的有效玩家');
}
function socketForSessionId(sessionId) {
  for (const [socket, session] of sessions) if (session.id === sessionId) return socket;
  return null;
}
function onlineForUser(userId) {
  for (const session of sessions.values()) if (session.userId === userId && session.identityStatus === 'active') return true;
  return false;
}
function uniqueUserName(value, excludeId = null) {
  const base = sanitizeName(value);
  const existing = new Set(access.users.filter(user => user.id !== excludeId).map(user => user.name.toLowerCase()));
  if (!existing.has(base.toLowerCase())) return base;
  let index = 2;
  while (existing.has(`${base} ${index}`.toLowerCase())) index += 1;
  return `${base} ${index}`.slice(0, 40);
}
function cleanOwnershipForWorld(raw, defaultActorId = null) {
  const known = new Set(actorCatalogFromWorld(world.state).map(actor => actor.id));
  const ownership = normalizeOwnership(raw);
  for (const actorId of Object.keys(ownership)) if (!known.has(actorId)) delete ownership[actorId];
  const defaultId = defaultActorId && known.has(String(defaultActorId)) ? String(defaultActorId) : null;
  if (defaultId) ownership[defaultId] = OWNERSHIP.OWNER;
  return { ownership, defaultActorId: defaultId };
}
async function pruneAccessForCurrentWorld() {
  let changed = false;
  for (const user of access.users) {
    const cleaned = cleanOwnershipForWorld(user.ownership, user.defaultActorId);
    if (JSON.stringify(cleaned.ownership) === JSON.stringify(user.ownership)
      && cleaned.defaultActorId === user.defaultActorId) continue;
    user.ownership = cleaned.ownership;
    user.defaultActorId = cleaned.defaultActorId;
    user.updatedAt = new Date().toISOString();
    changed = true;
  }
  if (changed) await persistAccess();
  return changed;
}
function publicSession(session) {
  const user = session.userId ? findUser(session.userId) : null;
  return {
    id: session.id,
    userId: session.userId || null,
    name: user?.name || session.name,
    role: session.role,
    identityStatus: session.identityStatus,
    defaultActorId: user?.defaultActorId || null,
    connectedAt: session.connectedAt,
  };
}
function canReadUserBindings(viewer, userId) {
  return viewer.role === 'gm' || (viewer.identityStatus === 'active' && userId != null && viewer.userId === userId);
}
function broadcastPresence() {
  const clients = [...sessions.values()].map(publicSession);
  const roster = clients.map(({ defaultActorId, ...profile }) => profile);
  for (const [socket, viewer] of sessions) {
    sendSocket(socket, { type: 'presence', clients: clients.map((client, i) =>
      canReadUserBindings(viewer, client.userId) ? client : roster[i]) });
  }
}
function broadcastWorld(message, exceptSocket = null) {
  for (const [socket, session] of sessions) {
    if (socket === exceptSocket || (session.role !== 'gm' && session.identityStatus !== 'active')) continue;
    if (message.state === undefined && world.state?.preferences?.worldV2?.sceneRouting
      && !sameSceneAudience(session, world.state.preferences.worldV2.activeSceneId)) continue;
    const projected = message.state === undefined ? message : {
      ...message,
      state: audienceStateFor(session, message.state),
      audienceRevision: session.audienceRevision,
    };
    if (message.state !== undefined) session.audienceProjection = projected.state;
    sendSocket(socket, projected);
  }
}
function audienceStateFor(session, state = world.state, projectionOptions = {}) {
  if (!state) return null;
  if (session.role === 'gm' && !session.visionSourceTokenId) {
    // Canonical state is validated at import/startup and before every commit.
    return state;
  }
  const route = audienceRoute(state, session);
  if (route) {
    if (!session.userId || session.identityStatus !== 'active') return null;
    const canonical = state.preferences.worldV2;
    const { sceneId } = resolveSceneContext(canonical, session);
    if (canonical.activeSceneId !== sceneId) state = stateForScene(state, sceneId);
  }
  const opaqueScope = JSON.stringify([session.role, session.userId || '', session.visionSourceTokenId || '', route]);
  if (!session.audienceOpaqueIds || session.audienceOpaqueScope !== opaqueScope) {
    session.audienceOpaqueIds = new Map();
    session.audienceOpaqueScope = opaqueScope;
  }
  const opaqueIdFor = (kind, rawId) => {
    const key = `${String(kind)}:${String(rawId)}`;
    const cached = session.audienceOpaqueIds.get(key);
    if (cached) return cached;
    const opaque = createHash('sha256').update([
      GM_SECRET, WORLD_ID, session.role, session.userId || '', session.visionSourceTokenId || '', route || '', key,
    ].join('|')).digest('base64url').slice(0, 24);
    if (session.audienceOpaqueIds.size >= 4096) session.audienceOpaqueIds.delete(session.audienceOpaqueIds.keys().next().value);
    const value = `audience-${String(kind)}-${opaque}`;
    session.audienceOpaqueIds.set(key, value);
    return value;
  };
  const worldValue = state?.preferences?.worldV2;
  const activeScene = worldValue?.scenes?.find(scene => String(scene?.id ?? '') === String(worldValue?.activeSceneId ?? ''));
  const projected = projectStateForAudience(state, {
    role: session.role,
    userId: session.userId,
    user: session.userId ? findUser(session.userId) : null,
    visionSourceTokenId: session.visionSourceTokenId,
    ruleset: serverRuleset,
    describeVision: describeServerVision,
    mapMetrics: { metersPerUnit: visionMapForScene(activeScene)?.metersPerUnit || 1 },
    mapPackage: visionMapForScene(activeScene),
    lineOfSightOverride: session.userId ? findUser(session.userId)?.lineOfSightOverride : null,
    opaqueIdFor,
    lookupOpaqueId: (kind, rawId) => session.audienceOpaqueIds.get(`${String(kind)}:${String(rawId)}`),
    trustedProjection: true,
    isCanonicalData: assertCanonicalWorldState.isImmutableData,
    ...projectionOptions,
  });
  const projectedWorld = projected.preferences?.worldV2;
  if ((projectedWorld?.actors || []).length > 1000 || (projectedWorld?.scenes || []).some(scene => (scene.tokens || []).length > 1000)) {
    throw Object.assign(new Error('Audience projection exceeds document count limits'), { code: 'world_limit' });
  }
  if (process.env.RPGMAP_VERIFY_PROJECTIONS === '1') assertWorldState(projected);
  return projected;
}
function sendWorldOperationDenied(socket, message, code, description, extra = {}) {
  if (message?.[portalOrigin]) {
    portalNotice(socket, description, code);
    portalNotice(message[portalOrigin], '场景切换未完成，请重新申请', code);
  }
  const documentBatch = message?.type === 'document.batch' || message?._documentBatch === true;
  return sendSocket(socket, {
    type: documentBatch ? 'document.batch.denied' : 'world.operation.denied',
    operationId: statusOperationIdForReply(message?.operationId),
    code: String(code || 'world_operation_denied'),
    message: String(description || '服务器拒绝了 World 操作'),
    revision: world.revision,
    updatedAt: world.updatedAt,
    ...extra,
  });
}
function visibleResultIds(state) {
  const worldValue = state?.preferences?.worldV2;
  return {
    actors: new Set((worldValue?.actors || []).filter(item => !item.audienceRestricted).map(item => String(item?.id ?? ''))),
    tokens: new Set((worldValue?.scenes || []).flatMap(scene => (scene.tokens || []).filter(item => !item.audienceRestricted).map(item => String(item?.id ?? '')))),
    markers: new Set((worldValue?.scenes || []).flatMap(scene => (scene.markers || []).map(item => String(item?.id ?? '')))),
    journals: new Set((worldValue?.journals || []).map(item => String(item?.id ?? ''))),
  };
}
function projectResultsForSession(results, projectedState, session) {
  if (session.role === 'gm') return structuredClone(results || []);
  const visible = visibleResultIds(projectedState);
  const scoped = projectedState?.preferences?.worldV2;
  return (results || []).filter(result => {
    if (result?.action?.startsWith('scene.area.')||result?.action === 'scene.field'||result?.action === 'scene.trigger' || result?.action === 'scene.party') return false;
    // Duplicate ACKs use the same cache for every session. A settings write
    // contains the entire GM reaction roster, including other characters.
    if (result?.action === 'world.settings.patch') return false;
    if (result?.action === 'scene.reaction') {
      return result.sceneId === scoped?.activeSceneId && projectedState?.preferences?.chatSystem?.messages?.some(message =>
        message.data?.kind === 'reaction-prompt' && message.data.sceneId === result.sceneId
        && message.data.resolutionId === result.resolutionId);
    }
    if (scoped?.sceneRouting) {
      if ([result.sceneId, result.targetSceneId].some(id => id && id !== scoped.activeSceneId)) return false;
      if (result.groupId && !scoped.sceneRouting.groups.some(g => g.id === result.groupId)) return false;
      if (result.chatId && !projectedState.preferences.chatSystem?.messages?.some(m => m.id === result.chatId)) return false;
      if ([...(result.tokenIds || []), ...(result.targetIds || [])].some(id => !visible.tokens.has(String(id)))) return false;
    }
    if (result?.action === 'scene.spell.undo' || result?.action === 'scene.maneuver' || result?.action === 'scene.weapon' || result?.action === 'scene.groupCheck') return false;
    if (['scene.spell.cast', 'scene.ability'].includes(result?.action)
      && (!visible.tokens.has(result.casterTokenId) || result.sceneId !== scoped?.activeSceneId
        || !sessionControlsToken(session, result.casterTokenId))) return false;
    if (result?.partyId && String(result?.action || '').startsWith('scene.fog.')
      && !(projectedState?.preferences?.audienceVision?.partyIds || []).includes(String(result.partyId))) return false;
    if (result?.tokenId && !visible.tokens.has(String(result.tokenId))) return false;
    if (result?.actorId && !visible.actors.has(String(result.actorId))) return false;
    if (result?.markerId && !visible.markers.has(String(result.markerId))) return false;
    if (result?.journalId && !visible.journals.has(String(result.journalId))) return false;
    return true;
  }).map(result => {
    if (result?.action === 'scene.reaction') {
      const { action, sceneId, resolutionId, status } = result;
      return { action, sceneId, resolutionId, status };
    }
    if (result?.action === 'scene.ability') {
      const { action, sceneId, resolutionId, status, casterTokenId, actionId } = result;
      return { action, sceneId, resolutionId, status, casterTokenId, actionId };
    }
    if (result?.action !== 'scene.spell.cast') return structuredClone(result);
    const { action, sceneId, resolutionId, status, casterTokenId, spellId } = result;
    return { action, sceneId, resolutionId, status, casterTokenId, spellId };
  });
}
// A player may lose the caster while GM review or a spell reaction is open.
function checkGroundControl(data) {
  const intent = data.groundIntent;
  if (intent?.role !== 'player') return;
  const owner = {role:'player', userId:intent.userId, identityStatus:'active'};
  const current = resolveSceneContext(world.state.preferences.worldV2,owner);
  if (current.scene.id !== data.sceneId || !sessionControlsToken(owner,data.caster.tokenId,current))
    operationDenied('action_caster_forbidden', '申请人已失去该角色或场景的操作权限，请驳回申请。');
}
function spellContextForSession(session, casterTokenId) {
  const spellSender = { id: session.userId || session.id, name: publicSession(session).name, role: session.role };
  if (session.role === 'gm') return { spellSender };
  const projected = audienceStateFor(session).preferences.worldV2;
  const scene = projected.scenes.find(s => s.id === projected.activeSceneId);
  return { spellSender, authorizedSpellCaster: casterTokenId,
    spellVisibleTokenIds: new Set((scene?.tokens || []).filter(t => !t.hidden && t.audienceVisibility !== 'vague').map(t => t.id)) };
}
function visiblePreciseToken(state, tokenId) {
  const worldValue = state?.preferences?.worldV2;
  for (const scene of worldValue?.scenes || []) {
    const token = (scene.tokens || []).find(item => String(item?.id ?? '') === String(tokenId));
    if (token) return token.audienceVisibility !== 'vague';
  }
  return false;
}

async function persistWorldCommit(snapshot, beforeState, operationId) {
  // Deterministic size rejection precedes any WAL write. It must not enter the
  // uncertain-fsync failure path or consume the operation's idempotency key.
  assertWorldSnapshotSize(snapshot);
  const patch = createWorldOperationPatch(beforeState, snapshot.state, { trustedCanonical: true });
  if (patch.world.ruleCardPacks || patch.world.actors || patch.world.scenes?.upsert?.length || patch.world.scenes?.tokens?.length) {
    await roomContent.cardStore.validateWorld(serverRuleset,snapshot.state.preferences.worldV2,patch.world);
  }
  try { await worldWal.append({
    baseRevision: Number(snapshot.revision) - 1,
    revision: Number(snapshot.revision),
    operationId,
    patch,
    results: snapshot.recentStatusOperations || [],
    timestamp: snapshot.updatedAt,
    explorationDelta: explorationDelta(world.exploration, snapshot.exploration),
  }, { returnRecord: false }); } catch (error) {
    // A failed fsync may have written a complete record. Do not append another
    // mutation against the old in-memory revision until validated recovery.
    storageBlocked = true;
    worldCheckpoint.close();
    throw error;
  }
  committedPatches.set(snapshot.state, patch);
  if (worldWal.shouldCompact(snapshot.revision)) worldCheckpoint.request();
}
function projectMotionForSession(results, beforeProjection, afterProjection, session = null) {
  if (session?.role === 'gm') {
    return (results || []).flatMap(result => result?.motion || []).map(motion => structuredClone(motion));
  }
  const worldValue = beforeProjection?.preferences?.worldV2;
  const scene = worldValue?.scenes?.find(item => String(item?.id ?? '') === String(worldValue?.activeSceneId ?? '')) || null;
  const vision = beforeProjection?.preferences?.audienceVision?.source || null;
  const mapPackage = visionMapForScene(scene);
  // Token IDs are unique within a Scene. Two groups can use the same ID
  // without being entitled to receive each other's waypoints.
  return (results || []).flatMap(result => worldValue?.sceneRouting && result?.sceneId !== scene?.id
    ? [] : result?.motion || []).filter(motion =>
    visiblePreciseToken(beforeProjection, motion.tokenId)
      && visiblePreciseToken(afterProjection, motion.tokenId)
      && motionPathPreciselyVisible({ motion, vision, mapPackage, scene }))
    .map(motion => structuredClone(motion));
}

function lightweightProjectionShell(state) {
  const preferences = { ...(state?.preferences || {}) };
  const worldState = preferences.worldV2 || {};
  preferences.worldV2 = {
    ...worldState,
    actors: [...(worldState.actors || [])],
    scenes: [...(worldState.scenes || [])],
  };
  preferences.entitySystem = { ...(preferences.entitySystem || {}) };
  return { ...state, preferences };
}

function canonicalWorldScene(state, sceneId) {
  return (state?.preferences?.worldV2?.scenes || [])
    .find(scene => String(scene?.id || '') === String(sceneId || '')) || null;
}

function projectedFogAfterMovement(previous, canonical, partyIds = []) {
  const visiblePartyIds = [...new Set([
    ...Object.keys(previous?.exploredByParty || {}),
    ...partyIds.map(String),
  ])];
  const exploredByParty = Object.fromEntries(visiblePartyIds.flatMap(partyId => {
    const value = canonical?.exploredByParty?.[partyId];
    return value ? [[partyId, value]] : [];
  }));
  return { ...(previous || {}), exploredByParty };
}

function incrementalProjectionShell(beforeProjection, afterState) {
  const next = lightweightProjectionShell(beforeProjection);
  const projectedWorld = next.preferences.worldV2;
  projectedWorld.updatedAt = String(afterState?.preferences?.worldV2?.updatedAt || projectedWorld.updatedAt || '');
  return next;
}

function tryIncrementalAudienceProjection(session, beforeProjection, afterState, operations, results, beforeState = null) {
  if (!beforeProjection || session.role === 'gm' || !Array.isArray(operations) || !operations.length) return null;
  if (beforeProjection.preferences?.worldV2?.sceneRouting || afterState?.preferences?.worldV2?.sceneRouting) return null;
  const types = new Set(operations.map(operation => String(operation?.type || '')));
  if ([...types].every(type => type === 'scene.fog.explore')) {
    const next = incrementalProjectionShell(beforeProjection, afterState);
    const projectedWorld = next.preferences.worldV2;
    const partyIds = next.preferences.audienceVision?.partyIds || [];
    projectedWorld.scenes = projectedWorld.scenes.map(scene => {
      const canonical = canonicalWorldScene(afterState, scene.id);
      return canonical ? { ...scene, fog: projectedFogAfterMovement(scene.fog, canonical.fog, partyIds) } : scene;
    });
    const canonicalScene = canonicalWorldScene(afterState, projectedWorld.activeSceneId);
    const mapPackage = visionMapForScene(canonicalScene);
    return advanceFogProjectionMetadata(beforeProjection, next, beforeState, afterState, {
      role: session.role, userId: session.userId,
      user: session.userId ? findUser(session.userId) : null,
      visionSourceTokenId: session.visionSourceTokenId,
      mapPackage, mapMetrics: { metersPerUnit: mapPackage?.metersPerUnit || 1 },
      trustedProjection: true, isCanonicalData: assertCanonicalWorldState.isImmutableData,
    });
  }

  if ([...types].every(type => type === 'chat.append')) {
    const chatIds = new Set((results || []).map(result => String(result?.chatId || '')).filter(Boolean));
    const appended = (afterState?.preferences?.chatSystem?.messages || [])
      .filter(message => chatIds.has(String(message?.id || '')));
    // Player chat has no entity-bearing data. Protected GM event data still
    // uses the full projection so hidden Actor/Token references are filtered.
    if (appended.length !== chatIds.size || appended.some(message => message?.data != null
      || (message.channel && message.channel !== 'public')
      || (message.sceneId && message.sceneId !== beforeProjection.preferences?.worldV2?.activeSceneId))) return null;
    const next = incrementalProjectionShell(beforeProjection, afterState);
    next.preferences.chatSystem = {
      ...(beforeProjection.preferences?.chatSystem || {}),
      messages: [
        ...(beforeProjection.preferences?.chatSystem?.messages || []),
        ...appended.map(message => structuredClone(message)),
      ],
    };
    const canonicalScene = canonicalWorldScene(afterState, next.preferences.worldV2.activeSceneId);
    const mapPackage = visionMapForScene(canonicalScene);
    const projectionContext = {
      role: session.role, userId: session.userId,
      user: session.userId ? findUser(session.userId) : null,
      visionSourceTokenId: session.visionSourceTokenId, describeVision: describeServerVision,
      mapPackage, mapMetrics: { metersPerUnit: mapPackage?.metersPerUnit || 1 },
      trustedProjection: true, isCanonicalData: assertCanonicalWorldState.isImmutableData,
    };
    const advanced = advancePublicChatProjectionMetadata(beforeProjection, next, beforeState, afterState, projectionContext);
    if (advanced) return advanced;
    // A prior eligible status/move may leave optimization metadata behind its
    // correctly masked projection. With no vision source, a pure public append
    // does not change detection. Keep this already prepared increment only if
    // every other canonical field is identical; retain the stale metadata so
    // future movement cannot claim an unproved predecessor relationship.
    if (!matchesSourceFreeProjectionScope(beforeProjection, projectionContext)
      || !assertCanonicalWorldState.isImmutableData(beforeState)
      || !assertCanonicalWorldState.isImmutableData(afterState)) return null;
    const unchanged = (before, after, omitted = []) => before && after
      && Object.keys(before).length === Object.keys(after).length
      && Object.keys(before).every(key => Object.hasOwn(after, key)
        && (omitted.includes(key) || Object.is(before[key], after[key])));
    const beforePreferences = beforeState.preferences, afterPreferences = afterState.preferences;
    const beforeChat = beforePreferences?.chatSystem, afterChat = afterPreferences?.chatSystem;
    const oldMessages = beforeChat?.messages, messages = afterChat?.messages;
    if (!unchanged(beforeState, afterState, ['preferences'])
      || !unchanged(beforePreferences, afterPreferences, ['worldV2', 'entitySystem', 'chatSystem'])
      || !unchanged(beforePreferences.worldV2, afterPreferences.worldV2, ['updatedAt'])
      || !unchanged(beforePreferences.entitySystem, afterPreferences.entitySystem)
      || !unchanged(beforeChat, afterChat, ['messages'])
      || !Array.isArray(oldMessages) || !Array.isArray(messages)
      || messages.length !== oldMessages.length + appended.length || messages.length > 500
      || oldMessages.some((message, index) => message !== messages[index])) return null;
    return next;
  }

  if ([...types].every(type => type.startsWith('status.')) && !types.has('status.definition.upsert')
    && !types.has('status.definition.delete') && !types.has('status.definition.import')) {
    const actorIds = new Set();
    const tokenIds = new Set();
    for (const operation of operations) {
      const payload = operation.payload || {};
      const scope = String(payload.scope || payload.target?.scope || '');
      const targetId = String(payload.targetId || payload.target?.targetId || '');
      if (scope === 'actor' && targetId) actorIds.add(targetId);
      else if (['token', 'syntheticActor'].includes(scope) && targetId) tokenIds.add(targetId);
      else return null;
    }
    const canonicalWorld = afterState?.preferences?.worldV2;
    const definitions = new Map((canonicalWorld?.statusDefinitions || []).map(definition => [String(definition.id), definition]));
    if (operations.some(operation => {
      const definition = definitions.get(String(operation.payload?.statusId || operation.payload?.definitionId || ''));
      return definition?.capabilities?.visibility !== undefined || definition?.capabilities?.visionPrecision !== undefined;
    })) return null;
    const next = incrementalProjectionShell(beforeProjection, afterState);
    const projectedWorld = next.preferences.worldV2;
    for (const actorId of actorIds) {
      if (session.visionSourceTokenId) {
        const source = canonicalWorldScene(afterState, canonicalWorld?.activeSceneId)?.tokens
          ?.find(token => String(token?.id || '') === String(session.visionSourceTokenId));
        if (String(source?.actorId || '') === actorId) return null;
      }
      // An Observer can read an Actor template while its hostile Tokens are
      // still cropped by perception. A template status may hide, reveal or
      // change public badges on those linked Tokens, not just the Actor body.
      for (const scene of canonicalWorld?.scenes || []) {
        const prior = new Map((canonicalWorldScene(beforeProjection, scene.id)?.tokens || [])
          .map(token => [String(token.id), token]));
        if ((scene.tokens || []).some(token => String(token.actorId) === actorId && token.actorLink !== false
          && (!prior.has(String(token.id)) || prior.get(String(token.id)).audienceRestricted === true
            || prior.get(String(token.id)).audienceVisibility === 'vague'))) return null;
      }
      const index = projectedWorld.actors.findIndex(actor => String(actor?.id || '') === actorId);
      const current = projectedWorld.actors[index];
      const authoritative = (canonicalWorld?.actors || []).find(actor => String(actor?.id || '') === actorId);
      if (index < 0 || current?.audienceRestricted === true || !authoritative) return null;
      projectedWorld.actors[index] = structuredClone(authoritative);
    }
    for (const tokenId of tokenIds) {
      if (String(session.visionSourceTokenId || '') === tokenId) return null;
      let found = false;
      for (const [sceneIndex, scene] of projectedWorld.scenes.entries()) {
        const index = (scene.tokens || []).findIndex(token => String(token?.id || '') === tokenId);
        if (index < 0) continue;
        const current = scene.tokens[index];
        const authoritative = canonicalWorldScene(afterState, scene.id)?.tokens
          ?.find(token => String(token?.id || '') === tokenId);
        if (current?.audienceRestricted === true || !authoritative) return null;
        const tokens = [...scene.tokens];
        tokens[index] = structuredClone(authoritative);
        projectedWorld.scenes[sceneIndex] = { ...scene, tokens };
        if (String(projectedWorld.activeSceneId || '') === String(scene.id)) {
          next.preferences.entitySystem = { ...next.preferences.entitySystem, tokens: [...tokens] };
        }
        found = true;
        break;
      }
      if (!found) return null;
    }
    if (actorIds.size) {
      next.preferences.entitySystem = {
        ...next.preferences.entitySystem,
        actors: [...projectedWorld.actors],
      };
    }
    return next;
  }
  return null;
}


// Only the most recent floating report can be open. Keep its address on
// the originating connection, outside persisted state and chat projections.
const playerAttackReceipts = new WeakMap();

function updatePlayerAttackReceipt(socket, session, projection, decisions) {
  const receipt = playerAttackReceipts.get(session);
  if (!receipt) return;
  const decision = decisions.find(row => row.resolutionId === receipt.resolutionId);
  if (!decision) return;
  const { sceneId, casterTokenId, targetTokenId, resolutionId } = receipt;
  const projected = projection?.preferences?.worldV2;
  const scene = projected?.scenes?.find(s => s.id === sceneId && s.id === projected.activeSceneId);
  const visible = scene?.tokens?.some(t => t.id === targetTokenId && t.audienceVisibility !== 'vague');
  if (!visible || session.userId !== receipt.userId || !sessionControlsToken(session, casterTokenId)) {
    playerAttackReceipts.delete(session);
    return;
  }
  sendSocket(socket, { type: 'action.receipt', resolutionId, status: decision.status });
  if (decision.status !== 'applied') playerAttackReceipts.delete(session);
}

function broadcastOperationCommit({ beforeState, afterState, operationId, baseRevision, revision, updatedAt, results, originSessionId, operations = [], documentBatch = false, onOriginProjection = null, backgroundFogOnly = false }) {
  const fog = results.filter(result => Object.hasOwn(result, 'dirtyBounds'));
  const fogOnly = operations.length && operations.every(operation => operation.type === 'scene.fog.explore');
  // These describe the authoritative commit, not any viewer's permissions.
  // Keep them private to this broadcast; each audience still prepares its own
  // mask, incremental eligibility, motion and Document changes.
  const pureMovement = operations.length && operations.every(operation => ['token.move', 'token.movePath', 'token.reposition'].includes(operation.type))
    && results.every(result => !result.triggered && ['token.move', 'token.movePath', 'token.reposition'].includes(result.action));
  const tokenIds = pureMovement ? new Set(results.flatMap(result => result.tokenIds || [result.tokenId]).map(String)) : null;
  const ordinaryStatus = operations.length && operations.every(operation => ['status.apply', 'status.remove'].includes(operation.type));
  const fogRefresh = operations.length && operations.every(operation => ['scene.fog.reset', 'scene.fog.hide'].includes(operation.type));
  const recipients = [...sessions];
  const decisions = results.filter(row =>
    (row.action === 'action.resolve' || row.action === 'action.undo' || row.action === 'scene.reaction' || row.action === 'scene.weapon' && row.status === 'reverted') &&
    ['applied', 'dismissed', 'reverted'].includes(row.status));
  const originIndex = recipients.findIndex(([, session]) => session.id === originSessionId);
  if (originIndex > 0) recipients.unshift(...recipients.splice(originIndex, 1));
  for (const [socket, session] of recipients) {
    if (session.role !== 'gm' && session.identityStatus !== 'active') continue;
    const split = session.role !== 'gm' && (beforeState?.preferences?.worldV2?.sceneRouting || afterState?.preferences?.worldV2?.sceneRouting);
    if (split && audienceRoute(beforeState, session) !== audienceRoute(afterState, session)) {
      // One atomic handoff replaces the previous map and permissions.
      // A document diff here could contain delete paths naming the old group.
      const source = session.visionSourceTokenId;
      if (source) {
        // An assigned scout can travel with the player. A coincidentally
        // identical ID attached to a different actor is never that scout.
        const previous = resolveSceneContext(beforeState.preferences.worldV2, session).scene;
        const next = resolveSceneContext(afterState.preferences.worldV2, session).scene;
        const oldToken = previous.tokens.find(t => t.id === source);
        const newToken = next.tokens.find(t => t.id === source);
        if (!oldToken || !newToken || newToken.actorId !== oldToken.actorId || newToken.placement !== 'map'
          || !sessionControlsToken(session, source)) {
          session.visionSourceTokenId = null;
          sendSocket(socket, { type:'vision.source.ack', tokenId:null, revision, audienceRevision:session.audienceRevision });
        }
      }
      sendAudienceSnapshot(socket, session, 'scene.party');
      sendAccessSnapshot(socket);
      if (session.id === originSessionId) onOriginProjection?.(session.audienceProjection);
      continue;
    }
    const beforeProjection = session.audienceProjection || audienceStateFor(session, beforeState);
    // Movement uses the common projector directly. It already proves the
    // canonical predecessor and refreshes detection when the source moves;
    // a second Token scan here cannot add a viewer-specific guarantee.
    const incrementalProjection = pureMovement ? null : tryIncrementalAudienceProjection(
      session, beforeProjection, afterState, operations, results, beforeState,
    );
    const afterProjection = incrementalProjection || audienceStateFor(session, afterState, pureMovement || ordinaryStatus || fogRefresh ? {
      movementCache: { beforeState, previousProjection: beforeProjection,
        tokenIds: tokenIds || new Set() },
      // Status hooks can affect other Tokens or lights. Recheck every target's
      // perception; only private geometry rays and immutable policy inputs
      // with their exact canonical predecessor may be reused.
      // Reset/hide changes historical memory, so it also needs full fresh
      // target detection. Stable geometry rays and detached unchanged leaves
      // can retain their bounded per-recipient cache through that full pass.
      forceFreshDetection: !pureMovement,
    } : {});
    session.audienceProjection = afterProjection;
    const motion = documentBatch
      ? projectMotionForSession(results, beforeProjection, afterProjection, session)
      : [];
    const response = {
      type: documentBatch ? 'document.batch.committed' : 'world.operation.committed', operationId, baseRevision, revision, updatedAt,
      changes: fogOnly ? createFogDocumentChanges(beforeProjection, afterProjection, { fog,
        isCanonicalData: assertCanonicalWorldState.isImmutableData })
        : createDocumentChanges(beforeProjection, afterProjection, null, { motion, fog,
          collectionChanges: pureMovement && session.role === 'gm'
            && beforeProjection === beforeState && afterProjection === afterState
            ? canonicalMovementCollectionChanges(beforeState, afterState, assertCanonicalWorldState.isImmutableData)
            : projectionCollectionChanges(beforeProjection, afterProjection) }),
      ...(motion.length ? { motion } : {}),
      originSessionId,
      audienceRevision: session.audienceRevision,
    };
    sendSocket(socket, response);
    if (session.id === originSessionId) onOriginProjection?.(afterProjection);
    if (decisions.length && session.role !== 'gm') updatePlayerAttackReceipt(socket, session, afterProjection, decisions);
  }
  rememberResumeCommit({
    beforeState, afterState, operationId, baseRevision, revision, updatedAt,
    results, originSessionId, documentBatch, fog, patch: committedPatches.get(afterState),
    ...(backgroundFogOnly === true ? { backgroundFogOnly: true } : {}),
  });
}
function sendAudienceSnapshot(socket, session, reason = 'audience.changed') {
  session.audienceRevision += 1;
  const state = audienceStateFor(session);
  session.audienceProjection = state;
  return sendSocket(socket, {
    type: 'audience.snapshot',
    audienceRevision: session.audienceRevision,
    revision: world.revision,
    updatedAt: world.updatedAt,
    state,
    reason,
    audienceFingerprint: audienceFingerprint(session, world.state),
  });
}
function sessionPermissions(session) {
  if (session.role === 'gm') {
    return { worldWrite: true, worldReset: true, manageAccess: true, combatManage: true, actorOwnerIds: ['*'], actorObserverIds: ['*'], actorLimitedIds: ['*'], defaultActorId: null, placementGrants: { actorTypes: ['*'], actorIds: ['*'], markerKinds: ['*'] } };
  }
  const user = session.userId ? findUser(session.userId) : null;
  const ownerIds = user ? Object.entries(user.ownership).filter(([, level]) => level === OWNERSHIP.OWNER).map(([id]) => id) : [];
  const observerIds = user ? Object.entries(user.ownership).filter(([, level]) => level === OWNERSHIP.OBSERVER || level === OWNERSHIP.OWNER).map(([id]) => id) : [];
  const limitedIds = user ? Object.entries(user.ownership).filter(([, level]) => [OWNERSHIP.LIMITED, OWNERSHIP.OBSERVER, OWNERSHIP.OWNER].includes(level)).map(([id]) => id) : [];
  return {
    worldWrite: Boolean(user && !user.disabled && session.identityStatus === 'active'),
    worldReset: false,
    manageAccess: false,
    combatManage: false,
    actorOwnerIds: ownerIds,
    actorObserverIds: observerIds,
    actorLimitedIds: limitedIds,
    defaultActorId: user?.defaultActorId || null,
    placementGrants: user?.placementGrants || { actorTypes: [], actorIds: [], markerKinds: [] },
  };
}
function canonicalRecord(tokenId, scene) {
  const worldValue = world.state?.preferences?.worldV2;
  const token = scene?.tokens?.find(item => String(item?.id ?? '') === String(tokenId));
  const actor = token && worldValue?.actors?.find(item => String(item?.id ?? '') === String(token.actorId));
  return { world: worldValue, scene, token, actor };
}
function canonicalScene(sceneId) {
  const worldValue = world.state?.preferences?.worldV2;
  return worldValue?.scenes?.find(item => String(item?.id ?? '') === String(sceneId ?? '')) || null;
}
function sessionControlsToken(session, tokenId, scope = null) {
  const user = session.userId ? findUser(session.userId) : null;
  if (!world.state?.preferences?.worldV2 ||
      (session.role !== 'gm' && (session.identityStatus !== 'active' || !user || user.disabled))) return false;
  const { scene } = scope || resolveSceneContext(world.state.preferences.worldV2, session);
  const { token, actor } = canonicalRecord(tokenId, scene);
  return canPermission('token.control', {
    role: session.role,
    userId: session.userId,
    token,
    actor,
    actorAccess: user?.ownership?.[String(actor?.id || '')] || 'none',
    ownerActorAccess: user?.ownership?.[token?.ownerActorId] || 'none',
  });
}
function operationDenied(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}
function destructiveAreaAction(action) {
  return action?.terrain?.enabled && ['circle', 'cone', 'line', 'rect'].includes(action.targeting?.mode);
}
function sameSceneAudience(viewer, sceneId) {
  if (viewer.role !== 'gm' && viewer.identityStatus !== 'active') return false;
  return resolveSceneContext(world.state.preferences.worldV2, viewer).sceneId === sceneId;
}
// Both the desktop GM and the MCP GM must review the original stored patch. Recheck
// the requester's current control and scene at commit, including after reconnect.
function reviewActorEdit({ requestId, decision, note }, reviewer, now) {
  const deny = (code, msg) => { throw Object.assign(new Error(msg), { code }); };
  if (reviewer?.role !== 'gm') deny('actor_edit_review_gm_only', '只有 GM 可审批');
  if (!['approve', 'reject'].includes(decision)) deny('invalid_decision', '请批准或驳回申请');
  const pending = world.state.preferences?.chatSystem?.messages?.find(m =>
    m?.data?.kind === 'actor-edit-request' && m.data.requestId === requestId);
  if (!pending) deny('edit_request_not_found', '未找到角色卡修改申请');
  if (pending.data.status !== 'pending') deny('edit_request_already_finalized', '该申请已处理');
  const { sceneId, requester, tokenId, actorId, patch } = pending.data;
  const approving = decision === 'approve';
  if (approving && requester?.role === 'player') {
    const viewer = { role: 'player', identityStatus: 'active', userId: requester.id };
    const user = findUser(requester.id);
    if (!user || user.disabled || (sceneId && !sameSceneAudience(viewer, sceneId))
        || (tokenId ? !sessionControlsToken(viewer, tokenId) : user.ownership?.[actorId] !== OWNERSHIP.OWNER)) {
      deny('actor_edit_forbidden', '申请人的场景或角色权限已变化，请重新申请');
    }
  }
  const removal = patch && Object.hasOwn(patch,'statusRemoval');
  const edit = {sceneId,actorId,tokenId,patch};
  const state = !approving ? structuredClone(world.state) : removal
    ? planStatusRemoval(world.state,edit,{review:true,expected:pending.data.statusGuard,apply:true}).state
    : applyActorEditPatchToState(world.state, edit, { ruleset: serverRuleset }).state;
  const message = state.preferences.chatSystem.messages.find(m => m.id === pending.id);
  const status = approving ? 'approved' : 'rejected';
  Object.assign(message.data, { status, reviewedAt: now, reviewedBy: reviewer, ...(note ? { reviewNote: note } : {}) });
  message.text = `GM ${reviewer.name} 已${approving ? '批准' : '驳回'}【${message.data.actorName || '角色'}】的${removal ? '减益解除' : '角色卡修改'}申请`;
  return { state, operations: [{ type: 'actor.edit.review', payload: { requestId, decision } }],
    results: [{ action: 'actor.edit.review', sceneId, requestId, decision, status }] };
}

function explorationSourcesForScene(sceneId) {
  return [...sessions.values()].filter(viewer => viewer.visionSourceTokenId && sameSceneAudience(viewer, sceneId)
    && sessionControlsToken(viewer, viewer.visionSourceTokenId)).map(viewer => viewer.visionSourceTokenId);
}
// Legacy actions still use the active Scene. Give the reducer its own view
// and restore the GM's selection before validating or persisting its result.
function sceneOperationState(sceneId) {
  return sceneId === world.state.preferences.worldV2.activeSceneId ? world.state : stateForScene(world.state, sceneId);
}
function restoreSceneSelection(state) {
  const primary = world.state.preferences.worldV2.activeSceneId;
  if (state.preferences.worldV2.activeSceneId !== primary) activateStateScene(state, primary);
}
function reviewScene(session, message, recordedId) {
  const canonical = world.state.preferences.worldV2;
  const inUse = canonical.sceneRouting && (canonical.sceneRouting.homeSceneId === recordedId
    || canonical.sceneRouting.groups.some(group => group.sceneId === recordedId));
  if (session.role === 'gm' && inUse) return resolveSceneContext(canonical, session, { sceneId: recordedId });
  const scope = resolveSceneContext(canonical, session, { sceneId: message.sceneId, activeOnly: true });
  assertCurrentScene(scope, recordedId);
  return scope;
}
function authorizeOperations(session, operations, scope) {
  if (worldTransitionPending || shuttingDown) operationDenied('world_transition_pending', 'World 正在切换，请等待重新连接');
  if (operations.some(operation => operation.type === 'scene.fog.explore')) {
    operationDenied('fog_explore_server_only', 'Fog exploration is derived from the authoritative vision source');
  }
  const shapesByScene = new Map();
  for (const operation of operations) {
    if (operation.type === 'scene.party') {
      if (session.role !== 'gm') operationDenied('scene_party_gm_only', '仅 GM 可调度分队');
      validatePartyRequest(operation.payload);
    }
    if (session.role !== 'gm' && operation.type !== 'scene.activate') {
      // Check every operation, including actor and token permissions, before
      // consulting any map. Token IDs can be reused in different scenes.
      const explicitScene = operation.type.startsWith('token.affiliation.') || operation.type === 'token.create'
        || ['marker.upsert', 'marker.move', 'marker.delete'].includes(operation.type);
      assertCurrentScene(scope, operation.payload?.sceneId, explicitScene);
    }
    if (!operation.type.startsWith('scene.occlusion')
      && !(operation.type === 'scene.featureState.patch' && operation.payload?.patch?.vision !== undefined)) continue;
    const sceneId = String(operation.payload?.sceneId || scope.sceneId);
    const scene = canonicalScene(sceneId);
    const map = visionMapForScene(scene);
    let shapes = shapesByScene.get(sceneId);
    if (!shapes) {
      shapes = new Map([...(map?.occlusionShapes || []), ...(scene?.occlusionShapes || [])].map(shape => [String(shape.id), shape]));
      shapesByScene.set(sceneId, shapes);
    }
    if (operation.type === 'scene.occlusionShape.upsert' && operation.payload?.shape) {
      shapes.set(String(operation.payload.shape.id), operation.payload.shape);
    }
    if (operation.type === 'scene.occlusionShape.delete') shapes.delete(String(operation.payload?.shapeId || ''));
    if (operation.type === 'scene.occlusion.configure') {
      shapes = new Map([...(map?.occlusionShapes || []), ...(operation.payload?.configuration?.occlusionShapes || [])]
        .map(shape => [String(shape.id), shape]));
      shapesByScene.set(sceneId, shapes);
    }
    if (operation.type !== 'scene.featureState.patch' || operation.payload?.patch?.vision === undefined) continue;
    const featureId = String(operation.payload.featureId || '');
    const known = (map?.features || []).some(feature => String(feature.id) === featureId)
      || [...shapes.values()].some(shape => String(shape.featureId || shape.id) === featureId);
    if (!known) operationDenied('invalid_reference', 'Vision override references a missing Feature or occlusion shape');
  }
  if (session.role === 'gm') return operations;
  const user = findUser(session.userId);
  if (!user || user.disabled) operationDenied('identity_required', '需要有效玩家身份');
  const combat = (scope.sceneId === world.state.preferences.worldV2.activeSceneId
    ? world.state.preferences : scope.scene).combatSystem?.combat;
  const grants = user.placementGrants || { actorTypes: [], actorIds: [], markerKinds: [] };
  const userPartyId = (() => {
    const actors = world.state?.preferences?.worldV2?.actors || [];
    const preferred = actors.find(actor => String(actor.id) === String(user?.defaultActorId || ''));
    if (['pc', 'summon'].includes(String(preferred?.type || '')) && preferred?.partyId) return String(preferred.partyId);
    return String(actors.find(actor => ['pc', 'summon'].includes(String(actor?.type || ''))
      && user?.ownership?.[String(actor.id)] === OWNERSHIP.OWNER && actor.partyId)?.partyId || '') || null;
  })();
  const hudRuntimeTypes = new Set([...HUD_OPERATIONS, 'item.consume', 'item.use', 'resource.customDelta']);
  const playerRuntimeTypes = new Set([
    ...hudRuntimeTypes,
    'health.set-mode', 'health.runtime', 'health.damage', 'health.healing',
    'variant.set', 'variant.cycle', 'resource.set-current', 'resource.step',
    'resource.set-max', 'resource.add-custom', 'resource.remove-custom',
    'spellSlot.set-current', 'spellSlot.step', 'rest.short', 'rest.long',
    'casting.learn', 'casting.prepare', 'casting.unprepare',
    'attribute.set-adjustment', 'bad-status.set-current',
  ]);
  const authorizeStatusTarget = target => {
    const targetScope = String(target?.scope || '');
    const targetId = String(target?.targetId ?? target?.id ?? '').trim();
    if ((targetScope === 'token' || targetScope === 'syntheticActor') && sessionControlsToken(session, targetId, scope)) return;
    if (targetScope === 'actor') {
      const actor = world.state?.preferences?.worldV2?.actors?.find(item => String(item?.id ?? '') === targetId);
      if (actor?.type === 'pc' && user?.ownership?.[targetId] === OWNERSHIP.OWNER) return;
    }
    operationDenied('status_target_not_controlled', 'Status target is not controlled by this Player');
  };
  const authorizeStatusEdit = (type,item) => {
    authorizeStatusTarget(item?.target || item);
    // Only manual player edits enter here. Spell resolution, turn expiry
    // and a GM's approval use their own authoritative operations.
    if (type === 'status.apply') {
      // Manual effects get their provenance and identity from this session.
      delete item.source;
      delete item.instanceId;
      return;
    }
    const id = String(item.statusId ?? item.definitionId ?? '').trim();
    const definition = world.state.preferences.worldV2.statusDefinitions?.find(d=>d.id===id);
    if (protectedStatus(definition)) operationDenied('status_removal_requires_gm','请从状态页申请解除减益，由 GM 审批');
  };
  const authorizeMovedToken = (tokenId, denial = 'token_not_controlled') => {
    if (!tokenId) operationDenied('token_target_required', 'Player Token movement requires tokenId');
    if (!sessionControlsToken(session, tokenId, scope)) operationDenied(denial, 'Token is not controlled by this Player');
    if (combat?.state === 'active' && Array.isArray(combat.combatants) && combat.combatants.length) {
      const current = combat.combatants[Math.max(0, Math.min(combat.combatants.length - 1, Number(combat.turnIndex) || 0))];
      if (String(current?.tokenId || '') !== String(tokenId)) operationDenied('combat_turn_locked', 'Only the active Combat Token may act');
    }
  };
  return operations.map(operation => {
    const value = structuredClone(operation);
    const payload = value.payload || {};
    if (value.type === 'scene.reaction') {
      if (operations.length !== 1 || payload.sceneId !== scope.sceneId ||
          !sessionControlsToken(session, payload.tokenId, scope))
        operationDenied('reaction_forbidden', '只能回应当前场景内自己控制的角色');
      return value;
    }
    if (value.type === 'scene.freeAction') {
      if (operations.length !== 1 || payload.sceneId !== scope.sceneId || (payload.action !== 'withdraw' &&
          (payload.action !== 'request' || !sessionControlsToken(session,payload.tokenId,scope))))
        operationDenied('free_action_forbidden','只能为当前场景受控角色申请行动');
      return value;
    }
    if (value.type === 'scene.groupCheck') operationDenied('group_check_gm_only', '仅 GM 可发起团检');
    if (value.type === 'scene.weapon' && (payload.action !== 'resolve' || (payload.fullAttack !== true && !payload.followMode)))
      operationDenied('weapon_gm_only', '玩家只能从已学武器发起连击');
    if (value.type === 'scene.spell.undo') operationDenied('action_undo_gm_only', '仅 GM 可撤回法术');
    if (value.type === 'scene.spell.cast' || value.type === 'scene.ability' || value.type === 'scene.weapon') {
      if (value.type === 'scene.ability' && payload.action !== 'resolve') operationDenied('action_undo_gm_only', '仅 GM 可撤回主动卡');
      if (operations.length !== 1) operationDenied('spell_batch_forbidden', '请单独提交施法操作');
      authorizeMovedToken(String(payload.casterTokenId || ''), 'action_caster_forbidden');
      if (payload.terrainEnabled || payload.areaId) operationDenied('spell_gm_only', '仅 GM 可使用保存的范围或破坏地形');
      return value;
    }
    if (value.type === 'token.reposition') operationDenied('token_reposition_gm_only', 'Only the GM can reposition Tokens');
    if (value.type === 'token.undoMove') {
      const receipt = movementHistory.latest(session.role, session.userId, session.id);
      if (!receipt || receipt.moveId !== payload.moveId || receipt.tokenId !== payload.tokenId
        || receipt.sceneId !== payload.sceneId) operationDenied('movement_undo_stale', '该移动已失效');
      receipt.tokenIds.forEach(id => authorizeMovedToken(id));
      return value;
    }
    if (value.type === 'token.slabDrop') {
      authorizeMovedToken(String(payload.tokenId || ''), 'portal_permission_denied');
      return value;
    }
    if (value.type === 'token.move') {
      const tokenId = String(payload.tokenId || '');
      authorizeMovedToken(tokenId);
      return value;
    }
    if (value.type === 'token.movePath') {
      const tokenIds = [...new Set((Array.isArray(payload.tokenIds) ? payload.tokenIds : []).map(String).filter(Boolean))];
      if (!tokenIds.length || tokenIds.length > 64 || !tokenIds.includes(String(payload.tokenId || ''))) {
        operationDenied('token_target_required', 'Token path movement requires 1-64 controlled Tokens including the leader');
      }
      tokenIds.forEach(id => authorizeMovedToken(id));
      return value;
    }
    if (value.type === 'actor.runtime.perform') {
      const runtimeType = String(payload.operation?.type || '');
      if (!playerRuntimeTypes.has(runtimeType)) operationDenied('actor_runtime_operation_forbidden', 'This Actor runtime operation is restricted to the GM');
      const tokenId = String(payload.tokenId || '');
      const actorId = String(payload.actorId || '');
      if (hudRuntimeTypes.has(runtimeType)) {
        const op = payload.operation;
        // A sheet may address an owned PC out of combat. In combat require
        // the actual Token so that the active-turn check below cannot be skipped.
        if (!tokenId && combat?.state === 'active') {
          operationDenied('token_target_required', 'Combat actions require a controlled Token');
        }
        const validId = id => typeof id === 'string' && id.trim().length && id.length <= 200;
        const validMacro = macro => macro === null || (
          macro && ['roll', 'chat', 'resource'].includes(macro.type)
          && Object.entries(macro).every(([key, item]) => key === 'delta'
            ? Number.isSafeInteger(item)
            : ['type', 'id', 'label', 'icon', 'tone', 'payload', 'resourceId', 'note'].includes(key)
              && typeof item === 'string' && item.length <= 2048)
        );
        if ((runtimeType === 'hud.setPins' && (!Array.isArray(op.pins) || op.pins.length > HUD_PIN_LIMIT || !op.pins.every(validId)))
          || (['hud.slot','hud.bars'].includes(runtimeType) && !validHudLayoutOperation(op))
          || (runtimeType === 'hud.setMacros' && (!Array.isArray(op.macros) || op.macros.length > HUD_MACRO_LIMIT || !op.macros.every(validMacro)))
          || (runtimeType === 'item.consume' && (!validId(op.itemId) || !Number.isSafeInteger(op.amount) || op.amount < 1))
          || (runtimeType === 'item.use' && !validId(op.itemId))
          || (runtimeType === 'resource.customDelta' && (!validId(op.resourceId) || !Number.isSafeInteger(op.amount)))) {
          operationDenied('invalid_hud_operation', 'Invalid shortcut or resource update');
        }
      }
      if (tokenId) {
        authorizeMovedToken(tokenId);
        return value;
      }
      const actor = world.state?.preferences?.worldV2?.actors?.find(item => String(item?.id ?? '') === actorId);
      if (!actorId || actor?.type !== 'pc' || user?.ownership?.[actorId] !== OWNERSHIP.OWNER) {
        operationDenied(['monster', 'npc', 'summon'].includes(String(actor?.type)) ? 'instance_target_required' : 'actor_not_owned', 'Player runtime operations require an owned PC or controlled Token instance');
      }
      return value;
    }
    if (value.type === 'actor.action.upsert' || value.type === 'actor.action.remove') {
      if (isManagedCardAction(String(payload.action?.id ?? payload.actionId ?? '').trim())) {
        operationDenied('card_edit_required', '请通过角色规则卡编辑或删除该技能');
      }
      if (value.type === 'actor.action.upsert' && destructiveAreaAction(validateActionDefinition(payload.action).action))
        operationDenied('action_terrain_forbidden', '请由 GM 先为此动作启用地形破坏');
      const tokenId = String(payload.tokenId || '');
      const actorId = String(payload.actorId || '');
      if (tokenId) {
        if (!sessionControlsToken(session, tokenId, scope)) {
          operationDenied('token_not_controlled', 'Token is not controlled by this Player');
        }
        return value;
      }
      const actor = world.state?.preferences?.worldV2?.actors?.find(item => String(item?.id ?? '') === actorId);
      if (!actorId || actor?.type !== 'pc' || user?.ownership?.[actorId] !== OWNERSHIP.OWNER) {
        operationDenied(['monster', 'npc', 'summon'].includes(String(actor?.type)) ? 'instance_target_required' : 'actor_not_owned', 'Editing custom actions requires an owned PC or controlled Token instance');
      }
      return value;
    }
    if (value.type === 'actor.itemLight') {
      const actor = world.state.preferences.worldV2.actors.find(a => a.id === payload.actorId);
      if (actor?.type !== 'pc' || user?.ownership?.[actor.id] !== OWNERSHIP.OWNER) operationDenied('actor_not_owned', 'Only owned PC items may be lit');
      return value;
    }
    if (value.type.startsWith('token.affiliation.')) {
      const spawn = value.type === 'token.affiliation.spawn';
      const targetId = String(spawn ? payload.ownerTokenId : payload.tokenId);
      const { token, actor } = canonicalRecord(targetId, scope.scene);
      if (!token || !sessionControlsToken(session, targetId, scope)
        || (spawn ? actor?.type !== 'pc' || user?.ownership?.[actor.id] !== OWNERSHIP.OWNER
          : !token.affiliationType)) {
        operationDenied('token_not_controlled', 'Affiliation is not controlled by this Player');
      }
      return value;
    }
    if (value.type === 'token.create') {
      if (payload.token?.affiliationType || payload.token?.ownerActorId || payload.token?.controllerPlayerId) {
        operationDenied('invalid_affiliation', 'Use the affiliation placement operation');
      }
      if (!payload.token || typeof payload.token !== 'object' || Array.isArray(payload.token)) {
        operationDenied('invalid_token_payload', 'token.create requires a Token object');
      }
      const actorId = String(payload.token.actorId || '');
      const actor = world.state?.preferences?.worldV2?.actors?.find(item => String(item?.id ?? '') === actorId);
      if (!canPlaceActorTemplate(actor, grants)) {
        operationDenied('token_placement_forbidden', 'Actor template placement is not granted');
      }
      if (['monster', 'npc', 'summon'].includes(String(actor.type))) {
        payload.token.actorLink = false;
        delete payload.token.actorDelta;
      }
      payload.token.controllerUserIds = [session.userId];
      payload.token.visibility = {
        mode: actor.type === 'pc' ? (actor.partyId ? 'party' : 'public')
          : actor.type === 'summon' && actor.partyId ? 'party' : 'users',
        userIds: actor.type === 'pc' || (actor.type === 'summon' && actor.partyId) ? [] : [session.userId],
      };
      payload.token.vision = {
        enabled: true,
        preciseRangeOverrideMeters: null,
        vagueRangeOverrideMeters: null,
        overrideUserIds: [],
      };
      return value;
    }
    if (value.type === 'marker.upsert') {
      const kind = String(payload.marker?.kind || 'note');
      if (!grants.markerKinds?.includes(kind)) operationDenied('marker_placement_forbidden', 'Marker placement is not granted');
      const scene = scope.scene;
      if (scene?.markers?.some(item => String(item?.id ?? '') === String(payload.marker?.id || ''))) {
        operationDenied('marker_exists', 'Players cannot replace an existing Marker');
      }
      payload.marker.controllerUserIds = [session.userId];
      const requestedVisibility = String(payload.marker.visibility?.mode || 'public');
      const mode = kind === 'trap' ? 'users' : requestedVisibility === 'party' && userPartyId ? 'party' : 'public';
      payload.marker.visibility = { mode, userIds: mode === 'users' ? [session.userId] : [] };
      payload.marker.partyId = mode === 'party' ? userPartyId : null;
      return value;
    }
    if (value.type === 'marker.move' || value.type === 'marker.delete') {
      const scene = scope.scene;
      const marker = scene?.markers?.find(item => String(item?.id ?? '') === String(payload.markerId || ''));
      if (!marker?.controllerUserIds?.includes(session.userId)) operationDenied('marker_not_controlled', 'Marker is not controlled by this Player');
      return value;
    }
    if (value.type === 'token.access.patch') {
      const record = canonicalRecord(payload.tokenId, scope.scene);
      const keys = Object.keys(payload.patch || {});
      const visionOnly = keys.length === 1 && keys[0] === 'vision';
      if (!visionOnly || !record.token?.vision?.overrideUserIds?.includes(session.userId)) {
        operationDenied('token_access_gm_only', 'Only the GM can modify Token control or visibility');
      }
      const visionKeys = Object.keys(payload.patch.vision || {});
      if (visionKeys.some(key => !['preciseRangeOverrideMeters', 'vagueRangeOverrideMeters'].includes(key))) {
        operationDenied('vision_override_forbidden', 'Player may only modify the granted vision range override');
      }
      return value;
    }
    if (value.type === 'actor.metadata.update') {
      const current = world.state?.preferences?.worldV2?.actors?.find(item => String(item.id) === String(payload.actorId));
      if (!current || current.type !== 'pc' || user?.ownership?.[current.id] !== OWNERSHIP.OWNER) operationDenied('actor_not_owned', 'Only an owned PC template may be edited');
      if (Object.keys(payload.changes || {}).some(key => key !== 'name')) operationDenied('actor_classification_gm_only', 'Only the GM can change Actor classification or party');
      return value;
    }
    if (value.type === 'scene.door.use' || value.type === 'window.traverse' || value.type === 'scene.window.shutter') {
      const tokenId = String(payload.tokenId || '');
      authorizeMovedToken(tokenId);
      return value;
    }
    if (value.type === 'light.place') {
      const rawLight = payload.light && typeof payload.light === 'object' ? payload.light : payload;
      value.payload = {
        ...payload,
        sceneId: scope.sceneId,
        light: { ...rawLight, ownerId: session.userId, createdByRole: 'player' },
      };
      return value;
    }
    if (value.type === 'light.move' || value.type === 'light.update' || value.type === 'light.remove') {
      const ids = value.type !== 'light.move' && Array.isArray(payload.lightIds) && payload.lightIds.length
        ? payload.lightIds.map(String)
        : (payload.lightId ? [String(payload.lightId)] : []);
      if (!ids.length) operationDenied('invalid_light', 'Light ID is required');
      for (const id of ids) {
        const light = (scope.scene.lights || []).find(l => String(l.id) === id);
        if (!light) operationDenied('light_not_found', `Light not found: ${id}`);
        if (light.createdByRole !== 'player' || String(light.ownerId || '') !== String(session.userId || '')) {
          operationDenied('light_not_owned', 'Players may only modify their own lights');
        }
        if (value.type === 'light.update' && light.state === 'destroyed') {
          const patch = payload.patch || payload;
          if (patch.repair === true || (patch.state && patch.state !== 'destroyed')) {
            operationDenied('light_destroyed', 'Only the GM can repair or relight a destroyed light');
          }
        }
      }
      return value;
    }
    if (value.type === 'actor.upsert') {
      const actorId = String(payload.actor?.id || '');
      const current = world.state?.preferences?.worldV2?.actors?.find(item => String(item?.id ?? '') === actorId);
      if (!current || current.type !== 'pc' || user?.ownership?.[actorId] !== OWNERSHIP.OWNER) {
        operationDenied('actor_not_owned', 'Only an owned PC template may be edited');
      }
      if (payload.actor.type !== current.type || payload.actor.partyId !== current.partyId) {
        operationDenied('actor_classification_gm_only', 'Only the GM can change Actor classification or party');
      }
      if (JSON.stringify(payload.actor.publicProfile ?? null) !== JSON.stringify(current.publicProfile ?? null)) {
        operationDenied('actor_public_profile_gm_only', 'Only the GM can edit the public Actor profile');
      }
      if (JSON.stringify(payload.actor.organization ?? null) !== JSON.stringify(current.organization ?? null)) {
        operationDenied('actor_organization_gm_only', 'Only the GM can organize templates');
      }
      if (serverRuleset.combat?.castingSnapshot) {
        const castingState = actor => {
          const system = serverRuleset.actor.normalizeSystem(actor?.system);
          return JSON.stringify(serverRuleset.combat.castingSnapshot(system));
        };
        if (castingState(payload.actor) !== castingState(current)) {
          operationDenied('actor_casting_gm_only', '请通过角色卡施法操作调整法术位，职业迁移由 GM 确认');
        }
      }
      return value;
    }
    if (value.type === 'chat.append') {
      const text = String(payload.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 4_000);
      if (!text) operationDenied('invalid_chat', 'Chat text cannot be empty');
      if (payload.event !== undefined && String(payload.event) !== 'chat') {
        operationDenied('chat_type_forbidden', 'Players may submit ordinary chat text only');
      }
      if (payload.sender !== undefined || payload.id !== undefined || payload.createdAt !== undefined || payload.data !== undefined) {
        operationDenied('chat_payload_forbidden', 'Chat identity, timestamp, and protected data are server-owned');
      }
      value.payload = { text };
      for (const key of ['channel', 'groupId', 'sceneId']) if (payload[key] !== undefined) value.payload[key] = payload[key];
      return value;
    }
    if (value.type.startsWith('journal.')) {
      operationDenied('journal_gm_only', 'Only the GM can edit Journal pages');
    }
    if (value.type.startsWith('status.') && !value.type.startsWith('status.definition.')) {
      if (value.type === 'status.batch') {
        delete payload.source;
        for (const item of Array.isArray(payload.operations) ? payload.operations : []) {
          authorizeStatusEdit(item?.type,item);
        }
      } else authorizeStatusEdit(value.type,payload);
      return value;
    }
    operationDenied(`${value.type.replaceAll('.', '_')}_gm_only`, `Only the GM can perform ${value.type}`);
  });
}
function visionMapForScene(scene) {
  const registered = mapForScene(scene);
  if (registered || !scene) return registered;
  throw Object.assign(new Error('Scene requires an installed MapPackage'), { code: 'map_package_not_found' });
}
function explorationContextFor(state, sceneId) {
  const scene = canonicalWorldScene(state, sceneId);
  const map = visionMapForScene(scene);
  if (!scene || !map) throw Object.assign(new Error('Exploration Scene map is unavailable'), { code: 'map_package_not_found' });
  return sceneExplorationContext(map, scene);
}
function queueSourceCircle(metadata, state, vision, id, revision) {
  if (!vision?.partyId) return metadata;
  return enqueueExploration(metadata, explorationContextFor(state, vision.sceneId), {
    id, createdRevision: revision, sceneId: vision.sceneId, partyId: vision.partyId, tokenId: vision.tokenId,
    vagueRangeMeters: vision.vagueRangeMeters, senses: vision.senses,
    path: [{ x: vision.x, y: vision.y, elevationMeters: vision.elevationMeters }],
  });
}
function explorationAfterOperations(events, operationId, revision) {
  let metadata = world.exploration;
  let sequence = 0;
  for (const event of events) {
    if (event.type === 'cancel') metadata = invalidateExploration(metadata, event.sceneId, event.partyId);
    else metadata = enqueueExploration(metadata, event.context, {
      id: `${operationId}:${sequence++}`, createdRevision: revision, sceneId: event.sceneId,
      partyId: event.partyId, tokenId: event.tokenId, vagueRangeMeters: event.vision.vagueRangeMeters,
      senses: event.vision.senses, path: event.path,
    });
  }
  return metadata;
}
function accessSnapshotFor(session) {
  const gm = session.role === 'gm';
  const projection = session.audienceProjection || audienceStateFor(session);
  session.audienceProjection ||= projection;
  const users = access.users.map(user => {
    const online = onlineForUser(user.id);
    if (canReadUserBindings(session, user.id)) return { ...publicUser(user), online };
    // Offline accounts can still own private actors or have template grants.
    return { id: user.id, name: user.name, role: user.role, disabled: user.disabled === true, online };
  });
  return {
    type: 'access.snapshot',
    revision: Math.max(0, Number(access.revision) || 0),
    canManage: gm,
    selfUserId: session.userId || null,
    users,
    pending: gm ? [...sessions.values()].filter(item => item.role === 'player' && item.identityStatus === 'pending').map(publicSession) : [],
    actors: actorCatalogFromWorld(projection),
  };
}
function sendAccessSnapshot(socket) {
  const session = sessions.get(socket);
  if (session) sendSocket(socket, accessSnapshotFor(session));
}
function broadcastAccessSnapshots() {
  for (const socket of sessions.keys()) sendAccessSnapshot(socket);
}
function multiplayerInfo() {
  return {
    enabled: true,
    identityMode: 'user-ownership',
    storageMode: 'portable-map-root',
    worldId: WORLD_ID,
    revision: world.revision,
    clients: sessions.size,
    users: access.users.length,
    publicMode: false,
    publicUrl: null,
    joinCodeRequired: Boolean(PLAYER_JOIN_CODE),
    playerWriteEnabled: true,
    operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
    capabilities: { occlusion: 1, movementRevision: 1 },
    statusSchema: STATUS_SCHEMA_VERSION,
    accessSchema: ACCESS_SCHEMA_VERSION,
  };
}

function worldBootstrapInfo() {
  const rawWorld = world.state?.preferences?.worldV2;
  if (!world.state) return { initialized: false, kind: 'empty', schemaVersion: null, worldId: WORLD_ID, name: null, activeSceneId: null, mapPackage: null, ruleset: null };
  if (!rawWorld || typeof rawWorld !== 'object' || Array.isArray(rawWorld)) {
    return { initialized: true, kind: 'legacy', schemaVersion: null, worldId: WORLD_ID, name: null, activeSceneId: null, mapPackage: null, ruleset: null };
  }
  const scenes = Array.isArray(rawWorld.scenes) ? rawWorld.scenes : [];
  const activeScene = scenes.find(scene => String(scene?.id || '') === String(rawWorld.activeSceneId || '')) || scenes[0] || null;
  return {
    initialized: true,
    kind: 'world-v2',
    schemaVersion: Number(rawWorld.schemaVersion) || null,
    worldId: String(rawWorld.id || WORLD_ID),
    name: String(rawWorld.name || ''),
    activeSceneId: activeScene?.id ? String(activeScene.id) : null,
    mapPackage: activeScene?.mapPackage?.id ? {
      id: String(activeScene.mapPackage.id),
      version: String(activeScene.mapPackage.version || ''),
    } : null,
    ruleset: {
      id: String(rawWorld.ruleset?.id || ''),
      version: String(rawWorld.ruleset?.version || ''),
      ...(serverRuleset.metadata?.packageFingerprint && { fingerprint: serverRuleset.metadata.packageFingerprint }),
    },
  };
}
function sendWelcome(socket, session, { includeWorld = true, pendingApproval = false } = {}) {
  session.contentToken ||= randomBytes(32).toString('hex');
  const fingerprint = audienceFingerprint(session, world.state);
  const resumed = includeWorld
    ? resumableCommits(session, session.resumeRevision, session.resumeAudienceFingerprint)
    : null;
  const resumeAccepted = Array.isArray(resumed);
  const projectedState = includeWorld && !resumeAccepted ? audienceStateFor(session) : null;
  session.audienceProjection = projectedState || null;
  sendSocket(socket, {
    type: 'welcome',
    capabilities: { occlusion: 1, sizeProfileVersion: 2, movementRevision: 1 },
    contentToken: session.identityStatus === 'active' ? session.contentToken : null,
    operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
    statusSchema: STATUS_SCHEMA_VERSION,
    accessSchema: ACCESS_SCHEMA_VERSION,
    session: publicSession(session),
    identity: { status: session.identityStatus, user: session.userId ? publicUser(findUser(session.userId)) : null, pendingApproval },
    world: { revision: world.revision, updatedAt: world.updatedAt, state: projectedState },
    resumeAccepted,
    audienceFingerprint: fingerprint,
    audienceRevision: session.audienceRevision,
    permissions: sessionPermissions(session),
    server: multiplayerInfo(),
  });
  if (resumeAccepted) {
    for (const response of resumed) sendSocket(socket, response);
    sendSocket(socket, {
      type: 'resume.complete',
      revision: world.revision,
      audienceRevision: session.audienceRevision,
      audienceFingerprint: fingerprint,
    });
  }
}
function refreshOnlineUser(userId) {
  const user = findUser(userId);
  for (const [socket, session] of sessions) {
    if (session.userId !== userId) continue;
    if (!user || user.disabled) {
      sendSocket(socket, { type: 'error', code: 'identity_disabled', message: '该 Player 身份已被 GM 禁用或删除' });
      closeSocket(socket, 1008, 'identity disabled');
      continue;
    }
    session.name = user.name;
    sendSocket(socket, { type: 'permissions.update', user: publicUser(user), permissions: sessionPermissions(session) });
    sendAudienceSnapshot(socket, session, 'access.permissions.updated');
  }
}

function contentSession(req) {
  if (req.headers.origin && !requestHasSameOrigin(req)) return null;
  const match = /^Bearer ([a-f0-9]{64})$/.exec(String(req.headers.authorization || ''));
  if (!match) return null;
  for (const session of sessions.values()) {
    if (session.contentToken !== match[1] || session.identityStatus !== 'active') continue;
    if (session.role === 'gm' || (findUser(session.userId) && !findUser(session.userId).disabled)) return session;
  }
  return null;
}

const contentStorage = createContentStorage({
  directory: path.join(STORAGE.uploadsDir, 'content'),
  getState: () => world.state,
  getProjection: session => audienceStateFor(session),
  retainedReference: async reference => await hasRetainedContentReference(STORAGE, reference) || (MANAGED && await managedWorlds.retainsContent(reference)),
  authenticate:contentSession,
  serialize(task) {
    worldCheckpoint.noteActivity();
    const pending = messageChain.then(() => {
      if (storageBlocked) throw new Error('storage_recovery_required');
      if (worldTransitionPending || shuttingDown) throw Object.assign(new Error('world_transition_pending'), { code: 'world_transition_pending' });
      return task();
    });
    messageChain = pending.catch(() => {});
    return pending;
  },
});

function managerAuthenticated(req, desktopOnly = false) {
  if (req.headers.origin && !requestHasSameOrigin(req)) return false;
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const cookie = String(req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('rpgmap_manager='));
  const supplied = String(req.headers['x-rpgmap-manager'] || cookie?.slice('rpgmap_manager='.length) || '');
  if (local && MANAGER_SECRET && supplied === MANAGER_SECRET) return true;
  if (desktopOnly) return false;
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(String(req.headers.authorization || ''));
  return Boolean(bearer && [...sessions.values()].some(session => session.contentToken === bearer[1]
    && session.role === 'gm' && session.identityStatus === 'active'));
}

function localOrGmAuthenticated(req) {
  if (managerAuthenticated(req)) return { role: 'gm', userId: 'gm' };
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
  if (local && (!req.headers.origin || requestHasSameOrigin(req))) {
    return { role: 'gm', userId: 'local-host' };
  }
  return null;
}

const dicePackStore = createDicePackStore({
  directory: resolveDefaultDicePacksDir(process.env),
  authenticate: localOrGmAuthenticated,
  readBody: (req, limit) => requestBody(req, limit),
});

const iconPackStore = createIconPackStore({
  directory: resolveDefaultIconPacksDir(process.env),
  activeConfigFile: path.join(MANAGEMENT_ROOT, 'config', 'icon-packs-active.json'),
  bundledDir: process.env.RPGMAP_BUNDLED_ICONS_DIR || '',
  bundledStateFile: path.join(MANAGEMENT_ROOT, 'config', 'bundled-icons.json'),
  authenticate: localOrGmAuthenticated,
  readBody: (req, limit) => requestBody(req, limit),
});
await iconPackStore.initialize();

const auraPackStore = createAuraPackStore({
  directory: resolveDefaultAuraPacksDir(process.env),
});
await auraPackStore.initialize();

const audioPackStore = createAudioPackStore({
  directory: resolveDefaultAudioPacksDir(process.env),
});
await audioPackStore.initialize();

const smtcBridge = createSmtcBridge();

function isManagedCardAction(id) {
  return serverRuleset?.actor?.ruleCards?.pack && (id.startsWith('rc-') || serverRuleset.combat?.grantedAction?.(id));
}

function createRoomCollections(ruleset) {
  const compendiumStore = createCompendiumStore({
    ruleset, packages: rulePackages,
    userDir: resolveDefaultCompendiumsDir(process.env),
    builtinDir: resolveDefaultBuiltinCompendiumsDir(process.env),
    getActiveRulesetId: () => world?.state?.preferences?.worldV2?.ruleset?.id || ruleset?.id || '',
    authenticate(req) {
      if (worldTransitionPending || shuttingDown || roomContent.compendiumStore !== compendiumStore) return null;
      // A connected player must not inherit a local GM cookie or loopback access.
      if (req.headers.authorization) return contentSession(req);
      if (MANAGED) return managerAuthenticated(req,true) ? {role:'gm'} : null;
      return localOrGmAuthenticated(req);
    },
    readBody: (req, limit) => requestBody(req, limit),
  });

  const cardStore = new RuleCardStore({
    builtin:builtinCardProvider(compendiumStore.store),
    root:path.join(compendiumStore.store.userDir,'.cards'),
    packages:rulePackages,
    references:id => managedWorlds.cardReferences({ruleset:id,activeSnapshot:world,strict:true}),
  });
  return {compendiumStore,cardStore};
}

// A management import can target a different rule than the running world.
// Use a detached store for the incoming package. Do not activate that rule
// or switch the live room's catalogue, even when validation fails.
async function validateImportedCards(rule,snapshot) {
  if (rule === serverRuleset) return roomContent.cardStore.validateWorld(rule,snapshot);
  const {cardStore,compendiumStore} = createRoomCollections(rule);
  if (!rule.metadata?.resources?.cardDirectory && rule.catalogue?.cardPacks) {
    await registerRoomIndexes(rule,compendiumStore.store);
  }
  return cardStore.validateWorld(rule,snapshot);
}

async function registerRoomIndexes(ruleset,store) {
  if (ruleset?.catalogue?.registerSpells) {
    ruleset.catalogue.registerSpells(await store.spellIndexFor(ruleset.id));
    ruleset.catalogue.registerActions?.(await store.actionIndexFor(ruleset.id));
  }
}

async function prepareRoomContent(ruleset) {
  const {compendiumStore,cardStore} = createRoomCollections(ruleset);
  const handleRuleCards = createRuleCardEndpoint({
    store:cardStore, readBody:requestBody,
    getRuleset:() => !worldTransitionPending && roomContent.cardStore === cardStore ? ruleset : null,
    transaction:run => managementTransaction(() => {
      if (worldTransitionPending || roomContent.cardStore !== cardStore) {
        throw Object.assign(new Error('当前世界已变化，请重新打开合集'), {code:'document_field_conflict'});
      }
      return run();
    }),
    authenticate:req => contentSession(req) || (!req.headers.authorization && managerAuthenticated(req,true) ? {role:'gm'} : null),
  });

  await registerRoomIndexes(ruleset,compendiumStore.store);
  return { compendiumStore, cardStore, handleRuleCards };
}

let roomContent = await prepareRoomContent(serverRuleset);

async function requestBody(req, limit = 256 * 1024 * 1024) {
  if (Number(req.headers['content-length']) > limit) throw Object.assign(new Error('request_too_large'), { code: 'request_too_large' });
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('request_too_large'), { code: 'request_too_large' });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// In the desktop layout the server and mcp directories are siblings.
// The absolute path is only exposed through the authenticated manager API.
const mcpStdioPath = ['../mcp/src/stdio.mjs', '../../mcp/src/stdio.mjs']
  .map(file => path.resolve(ROOT, file)).find(file => existsSync(file));

function managementConnection() {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : PORT;
  const hash = new URLSearchParams({ 'rpgmap-host': '1', gmSecret: GM_SECRET });
  const localUrl = `http://127.0.0.1:${port}/#${hash}`;
  return { localUrl, hostUrl: localUrl, port, lanUrls: listNetworkUrls(port), joinCode: PLAYER_JOIN_CODE,
    mcpUrl: `http://127.0.0.1:${port}/mcp`, mcpEnabled: MCP_ENABLED && !recoveryOnly, mcpReadOnly: MCP_READONLY, mcpStdioPath,
    dataDirectory: MANAGEMENT_ROOT, version: packageVersion };
}
function managementTransaction(task) {
  worldCheckpoint.noteActivity();
  const pending = messageChain.then(() => {
    if (storageBlocked || shuttingDown) throw Object.assign(new Error('storage_recovery_required'), { code: 'storage_recovery_required' });
    return task();
  });
  messageChain = pending.catch(() => {});
  return pending;
}
async function createRecoveryPoint({ sceneId = null, reason = 'manual' } = {}) {
  if (!world.state) throw Object.assign(new Error('world_uninitialized'), { code: 'world_uninitialized' });
  if (sceneId && !world.state.preferences.worldV2.scenes.some(scene => scene.id === sceneId)) throw Object.assign(new Error('scene_not_found'), { code: 'scene_not_found' });
  return managedWorlds.backup({ worldId: WORLD_ID, snapshot: durableWorld(world), access, sceneId, reason });
}
const synchronizeDesign = createDesignSync({
  maps:mapPackages,
  backup:sceneId=>createRecoveryPoint({sceneId,reason:'before-map-design'}),
  async commit(snapshot,scene,entry) {
    if (world !== snapshot || worldTransitionPending || shuttingDown) throw Error('世界已变更，请重新预览。');
    const state=structuredClone(snapshot.state);
    const w=state.preferences.worldV2;
    w.scenes[w.scenes.findIndex(s=>s.id===scene.id)]=scene;
    w.updatedAt=entry.time;
    projectWorldOperationState(state);
    assertCanonicalWorldState(state);
    const next={...snapshot,state,revision:entry.revision,updatedAt:entry.time};
    await persistWorldCommit(next,snapshot.state,'design-'+entry.id);
    world=next;
    // Only a full, audience-filtered handoff can change the immutable map
    // descriptor. Never replay a patch or a saved move against the old plan.
    movementHistory.clear();
    discardResumeHistory();
    cancelInactivePortal();
    for (const [socket,session] of sessions) {
      if (session.role!=='gm' && session.identityStatus!=='active') continue;
      try { sendAudienceSnapshot(socket,session,'scene.design'); }
      catch { socket.destroy(); }
    }
  },
});

async function handlePackageRequest(req, res, url) {
  const match = /^\/api\/packages\/(maps|rulesets)(?:\/([^/]+)\/([^/]+)(?:\/(?:content\/([a-f0-9]{64})\/)?files\/(.+))?)?$/.exec(url.pathname);
  if (!match && url.pathname.startsWith('/api/packages/rulesets/')) {
    sendJson(res, 404, { error: 'ruleset_package_not_found' });
    return true;
  }
  if (!match) return false;
  if (!['GET', 'HEAD'].includes(req.method)) { sendJson(res, 405, { error: 'method_not_allowed' }); return true; }
  const store = match[1] === 'maps' ? mapPackages : rulePackages;
  if (!match[2]) {
    const w=world?.state?.preferences?.worldV2;
    sendJson(res,200,{[match[1]]:store===mapPackages ? store.playableMaps(w?.scenes,w?.environmentPresets) : store.list()});
    return true;
  }
  const reference = { id: decodeURIComponent(match[2]), version: decodeURIComponent(match[3]) };
  const file = match[5] && decodeURIComponent(match[5]);
  if (store === rulePackages) {
    const source = developmentArchive && developmentRules.find(r => r.id === reference.id && r.version === reference.version);
    if (source) {
      const archive = await developmentArchive(source);
      if (!file) sendJson(res, 200, { ...reference, title:source.title, apiVersion:source.apiVersion, builtIn:true,
        bundled:true, fingerprint:archive.fingerprint, resources:archive.resources });
      else if (archive.files.has(file) && (!match[4] || match[4] === archive.fingerprint)) {
        await serveRulesetAsset(req, res, file, Buffer.from(archive.files.get(file)), !!match[4]);
      } else sendJson(res, 404, { error:'ruleset_package_file_not_found' });
      return true;
    }
    if (file) {
      try {
        const bytes = await store.readAsset({ ...reference, fingerprint: match[4] }, file);
        await serveRulesetAsset(req, res, file, bytes, !!match[4]);
      } catch { sendJson(res, 404, { error: 'ruleset_package_file_not_found' }); }
    } else {
      const info = await store.verifiedMetadata(reference).catch(() => null);
      sendJson(res, info ? 200 : 404, info ?? { error: 'ruleset_package_not_found' });
    }
  } else if (file) {
    // An older installed archive can still have models in its immutable inventory.
    if (match[4] || /\.glb$/i.test(file) || file==='manifest.json' && reference.id.startsWith('editor-'))
      sendJson(res, 404, { error: 'map_package_file_not_found' });
    else if (url.searchParams.has('skin')) {
      const bytes=await mapSkin(store.get(reference),reference,file,url.searchParams.get('skin'));
      if(bytes) await serveRulesetAsset(req,res,file,bytes,true);
      else await servePublicFile(req,res,store.file(reference,file));
    } else await servePublicFile(req, res, store.file(reference, file));
  } else {
    const original = url.searchParams.get('mapArt') === 'original';
    const source = store.get(reference);
    const map = await installedMapView(source, reference, { original });
    await sendInstalledMap(req, res, original ? map : followBundledArt(map, bundledMaps.artworkFor(source)));
  }
  return true;
}
async function handleManagementRequest(req, res, url) {
  if (!url.pathname.startsWith('/api/manage/')) return false;
  if (!managerAuthenticated(req)) { sendJson(res, 403, { error: 'manager_required' }); return true; }
  if (url.pathname === '/api/manage/worlds/import-directory' && !managerAuthenticated(req, true)) {
    sendJson(res, 403, { error: 'desktop_manager_required' }); return true;
  }
  const route = url.pathname, method = req.method;
  const activeSnapshot = recoveryOnly ? null : world;
  if (route === '/api/manage/catalog' && method === 'GET') {
    const { backups, unreadableBackups } = await managedWorlds.backupCatalog();
    const roots = await managedWorlds.rulesetReferences({ activeSnapshot, backups });
    for (const rule of rulePackages.list()) {
      const refs = await roomContent.cardStore.rulesetReferences(rule).catch(() =>
        [{id:rule.id,version:rule.version,name:'合集目录读取失败，请核对备份'}]);
      roots.push(...refs);
    }
    const same = (a, b) => a.id === b.id && a.version === b.version;
    const withReferences = item => ({ ...item, references: [
      ...roots.filter(ref => same(ref, item)), ...rulePackages.references(item, roots),
    ] });
    const rulesets = rulePackages.list().map(withReferences);
    const unavailableRulesets = rulePackages.unavailable(roots).map(withReferences);
    const worlds = [];
    for (const entry of managedWorlds.list()) {
      const stored = entry.id === servingWorldId ? world : JSON.parse(await readFile(path.join(managedWorlds.worldDirectory(entry.id), 'world.json'), 'utf8'));
      const current = recoveryOnly && entry.id===WORLD_ID ? startupWorld : stored.state?.preferences?.worldV2;
      // The manager only needs package references, never a second copy of scene contents.
      const bound = current?.ruleset ? resolveWorldRulesetReference(current) : entry.ruleset;
      const missingDependencies = [];
      try {
        missingDependencies.push(...managedWorlds.missingMaps(current));
      } catch {
        missingDependencies.push({id:'场景',version:'地图修正',code:'需要恢复完整备份'});
      }
      if (bound && !rulesets.some(item => same(item, bound) && (!bound.fingerprint || item.fingerprint === bound.fingerprint))) {
        const issue = unavailableRulesets.find(item => same(item, bound));
        missingDependencies.push({ id: bound.id, version: bound.version, code: issue?.code ?? 'ruleset_package_missing' },
          ...(issue?.missingDependencies ?? []));
      }
      worlds.push({ ...entry, ruleset: bound, missingDependencies, sceneCount: current?.scenes?.length || 0, activeSceneId: current?.activeSceneId,
        scenes: (current?.scenes || []).map(({ id, mapPackage }) => ({ id, mapPackage: { id: mapPackage?.id, version: mapPackage?.version } })),
        backups: backups.filter(item => item.record.worldId === entry.id).map(({ record }) => ({ id: record.id, createdAt: record.createdAt, reason: record.reason,
          accessCount: Array.isArray(record.access?.users) ? record.access.users.length : null })) });
    }
    sendJson(res, 200, { maps: mapPackages.list().map(m=>
      shipped && (m.id==='lanzhou-region'||shipped.retiredMaps?.includes(m.fingerprint))
        ? {...m,compatibilityOnly:true}:m), unavailableMaps:mapPackages.unavailable(), bundledMaps: await bundledMaps.listStatus(), rulesets, unavailableRulesets, worlds, unreadableBackups,
      activeWorldId: recoveryOnly ? null : managedWorlds.activeId(), connection: managementConnection() });
    return true;
  }
  if (method === 'POST' && route === '/api/manage/maps/inspect-image') {
    const contents = await requestBody(req, MAX_IMAGE_BYTES);
    try {
      const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      sendJson(res, 200, inspectEditorImage(contents, mime === 'application/octet-stream' ? '' : mime));
    } catch (error) {
      sendJson(res, 400, { error:'invalid_map_image', message:error.message });
    }
    return true;
  }
  if (method === 'GET' && route === '/api/manage/maps/materials') {
    try {
      if (url.searchParams.has('appearance')) {
        sendJson(res, 200, await editorAppearance(url.searchParams.get('appearance')));
        return true;
      }
      const result = await editorMaterials(url.searchParams.get('id'));
      sendJson(res, result ? 200 : 404, result || { message:'找不到这张素材，请换用本地图片。' });
    } catch {
      sendJson(res, 503, { message:'制图素材库不可用，仍可使用内置颜色或导入本地图片。' });
    }
    return true;
  }
  const designAuthorized=()=>!worldTransitionPending && !shuttingDown &&
    [...sessions.values()].some(s=>s.role==='gm' && s.identityStatus==='active' && s.contentToken &&
      req.headers.authorization==='Bearer '+s.contentToken);
  if (method === 'POST' && route === '/api/manage/worlds/design-files') {
    if (!designAuthorized()) { sendJson(res,403,{error:'gm_required'});return true; }
    let input;
    try {input=JSON.parse((await requestBody(req,5*1024*1024)).toString('utf8'))}
    catch {sendJson(res,400,{error:'invalid_map_design'});return true}
    const payload=await managementTransaction(async()=>{
      const w=world.state?.preferences?.worldV2;
      if(!designAuthorized()||!w||w.id!==input?.worldId||
        JSON.stringify(input.revisions)!==JSON.stringify(designExportKey(w)))
        throw Object.assign(Error('场景修正记录已变化，请重新导出。'),{code:'map_design_changed'});
      return packDesignFiles(mapPackages,requiredDesigns(w));
    });
    res.writeHead(200,{'Content-Type':'application/zip','Content-Length':payload.length,'Cache-Control':'no-store'});
    res.end(payload);
    return true;
  }
  if (method === 'POST' && route === '/api/manage/worlds/design') {
    if (!designAuthorized()) { sendJson(res,403,{error:'gm_required',message:'须以 GM 身份进入当前场景。'});return true; }
    const bytes=await requestBody(req,2*PROJECT_BYTES+65536);
    try {
      const input=JSON.parse(bytes.toString('utf8'));
      const result=await managementTransaction(()=>{
        if (input?.kind==='preview' && pendingPortal?.sceneId===input.sceneId)
          throw Error('请先处理本场景正在等待的进出申请，再同步地图。');
        return synchronizeDesign(world,input,{authorize:designAuthorized});
      });
      sendJson(res,200,result);
    } catch(e) {
      sendJson(res,400,{error:'map_design_failed',message:e instanceof SyntaxError?'请使用地图工程文件。':e.message});
    }
    return true;
  }
  if (method === 'POST' && route === '/api/manage/worlds/environment-preview') {
    const contents = await requestBody(req, 3 * 1024 * 1024);
    try {
      const input=JSON.parse(contents.toString('utf8'));
      const w=world.state?.preferences?.worldV2;
      const scene=w?.scenes.find(s=>s.id===w.activeSceneId);
      if(!scene||worldTransitionPending||w.id!==input.worldId||scene.id!==input.sceneId||!managerAuthenticated(req))
        throw Error('当前世界、场景或权限已变化，请重新选择。');
      const map=visionMapForScene(scene);
      const plan=input.preset?previewPreset(w,scene,map,input.preset):previewEnvironment(scene,map,input.environment,input.resolutionId,w);
      if(plan.event)delete plan.event.anchors;
      sendJson(res,200,plan);
    } catch(error) {
      sendJson(res,400,{error:'invalid_environment_preview',message:error instanceof SyntaxError?'选区格式无效。':error.message});
    }
    return true;
  }
  if (method === 'POST' && route === '/api/manage/maps/studio') {
    const contents = await requestBody(req, PROJECT_BYTES);
    try {
      const body = JSON.parse(contents.toString('utf8'));
      const handler=body?.kind==='blueprint'?blueprintStudioRequest:
        body?.project?.sourceDigest&&['trial','inspect'].includes(body.request?.action)?pairedStudio:studioRequest;
      sendJson(res,200,await handler(body));
    } catch (error) {
      sendJson(res,400,{error:'invalid_studio_request',message:error instanceof SyntaxError ? '工程格式无效。' : error.message});
    }
    return true;
  }
  // Export has no installation, World, or filesystem side effects. Only the
  // authenticated manager can ask for the standard assembler.
  if (method === 'POST' && route === '/api/manage/maps/export-project') {
    const contents = await requestBody(req, PROJECT_BYTES);
    let archive;
    try {
      const project=JSON.parse(contents.toString('utf8'));
      if(project?.sourceDigest){
        const result=await pairedExport(project);
        archive=result.archive;
        if(!result.original&&!result.inherited)res.setHeader('X-Map-Art','original');
      }else archive=await buildProjectArchive(project);
    } catch (error) {
      sendJson(res, 400, { error: 'invalid_map_project', message: error instanceof SyntaxError ? '工程格式无效。' : error.message });
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': archive.length,
      'Content-Disposition': 'attachment; filename="map.rpgmap"', 'Cache-Control': 'no-store' });
    res.end(archive);
    return true;
  }
  const importZip=method==='POST' && route==='/api/manage/worlds/import' && req.headers['content-type']==='application/zip';
  const bytes = method === 'POST' ? await requestBody(req,importZip?MAX_ARCHIVE_BYTES:undefined) : null;
  if (method === 'POST' && ['/api/manage/maps/inspect', '/api/manage/rulesets/inspect'].includes(route)) {
    const preview = inspectContentPackage(route.includes('/maps/') ? 'map' : 'ruleset', bytes);
    sendJson(res, 200, preview.kind === 'map' ? preview : { ...preview, ...rulePackages.preflight(preview) });
    return true;
  }
  let archive;
  if (importZip) {
    try {archive=readContentArchive(bytes)}
    catch {sendJson(res,400,{error:'invalid_world_archive',message:'无法读取世界压缩包，请选择完整的导出文件。'});return true}
  }
  const input = archive?.state ?? (bytes && bytes.length && !['/api/manage/maps', '/api/manage/rulesets', '/api/manage/maps/inspect', '/api/manage/rulesets/inspect'].includes(route) ? JSON.parse(bytes.toString('utf8')) : null);
  const output = await managementTransaction(async () => {
    if (worldTransitionPending) throw Object.assign(new Error('world_transition_pending'), { code: 'world_transition_pending' });
    if (route === '/api/manage/maps' && method === 'POST') return mapPackages.install(bytes, { repair:true });
    if (route === '/api/manage/maps/restore-bundled' && method === 'POST') return bundledMaps.restore(input || {});
    if (route === '/api/manage/rulesets' && method === 'POST') return rulePackages.install(bytes);
    if (['/api/manage/maps', '/api/manage/rulesets'].includes(route) && method === 'DELETE') {
      const ref = { id: url.searchParams.get('id'), version: url.searchParams.get('version') };
      if (route.endsWith('rulesets') && url.searchParams.has('fingerprint')) ref.fingerprint = url.searchParams.get('fingerprint');
      const references = route.endsWith('maps')
        ? await managedWorlds.references(ref, { type: 'map', activeSnapshot })
        : await managedWorlds.rulesetReferences({ activeSnapshot, strict: true });
      if (route.endsWith('rulesets')) references.push(...await roomContent.cardStore.rulesetReferences(ref));
      return (route.endsWith('maps') ? mapPackages : rulePackages).remove(ref, { references });
    }
    if (route === '/api/manage/worlds' && method === 'POST') return managedWorlds.create(input);
    if (route === '/api/manage/worlds' && method === 'DELETE') {
      const targetWorldId = String(url.searchParams.get('id') || input?.worldId || '').trim();
      if (!targetWorldId) throw Object.assign(new Error('invalid_world_id'), { code: 'invalid_world_id' });
      if (!managedWorlds.list().some(entry => entry.id === targetWorldId)) {
        throw Object.assign(new Error('world_not_found'), { code: 'world_not_found' });
      }
      await persistChain; await accessPersistChain;
      const deletingActive = targetWorldId === servingWorldId;
      if (deletingActive) {
        explorationClosed = true;
        worldTransitionPending = true;
      }
      let removed;
      try {
        removed = await managedWorlds.remove(targetWorldId);
      } catch (error) {
        if (deletingActive) {
          worldTransitionPending = false;
          explorationClosed = false;
        }
        throw error;
      }
      if (deletingActive) {
        // A checkpoint runs on the same messageChain as this transaction.
        // No save can overlap removal. Close it only after successful removal
        // so a rejected request cannot disable all subsequent WAL compaction.
        worldCheckpoint.close();
        world = { ...world, state: null, exploration: emptyExploration(), recentStatusOperations: [] };
      }
      return { ...removed, restartRequired: deletingActive };
    }
    if (route === '/api/manage/worlds/import' && method === 'POST') {
      const incoming = input?.state || input;
      const content = await prepareContentUpgrade(incoming, path.join(STORAGE.uploadsDir, 'content'),archive?.records);
      const reference = resolveWorldRulesetReference(incoming?.preferences?.worldV2);
      const rule = await rulePackages.get(reference);
      const state = migrateWorldSchema3State(migrateLegacySceneFeatureStates(content.state).state, { statusDefinitions: rule.statuses?.definitions }).state;
      if (archive?.designFiles) {
        assertWorldState(state);
        await validateImportedCards(rule,state.preferences.worldV2);
        const incomingDesigns=requiredDesigns(state.preferences.worldV2);
        await managedWorlds.validateDependencies(state,{incomingDesigns});
        await installDesignFiles(mapPackages,archive.designFiles,incomingDesigns);
      } else await validateImportedCards(rule,state.preferences.worldV2);
      await managedWorlds.validateDependencies(state);
      // Blobs are immutable; publishing before the World leaves no dangling live reference.
      await publishManagedContentReplacements(path.join(MANAGEMENT_ROOT, 'uploads', 'content'), content.replacements);
      return managedWorlds.import(input?.state ? { ...input, state } : state);
    }
    if (route === '/api/manage/worlds/import-directory' && method === 'POST') return importLegacyDirectory({
      ...input, root: MANAGEMENT_ROOT, worlds: managedWorlds, rulesets: rulePackages,
      validateCards:validateImportedCards,
    });
    if (route === '/api/manage/worlds/scene-backup' && method === 'POST') return createRecoveryPoint(input);
    if (route === '/api/manage/worlds/backup' && method === 'POST') {
      return input.worldId === servingWorldId ? createRecoveryPoint({ reason: 'manual' }) : managedWorlds.backup({ worldId: input.worldId });
    }
    if (route === '/api/manage/worlds/activate' && method === 'POST') {
      await persistChain; await accessPersistChain;
      if (world.state) await persistWorld(world);
      await managedWorlds.activate(input.worldId);
      if (input.worldId === servingWorldId) {
        void refreshRuntimeEndpoint(WORLD_ID);
        return { worldId: WORLD_ID, connection: managementConnection(), restartRequired: false };
      }
      void refreshRuntimeEndpoint(input.worldId);
      worldTransitionPending = true;
      return { worldId: input.worldId, connection: managementConnection(), restartRequired: true };
    }
    if (route === '/api/manage/worlds/restore' && method === 'POST') {
      await persistChain; await accessPersistChain;
      if (input.worldId === servingWorldId) {
        await persistWorld(world);
      }
      const result = await managedWorlds.restore(input);
      if (input.worldId === servingWorldId) { explorationClosed = true; worldCheckpoint.close(); worldTransitionPending = true; }
      return { ...result, restartRequired: input.worldId === servingWorldId };
    }
    if (route === '/api/manage/settings' && method === 'POST') {
      const port = Number(input.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Object.assign(new Error('invalid_port'), { code: 'invalid_port' });
      await writeManagedJson(path.join(MANAGEMENT_ROOT, 'config', 'settings.json'), { port });
      worldTransitionPending = true;
      return { port, restartRequired: true };
    }
    throw Object.assign(new Error('management_route_not_found'), { code: 'management_route_not_found' });
  });
  sendJson(res, 200, output);
  if (output.restartRequired) setTimeout(() => {
    process.parentPort?.postMessage({ type: 'rpgmap:restart', worldId: output.deleted ? null : (output.worldId || WORLD_ID), port: output.port || PORT });
    shutdown();
  }, 150);
  return true;
}

const createRoomMcp = (ruleset, compendiumStore) => createMcpHttpHandler({
  enabled: MCP_ENABLED && !recoveryOnly,
  readOnly: MCP_READONLY,
  endpoint: '/mcp',
  mcpSecret: MCP_SECRET,
  gmSecret: GM_SECRET,
  managerSecret: MANAGER_SECRET,
  allowLoopback: MCP_ALLOW_LOOPBACK,
  appVersion: packageVersion,
  getWorld: () => world,
  getWorldInfo: () => ({ worldId: WORLD_ID }),
  getAudienceState({ userId, focus, view, onPointVisibility, onControl }) {
    const player = view === 'player' && access.users.find(u => u.id === userId && !u.disabled && u.role === 'player');
    if (view === 'player' && !player) return null;
    if (view === 'public' && world.state?.preferences?.worldV2?.sceneRouting) return null;
    const session = { role: 'player', userId: player?.id || null, identityStatus: 'active', visionSourceTokenId: focus || null };
    if (player) onControl?.(tokenId => sessionControlsToken(session, tokenId));
    return audienceStateFor(session, world.state, { onPointVisibility });
  },
  getPartyUsers: () => access.users.filter(user => !user.disabled && user.role === 'player')
    .map(({ id, name }) => ({ id, name, online: onlineForUser(id) })),
  getEncounterUsers: () => access.users.filter(user => !user.disabled && user.role === 'player'),
  getUndoMove: () => movementHistory.latest('gm', 'mcp-agent'),
  getRuleset: () => ruleset,
  compendiumStore,
  getMapForScene: scene => visionMapForScene(scene),
  getMapById: (mapId, version) => {
    const id = String(mapId || '').trim();
    if (!id) return null;
    const exactVersion = version || mapPackages.list().find(entry =>
      entry.id === id || entry.scenes?.some(scene => scene.id === id))?.version;
    if (!exactVersion) return null;
    try {
      return mapPackages.get({ id, version: exactVersion }) || null;
    } catch {
      return null;
    }
  },
  validateTokenMovePath: args => validateAuthoritativeTokenMovePath({
    ...args,
    ruleset: serverRuleset,
    canonicalMovementRuleset: serverRuleset,
    isCanonicalData: assertCanonicalWorldState.isImmutableData,
  }),
  audioPackStore,
  onPingMap: payload => broadcastWorld({ type: 'map:ping', payload }),
  onAudioSync: payload => broadcastWorld({ type: 'audio:sync', payload }),
  onPushHandout: payload => {
    for (const [socket, viewer] of sessions) {
      const gm = viewer.role === 'gm';
      if (!gm && (viewer.identityStatus !== 'active' || !(payload.visibility === 'all'
        || (payload.visibility === 'selected' && payload.recipientIds.includes(String(viewer.userId)))))) continue;
      sendSocket(socket, { type: 'handout:push', payload: gm ? payload : { ...payload, recipientIds: [] } });
    }
  },
  readBody: (req, limit) => requestBody(req, limit),
  sendJson,
  async commitOperations({ operations, operationId, sceneOrigin, sourceLabel = 'MCP' }) {
    return managementTransaction(async () => {
      if (worldTransitionPending) {
        throw Object.assign(new Error('世界正在切换中，请稍后重试'), { code: 'world_transition_pending' });
      }
      if (!world.state) {
        throw Object.assign(new Error('World 尚未初始化，请先在 RPGmap 中启动世界'), { code: 'world_uninitialized' });
      }
      const scope = resolveSceneContext(world.state.preferences?.worldV2, { role: 'gm', userId: 'mcp-agent' });
      assertSceneOrigin(world.worldId, scope, sceneOrigin);
      const kind = movementKind(operations);
      const binding = checkMovementBinding(kind, operationId, sceneOrigin?.expectedRevision);
      if (binding) throw Object.assign(new Error(binding.message), { code: binding.code });
      if (kind === 'journey') operationDenied('journey_conflict', 'MCP 不接受客户端分段行程');
      if (kind && completedStatusOperations.has(operationId)) operationDenied('operation_id_conflict', '移动号已使用');
      if (sceneOrigin?.expectedRevision !== undefined && world.revision !== sceneOrigin.expectedRevision) {
        throw Object.assign(new Error('世界已更新，请重新预览。'), { code: 'stale_preview' });
      }
      for (const op of operations) if (op.type === 'scene.party') validatePartyRequest(op.payload);
      const pendingUpserts = new Map(
        operations
          .filter(op => op.type === 'scene.upsert' && op.payload?.scene?.id)
          .map(op => [String(op.payload.scene.id), op.payload.scene]),
      );
      for (const operation of operations.filter(operation => operation.type === 'scene.activate')) {
        const sid = String(operation.payload?.sceneId || '');
        const target = pendingUpserts.get(sid) || canonicalScene(sid);
        visionMapForScene(target);
      }
      const now = new Date().toISOString();
      const explorationCapture = createExplorationOperationCapture({
        sourceIds: explorationSourcesForScene(scope.sceneId),
        ruleset: serverRuleset, mapForScene: visionMapForScene, describeVision: describeServerVision,
      });
      const mapPackage = visionMapForScene(scope.scene);
      const applied = operations.length === 1 && operations[0].type === 'actor.edit.review'
        ? reviewActorEdit(operations[0].payload, { id: 'mcp-agent', name: sourceLabel, role: 'gm' }, now)
        : await applyWorldOperationsAsync(world.state, operations, {
        operationId,
        now,
        seedSceneTriggers,
        isCanonicalData: assertCanonicalWorldState.isImmutableData,
        trustedOperationHooks: true,
        prepareMovementAdjudicationActor,
        ruleset: serverRuleset,
        mapMetrics: mapPackage || { metersPerUnit: 1 },
        mapPackage,
        mapForScene: visionMapForScene,
        userId: 'mcp-agent',
        sessionId: 'mcp-agent',
        source: { role: 'gm', userId: 'mcp-agent', label: sourceLabel },
        movementHistory,
        prepareOperation: explorationCapture.prepareOperation,
        onOperationApplied: explorationCapture.onOperationApplied,
        validateTokenMovePath: args => validateAuthoritativeTokenMovePath({
          ...args,
          ruleset: serverRuleset,
          canonicalMovementRuleset: serverRuleset,
          isCanonicalData: assertCanonicalWorldState.isImmutableData,
        }),
        applyStatus(state, statusMessage) {
          return applyStatusMessage(state, statusMessage, {
            now, mutate: true, assumeNormalized: true,
            userId: 'mcp-agent',
            sessionId: 'mcp-agent',
          });
        },
        createChatMessage(input) {
          const typeByEvent = {
            chat: 'chat', system: 'system', combat: 'combat', damage: 'damage', healing: 'healing', roll: 'roll',
          };
          const event = String(input.event || 'combat');
          return {
            id: randomUUID(),
            type: typeByEvent[event] || 'combat',
            text: input.text,
            createdAt: now,
            sender: {
              id: 'mcp-agent',
              name: sourceLabel || 'AI 主持人 (MCP)',
              role: 'gm',
            },
            data: input.data && typeof input.data === 'object' ? structuredClone(input.data) : null,
          };
        },
      });
      assertCanonicalWorldState(applied.state);
      const nextExploration = explorationAfterOperations(explorationCapture.events, operationId, world.revision + 1);
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
        state: applied.state,
        exploration: nextExploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, applied.results),
      };
      await persistWorldCommit(nextWorld, world.state, operationId);
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      movementHistory.commit(beforeState, applied, { role: 'gm', userId: 'mcp-agent' }, 'mcp-agent');
      cancelInactivePortal();
      const actorCatalogChanged = operations.some(operation =>
        operation.type === 'actor.upsert' || operation.type === 'actor.delete');
      if (actorCatalogChanged) {
        try { await pruneAccessForCurrentWorld(); }
        catch (error) { console.error('[RPGmap] failed to prune Actor access references:', error); }
      }
      rememberStatusOperation(operationId, world.revision, applied.results);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: applied.results,
        originSessionId: null,
        operations,
        documentBatch: false,
      });
      // MCP 暗骰（chat.append event=roll visibility=gm）同步向非 GM 广播脱敏幽灵骰提示
      for (const operation of operations) {
        if (operation?.type !== 'chat.append') continue;
        const payload = operation.payload || {};
        if (payload.event !== 'roll' || payload.data?.visibility !== 'gm') continue;
        const ghostDiceHint = buildGhostDiceHint(payload.data, sourceLabel || 'AI 主持人 (MCP)');
        if (!ghostDiceHint.dice.length) continue;
        for (const [peerSocket, peerSession] of sessions) {
          if (!sameSceneAudience(peerSession, scope.sceneId)) continue;
          if (peerSession.role === 'gm' || peerSession.identityStatus !== 'active') continue;
          sendSocket(peerSocket, {
            type: 'dice.ghost',
            operationId,
            revision: world.revision,
            ghostDiceHint,
          });
        }
      }
      kickExploration();
      if (actorCatalogChanged) {
        broadcastAccessSnapshots();
      }
      return { revision: world.revision, results: applied.results };
    });
  },
});

let mcpHandler = createRoomMcp(serverRuleset, roomContent.compendiumStore);
const handleMcpRequest = (req, res, url) => mcpHandler.handleRequest(req, res, url);

const server = http.createServer(async (req, res) => {
  try {
    if (storageBlocked) return sendJson(res, 503, { error: 'storage_recovery_required' });
    const url = new URL(req.url, 'http://localhost');
    if (await handlePackageRequest(req, res, url)) return;
    if (await handleManagementRequest(req, res, url)) return;
    if (recoveryOnly && (url.pathname.startsWith('/api/') || url.pathname === '/mcp')
      && !['/api/health', '/api/version', '/api/multiplayer'].includes(url.pathname)) {
      return sendJson(res, 503, { error: recoveryCode });
    }
    if (await handleMcpRequest(req, res, url)) return;
    if (await contentStorage.handle(req, res, sendJson)) return;
    if (await dicePackStore.handle(req, res, sendJson)) return;
    if (await iconPackStore.handle(req, res, sendJson)) return;
    if (await auraPackStore.handleRequest(req, res, url)) return;
    if (await audioPackStore.handleRequest(req, res, url)) return;
    if (url.pathname === '/api/audio/smtc' && req.method === 'GET') {
      return sendJson(res, 200, await smtcBridge.getStatus());
    }
    if (url.pathname === '/api/audio/smtc/control' && req.method === 'POST') {
      if (!localOrGmAuthenticated(req)) return sendJson(res, 403, { error: 'gm_required' });
      const raw = await requestBody(req, 16 * 1024);
      let body = {};
      try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch { return sendJson(res, 400, { error: 'invalid_json' }); }
      return sendJson(res, 200, await smtcBridge.control(body.action));
    }
    const content = roomContent;
    const reply = (response,status,body,guard) => sendCatalogue(req,response,status,body,() => {
      if (worldTransitionPending || roomContent !== content) {
        throw Object.assign(new Error('当前世界已变化，请重新打开合集'), {code:'document_field_conflict'});
      }
      guard?.();
    });
    if (await content.handleRuleCards(req,res,reply)) return;
    if (await content.compendiumStore.handle(req, res, reply)) return;
    if (!['GET', 'HEAD'].includes(req.method || 'GET')) return sendJson(res, 405, { error: 'method_not_allowed' });
    if (req.url === '/api/health') return sendJson(res, 200, {
      status: 'ok', app: version.app || 'RPGmap', version: packageVersion,
      operationSchema: WORLD_OPERATION_SCHEMA_VERSION, statusSchema: STATUS_SCHEMA_VERSION,
      accessSchema: ACCESS_SCHEMA_VERSION,
      mode: version.serverMode || 'multiplayer', multiplayer: multiplayerInfo(), world: worldBootstrapInfo(),
    });
    if (req.url === '/api/version') return sendJson(res, 200, version);
    if (req.url === '/api/multiplayer') return sendJson(res, 200, multiplayerInfo());

    const candidate = resolvePublicPath(PUBLIC_DIR, req.url || '/');
    if (!candidate) return sendJson(res, 400, { error: 'bad_path' });
    try {
      await servePublicFile(req, res, candidate, { compress: /^\/assets\/[\w.-]+$/.test(url.pathname) });
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
      await servePublicFile(req, res, path.join(PUBLIC_DIR, 'index.html'));
    }
  } catch (error) {
    console.error('[RPGmap] request failed:', error);
    const message={
      invalid_map_design:'地图修正记录与附带的地图不一致。请从原世界重新导出完整存档。',
      map_design_changed:'地图修正记录已变化，请重新导出。',
      map_design_corrupt:'地图或所需的贴图缺失，请先恢复原地图或备份。',
      backup_map_invalid:'恢复点缺少匹配的地图版本，当前世界未更改。',
      map_package_not_found:'请先在地图库安装缺少的地图和对应版本。'
    }[error.code];
    if (!res.headersSent) sendJson(res, error.code ? 400 : 500, { error: error.code || 'internal_server_error',
      ...(message&&req.url?.startsWith('/api/manage/worlds/')&&{message}),
      ...(error.details ? { details: error.details } : {}) });
    else res.end();
  }
});

// Serialize messages across sockets, not only per connection. This guarantees
// every World mutation clones the latest durable revision before it writes.
let messageChain = Promise.resolve();
let storageBlocked = false;
let worldTransitionPending = false;
let explorationWorker = null;
let explorationWorkerContextId = null;
let explorationRequest = null;
let explorationSequence = 0;
let explorationRunning = false;
let explorationClosed = false;
let explorationLane = null;
let explorationRetryTimer = null;
let pendingExploration = [];
let lastExplorationCommitAt = 0;
const explorationFogSender = createExplorationFogSender(assertCanonicalWorldState.isImmutableData);
const worldCheckpoint = createWorldCheckpoint({
  getWorld: () => world,
  serialize(task) {
    const pending = messageChain.catch(() => {}).then(() => {
      // An uncertain append can leave a later revision in the WAL than world.
      // Never compact that log from its older in-memory snapshot.
      if (storageBlocked || explorationClosed) { worldCheckpoint.close(); return; }
      return task();
    });
    messageChain = pending.catch(() => {});
    return pending;
  },
  save: snapshot => persistWorld(snapshot),
  reset: () => worldWal.reset(),
  onSnapshotFailure(error) {
    console.error('[RPGmap] checkpoint failed; durable WAL retained for retry:', error);
  },
  onStorageFailure(error) {
    storageBlocked = true;
    console.error('[RPGmap] WAL checkpoint reset uncertain; writes paused until recovery:', error);
  },
});

function workerExploration(job, context, exploredRows) {
  if (!explorationWorker) {
    explorationWorker = new Worker(new URL('./exploration-worker.mjs', import.meta.url), { type: 'module' });
    explorationWorker.on('message', message => {
      if (message.requestId !== explorationRequest?.id) return;
      const request = explorationRequest; explorationRequest = null;
      if (message.error) {
        explorationFogSender.clear(); request.reject(new Error(message.error));
      } else request.resolve(message.result);
    });
    const instance = explorationWorker;
    const failed = error => {
      if (explorationWorker !== instance) return;
      explorationRequest?.reject(error); explorationRequest = null;
      explorationWorker = null; explorationWorkerContextId = null;
      explorationFogSender.clear();
      instance.terminate();
    };
    instance.on('error', failed);
    instance.on('exit', code => {
      if (explorationWorker !== instance) return;
      explorationWorker = null; explorationWorkerContextId = null;
      explorationFogSender.clear();
      if (explorationRequest) {
        explorationRequest.reject(new Error(`Exploration Worker stopped (${code})`)); explorationRequest = null;
      }
    });
  }
  return new Promise((resolve, reject) => {
    const id = ++explorationSequence;
    explorationRequest = { id, resolve, reject };
    try {
      const fogKey = JSON.stringify([job.worldEpoch, job.sceneId, job.partyId, job.epoch]);
      const fogTransfer = explorationFogSender.prepare(fogKey, exploredRows);
      explorationWorker.postMessage({ requestId: id, job, contextId: job.contextId,
        ...(explorationWorkerContextId === job.contextId ? {} : { context }), ...fogTransfer, budgetMs: 8 });
      explorationWorkerContextId = job.contextId;
    } catch (error) {
      explorationRequest = null; explorationWorkerContextId = null; explorationFogSender.clear(); reject(error);
    }
  });
}

async function commitExplorationResults(results) {
  if (storageBlocked || explorationClosed || !world.state) return;
  let metadata = world.exploration, state = world.state;
  const fogResults = [], operations = [];
  for (const result of results) {
    const job = metadata.jobs[result.id];
    const advanced = finishExplorationChunk(metadata, result);
    if (!advanced || !job) continue;
    metadata = advanced;
    const canonical = state.preferences.worldV2;
    const scene = canonical.scenes.find(item => String(item.id) === job.sceneId);
    if (!scene) continue;
    const fog = mergeCanonicalExplorationFog(scene.fog, job.partyId, result.rows, world.exploration.contexts[job.contextId]?.map || {});
    state = { ...state, preferences: { ...state.preferences, worldV2: { ...canonical,
      scenes: canonical.scenes.map(item => item === scene ? { ...item, fog } : item) } } };
    operations.push({ type: 'scene.fog.explore', payload: { sceneId: job.sceneId, partyId: job.partyId } });
    fogResults.push({ action: 'scene.fog.explore', sceneId: job.sceneId, partyId: job.partyId, dirtyBounds: null });
  }
  if (!operations.length) return;
  const beforeState = world.state, baseRevision = world.revision, now = new Date().toISOString();
  state = { ...state, preferences: { ...state.preferences, worldV2: { ...state.preferences.worldV2, updatedAt: now } } };
  const nextWorld = { ...world, revision: baseRevision + 1, updatedAt: now, state, exploration: metadata };
  assertCanonicalWorldState(state);
  const operationId = `fog-${randomUUID()}`;
  await persistWorldCommit(nextWorld, beforeState, operationId);
  world = nextWorld;
  broadcastOperationCommit({ beforeState, afterState: state, operationId, baseRevision,
    revision: world.revision, updatedAt: now, results: fogResults, operations, originSessionId: null,
    documentBatch: true, backgroundFogOnly: true });
}

async function flushExploration() {
  const results = pendingExploration; pendingExploration = [];
  if (!results.length) return;
  const transaction = messageChain.catch(() => {}).then(() => commitExplorationResults(results));
  messageChain = transaction.catch(error => console.error('[RPGmap] exploration commit failed; durable jobs retained:', error));
  await transaction;
  lastExplorationCommitAt = performance.now();
}

function explorationView() {
  const jobs = { ...world.exploration.jobs };
  for (const result of pendingExploration) {
    const job = jobs[result.id];
    if (!job || result.worldEpoch !== job.worldEpoch || result.epoch !== job.epoch || result.fromCursor !== job.cursor) continue;
    if (result.cursor === job.totalSamples) delete jobs[job.id];
    else jobs[job.id] = { ...job, cursor: result.cursor };
  }
  return { ...world.exploration, jobs };
}

function kickExploration() {
  if (explorationRunning || storageBlocked || explorationClosed || !world.state
    || (process.env.NODE_ENV === 'test' && process.env.RPGMAP_TEST_PAUSE_EXPLORATION === '1')) return;
  explorationRunning = true;
  (async () => {
    while (!storageBlocked && !explorationClosed) {
      const selected = selectExplorationJob(explorationView(), explorationLane);
      if (!selected) { await flushExploration(); break; }
      explorationLane = selected.lane;
      const { job } = selected;
      const context = world.exploration.contexts[job.contextId];
      const scene = canonicalWorldScene(world.state, job.sceneId);
      if (!context || !scene) throw new Error('Durable exploration references a missing context or Scene');
      let explored = scene.fog;
      for (const pending of pendingExploration) {
        const queued = world.exploration.jobs[pending.id];
        if (queued?.sceneId === job.sceneId && queued.partyId === job.partyId
          && queued.epoch === pending.epoch && queued.worldEpoch === pending.worldEpoch) {
          explored = mergeCanonicalExplorationFog(explored, job.partyId, pending.rows, context.map);
        }
      }
      const result = await workerExploration(job, context, explored?.exploredByParty?.[job.partyId]?.rows || {});
      pendingExploration.push(result);
      if (performance.now() - lastExplorationCommitAt >= 100) await flushExploration();
    }
  })().catch(error => {
    pendingExploration = [];
    console.error('[RPGmap] exploration paused; confirmed jobs remain durable:', error);
    if (!storageBlocked && !explorationClosed) {
      explorationRetryTimer = setTimeout(() => { explorationRetryTimer = null; kickExploration(); }, 1000); explorationRetryTimer.unref();
    }
  }).finally(() => {
    explorationRunning = false;
    if (!explorationClosed && !storageBlocked && !explorationRetryTimer && Object.keys(world.exploration.jobs).length) queueMicrotask(kickExploration);
  });
}
server.on('upgrade', (req, socket) => {
  if (recoveryOnly) return socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
  if (storageBlocked) return socket.destroy();
  let pathname = '/';
  try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch {}
  if (pathname !== '/ws') return socket.destroy();
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') return socket.destroy();
  if (!requestHasSameOrigin(req, { allowMissingOrigin: TEST_ALLOW_MISSING_ORIGIN })) return socket.destroy();

  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${websocketAccept(key)}`,
    '\r\n',
  ].join('\r\n'));

  let joined = false;
  let closed = false;
  const helloTimer = setTimeout(() => { if (!joined) closeSocket(socket, 1008, 'hello timeout'); }, 10000);
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearTimeout(helloTimer);
    if (sessions.delete(socket)) {
      if (pendingPortal && (pendingPortal.socket === socket || pendingPortal.gm === socket)) {
        endPortalRequest('申请已因连接中断而取消', 'portal_disconnected');
      }
      broadcastPresence();
      broadcastAccessSnapshots();
    }
  };

  attachWebSocketReader(socket, text => {
    worldCheckpoint.noteActivity();
    messageChain = messageChain.then(async () => {
    if (storageBlocked || socket.destroyed) return;
    let message;
    try { message = JSON.parse(text); }
    catch { return sendSocket(socket, { type: 'error', code: 'invalid_json', message: 'Invalid JSON' }); }
    try { assertSafeJson(message, 'message'); }
    catch (error) { return sendSocket(socket, { type: 'error', code: error.code || 'invalid_message', message: error.message }); }

    // A restored snapshot is already durable while old sessions still exist.
    // Gate every writer (including identity claims and full replacements), so
    // queued work cannot overwrite the restored World or its access directory.
    if ((worldTransitionPending || shuttingDown)
      && !['ping', 'access.request', 'world.snapshot.request'].includes(message?.type)) {
      if (['world.operation', 'document.batch'].includes(message?.type)) {
        return sendWorldOperationDenied(socket, message, 'world_transition_pending', 'World 正在切换，请等待重新连接');
      }
      if (message?.type === 'dice.roll') {
        return sendSocket(socket, {
          type: 'dice.roll.denied', operationId: message?.operationId || null,
          code: 'world_transition_pending', message: 'World 正在切换，请等待重新连接',
        });
      }
      if (['action.cast', 'action.resolve', 'action.undo', 'actor.edit.request', 'actor.edit.review'].includes(message?.type)) {
        return sendSocket(socket, {
          type: `${message.type}.denied`, operationId: message?.operationId || null,
          code: 'world_transition_pending', message: 'World 正在切换，请等待重新连接',
        });
      }
      return sendSocket(socket, { type: message?.type === 'world.push' ? 'world.denied' : 'error',
        operationId: message?.operationId || null, code: 'world_transition_pending',
        message: 'World 正在切换，请等待重新连接' });
    }

    if (!joined) {
      if (message?.type !== 'hello') return closeSocket(socket, 1008, 'hello required');
      if (message.capabilities?.occlusion !== 1) {
        sendSocket(socket, { type: 'error', code: 'occlusion_capability_required', message: '此服务器需要支持新版视野遮挡的客户端', capabilities: { occlusion: 1 } });
        return closeSocket(socket, 1008, 'occlusion capability required');
      }
      if (Number(message.operationSchema) !== WORLD_OPERATION_SCHEMA_VERSION) {
        sendSocket(socket, {
          type: 'error', code: 'operation_schema_incompatible',
          message: `Operation schema ${WORLD_OPERATION_SCHEMA_VERSION} is required`,
          operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
        });
        return closeSocket(socket, 1008, 'operation schema incompatible');
      }
      if (Number(message.statusSchema) !== STATUS_SCHEMA_VERSION) {
        sendSocket(socket, {
          type: 'error', code: 'status_schema_incompatible',
          message: `Status schema ${STATUS_SCHEMA_VERSION} is required`,
          statusSchema: STATUS_SCHEMA_VERSION,
        });
        return closeSocket(socket, 1008, 'status schema incompatible');
      }
      if (Number(message.accessSchema) !== ACCESS_SCHEMA_VERSION) {
        sendSocket(socket, {
          type: 'error', code: 'access_schema_incompatible',
          message: `Access schema ${ACCESS_SCHEMA_VERSION} is required`,
          accessSchema: ACCESS_SCHEMA_VERSION,
        });
        return closeSocket(socket, 1008, 'access schema incompatible');
      }
      const requestedRole = message.requestedRole === 'gm' ? 'gm' : 'player';
      const secretMatches = Boolean(message.gmSecret) && String(message.gmSecret) === GM_SECRET;
      const gmAuthorized = requestedRole === 'gm' && secretMatches;
      if (requestedRole === 'gm' && !gmAuthorized) {
        sendSocket(socket, { type: 'error', code: 'gm_secret_required', message: 'GM 必须提供正确的 GM Secret' });
        return closeSocket(socket, 1008, 'GM secret required');
      }
      if (PLAYER_JOIN_CODE && !gmAuthorized && String(message.joinCode || '') !== PLAYER_JOIN_CODE) {
        sendSocket(socket, { type: 'error', code: 'invalid_join_code', message: '房间码错误' });
        return closeSocket(socket, 1008, 'invalid join code');
      }

      let session;
      let boundToken = null;
      if (gmAuthorized) {
        session = { id: randomUUID(), userId: null, name: sanitizeName(message.name || 'GM'), role: 'gm', identityStatus: 'active', connectedAt: new Date().toISOString() };
      } else {
        const userId = String(message.userId || '').trim();
        const authToken = String(message.authToken || '');
        const claimCode = String(message.claimCode || '').trim().toUpperCase();
        if (userId || authToken) {
          const user = findUser(userId);
          if (!verifyUserCredential(user, authToken)) {
            sendSocket(socket, { type: 'error', code: 'identity_invalid', message: '保存的 Player 身份已失效，请清除身份后重新申请或使用认领码' });
            return closeSocket(socket, 1008, 'invalid identity');
          }
          session = { id: randomUUID(), userId: user.id, name: user.name, role: 'player', identityStatus: 'active', connectedAt: new Date().toISOString() };
        } else if (claimCode) {
          const claimHash = hashCredential(claimCode);
          const user = access.users.find(item => item.claimHash === claimHash && !item.disabled) || null;
          if (!user) {
            sendSocket(socket, { type: 'error', code: 'invalid_claim_code', message: '身份认领码无效或已被使用' });
            return closeSocket(socket, 1008, 'invalid claim code');
          }
          boundToken = claimUser(user, claimCode);
          await persistAccess();
          session = { id: randomUUID(), userId: user.id, name: user.name, role: 'player', identityStatus: 'active', connectedAt: new Date().toISOString() };
        } else {
          session = { id: randomUUID(), userId: null, name: sanitizeName(message.name), role: 'player', identityStatus: 'pending', connectedAt: new Date().toISOString() };
        }
      }

      session.visionSourceTokenId = null;
      session.audienceRevision = 0;
      session.resumeRevision = Number.isSafeInteger(Number(message.resumeRevision))
        ? Math.max(0, Number(message.resumeRevision))
        : null;
      session.resumeAudienceFingerprint = String(message.audienceFingerprint || '').slice(0, 80);
      const requestedVisionSource = String(message.visionSourceTokenId || '').trim();
      if (requestedVisionSource && world.state) {
        const user = session.userId ? findUser(session.userId) : null;
        if (session.role === 'gm' || canUserControlToken(world.state, requestedVisionSource, {
          user, userId: session.userId,
        })) session.visionSourceTokenId = requestedVisionSource;
      }
      sessions.set(socket, session);
      joined = true;
      clearTimeout(helloTimer);
      if (boundToken) sendSocket(socket, { type: 'identity.bound', userId: session.userId, authToken: boundToken });
      sendWelcome(socket, session, { includeWorld: session.role === 'gm' || session.identityStatus === 'active', pendingApproval: session.identityStatus === 'pending' });
      broadcastPresence();
      broadcastAccessSnapshots();
      return;
    }

    const session = sessions.get(socket);
    if (!session) return closeSocket(socket, 1008, 'session missing');

    if (message?.type === 'portal.request') {
      const gm = [...sessions].find(([, client]) => client.role === 'gm')?.[0];
      const request = { socket, gm, sceneId: message.sceneId, portalId: message.portalId, tokenIds: message.tokenIds };
      try {
        const { portal, movers, world: current, group, groupKey } = checkPortalRequest(request);
        request.groupKey = groupKey;
        request.groupId = group?.id;
        if (!gm) return portalNotice(socket, '需要 GM 在线确认', 'portal_no_gm');
        if (pendingPortal) return portalNotice(socket, '已有进出申请待确认', 'portal_request_pending');
        request.id = randomUUID();
        request.expires = Date.now() + 60000;
        request.timer = setTimeout(() => endPortalRequest('申请已过期，请重新申请', 'portal_expired'), 60000);
        pendingPortal = request;
        const names = movers.map(t => current.actors.find(a => a.id === t.actorId)?.name || t.id);
        const change = group ? `仅切换「${group.name}」分队场景` : '切换全桌场景';
        sendSocket(gm, { type: 'portal.review', requestId: request.id,
          message: `${session.name} 申请「${portal.label || portal.name || portal.id}」。移动 ${names.join('、')} 和随行伙伴，并${change}？` });
        return portalNotice(socket, '已申请，等待 GM 确认');
      } catch (error) { return portalNotice(socket, error.message, error.code || 'portal_invalid'); }
    }

    if (message?.type === 'portal.review') {
      if (session.role !== 'gm' || !pendingPortal || pendingPortal.gm !== socket || pendingPortal.id !== message.requestId) {
        return portalNotice(socket, '申请已失效或无权审批', 'portal_review_denied');
      }
      if (Date.now() >= pendingPortal.expires) { endPortalRequest('申请已过期', 'portal_expired'); return; }
      if (message.approved !== true) { endPortalRequest('GM 已拒绝本次进出申请', 'portal_rejected'); return; }
      const request = endPortalRequest();
      try {
        const context = checkPortalRequest(request);
        if (!context.group) includePortalCompanions({ ...context, sourceTokens: context.sourceScene.tokens,
          actorsById: new Map(context.world.actors.map(a => [a.id, a])) });
        let { ops, result } = await planScenePortalTransfer({ ...context, loadPortalMap: mapPackage => visionMapForScene({ mapPackage }) });
        if (!sessions.has(request.socket) || !sessions.has(socket) || Date.now() >= request.expires)
          operationDenied('portal_expired', '进出申请已失效');
        if (context.group) {
          const { sourceSceneId: sceneId, targetSceneId, migratedTokens } = result;
          const tokenIds = migratedTokens.map(t => t.tokenId);
          const { activeSceneId, sceneRouting } = context.world;
          const destination = context.world.scenes.find(s => s.id === targetSceneId);
          if (migratedTokens.some(moved => !moved.reused && destination?.tokens.some(t => t.id === moved.tokenId)))
            operationDenied('party_token_conflict', '目标场景存在同标识棋子，无法安全转移');
          const retained = [activeSceneId, sceneRouting.homeSceneId, ...sceneRouting.groups.flatMap(g =>
            g === context.group ? [g.homeSceneId] : [g.homeSceneId, g.sceneId])];
          ops = ops.filter(op => op.type !== 'scene.delete' || !retained.includes(op.payload.sceneId))
            .map(op => op.type !== 'scene.activate' ? op : { type: 'scene.party',
              payload: { action: 'portal', groupId: context.group.id, sceneId, targetSceneId, tokenIds } });
        }
        message = { type: 'world.operation', operationId: request.id, baseRevision: world.revision, operations: ops,
          _documentBatch: true, [portalOrigin]: request.socket };
      } catch (error) {
        portalNotice(socket, error.message, error.code || 'portal_invalid');
        return portalNotice(request.socket, '进出条件已变化，请重新申请', error.code || 'portal_invalid');
      }
    }

    if (message?.type === 'document.batch') {
      try {
        const documentEnvelope = assertDocumentBatchMessage(message);
        message = {
          type: 'world.operation',
          operationId: documentEnvelope.operationId,
          baseRevision: documentEnvelope.baseRevision,
          operations: documentWritesToWorldOperations(documentEnvelope.writes),
          _documentBatch: true,
        };
      } catch (error) {
        return sendWorldOperationDenied(socket, message, error?.code || 'invalid_document_operation', error?.message);
      }
    }

    if (message?.type === 'access.request') return sendAccessSnapshot(socket);
    if (message?.type === 'access.invite.request') {
      if (session.role !== 'gm') return sendSocket(socket, { type: 'error', code: 'gm_only', message: '只有主持人可查看邀请' });
      const port = server.address().port;
      const urls = HOST === '0.0.0.0' || HOST === '::' ? networkUrls(port) : [];
      return sendSocket(socket, { type: 'access.invite', joinCode: PLAYER_JOIN_CODE, urls });
    }

    if (message?.type === 'access.self.default') {
      if (session.role !== 'player' || session.identityStatus !== 'active') return sendSocket(socket, { type: 'error', code: 'identity_required', message: '需要正式 Player 身份' });
      const user = findUser(session.userId);
      const actorId = String(message.actorId || '').trim();
      if (actorId && user?.ownership?.[actorId] !== OWNERSHIP.OWNER) return sendSocket(socket, { type: 'error', code: 'actor_not_owned', message: '默认角色必须是你拥有 OWNER 权限的 Actor' });
      updateUserRecord(user, { defaultActorId: actorId || null });
      await persistAccess();
      refreshOnlineUser(user.id);
      broadcastPresence();
      broadcastAccessSnapshots();
      return;
    }

    if (message?.type === 'access.actor-ownership.update') {
      const operationId = String(message.operationId || '').trim().slice(0, 160);
      const deny = (code, detail) => sendSocket(socket, {
        type: 'access.actor-ownership.denied', operationId, code, message: detail,
        revision: Math.max(0, Number(access.revision) || 0),
      });
      if (session.role !== 'gm') return deny('gm_only', '只有 GM 可以管理 Actor 权限');
      if (!operationId) return deny('operation_id_required', '权限更新缺少 operationId');
      if (Number(message.baseRevision) !== Math.max(0, Number(access.revision) || 0)) {
        return deny('access_revision_conflict', '权限目录已变化，请刷新后重试');
      }
      const actorId = String(message.actorId || '').trim().slice(0, 160);
      const knownActors = new Set(actorCatalogFromWorld(world.state).map(actor => String(actor.id)));
      if (!actorId || !knownActors.has(actorId)) return deny('actor_not_found', 'Actor 不存在或权限目录尚未同步');
      const changes = Array.isArray(message.changes) ? message.changes : [];
      if (!changes.length || changes.length > 128) return deny('invalid_changes', '权限更新必须包含 1-128 项变化');
      const next = structuredClone(access);
      const changedUserIds = new Set();
      for (const change of changes) {
        const userId = String(change?.userId || '').trim();
        const level = String(change?.level || 'none').toLowerCase();
        const user = next.users.find(item => String(item.id) === userId);
        if (!user) return deny('user_not_found', `Player User ${userId || '(missing)'} 不存在`);
        if (!Object.values(OWNERSHIP).includes(level)) return deny('invalid_ownership', `无效 Actor 权限：${level}`);
        if (String(user.defaultActorId || '') === actorId && level !== OWNERSHIP.OWNER) {
          return deny('default_actor_owner_required', `${user.name} 的默认角色必须保持 OWNER`);
        }
        if (level === OWNERSHIP.NONE) delete user.ownership[actorId];
        else user.ownership[actorId] = level;
        user.updatedAt = new Date().toISOString();
        changedUserIds.add(userId);
      }
      next.revision = Math.max(0, Number(access.revision) || 0) + 1;
      await persistAccess(next);
      access = next;
      for (const userId of changedUserIds) refreshOnlineUser(userId);
      broadcastAccessSnapshots();
      sendSocket(socket, {
        type: 'access.actor-ownership.ack', operationId, actorId,
        revision: access.revision,
        results: changes.map(change => ({ userId: String(change.userId), level: String(change.level).toLowerCase() })),
      });
      return;
    }

    if (message?.type?.startsWith('access.user.')) {
      if (session.role !== 'gm') return sendSocket(socket, { type: 'error', code: 'gm_only', message: '只有 GM 可以管理 Player 身份与角色权限' });

      if (message.type === 'access.user.decline' || message.type === 'access.user.approve') {
        const pendingSocket = socketForSessionId(String(message.sessionId || ''));
        const pendingSession = pendingSocket ? sessions.get(pendingSocket) : null;
        if (!pendingSession || pendingSession.identityStatus !== 'pending') return sendSocket(socket, { type: 'error', code: 'pending_not_found', message: '待批准玩家已离线或不存在' });
        if (message.type === 'access.user.decline') {
          sendSocket(pendingSocket, { type: 'error', code: 'join_declined', message: '主持人未批准这次申请。请联系主持人后重新加入。' });
          closeSocket(pendingSocket, 1008, 'request declined');
          return;
        }
        const cleaned = cleanOwnershipForWorld(message.ownership, message.defaultActorId);
        const created = createBoundUser({
          name: uniqueUserName(message.name || pendingSession.name),
          ...cleaned,
          placementGrants: message.placementGrants,
          canSeeMonsterHealth: message.canSeeMonsterHealth,
        });
        access.users.push(created.user);
        await persistAccess();
        pendingSession.userId = created.user.id;
        pendingSession.name = created.user.name;
        pendingSession.identityStatus = 'active';
        sendSocket(pendingSocket, { type: 'identity.bound', userId: created.user.id, authToken: created.authToken });
        sendWelcome(pendingSocket, pendingSession, { includeWorld: true });
        sendSocket(socket, { type: 'access.notice', message: `已批准 Player：${created.user.name}` });
        broadcastPresence();
        broadcastAccessSnapshots();
        return;
      }

      if (message.type === 'access.user.create') {
        const cleaned = cleanOwnershipForWorld(message.ownership, message.defaultActorId);
        const created = createClaimableUser({
          name: uniqueUserName(message.name || 'Player'),
          ...cleaned,
          placementGrants: message.placementGrants,
          canSeeMonsterHealth: message.canSeeMonsterHealth,
        });
        access.users.push(created.user);
        await persistAccess();
        sendSocket(socket, { type: 'access.claim', user: publicUser(created.user), claimCode: created.claimCode, message: '认领码只显示这一次，请发给对应玩家。' });
        broadcastAccessSnapshots();
        return;
      }

      if (message.type === 'access.user.update') {
        const user = findUser(message.userId);
        if (!user) return sendSocket(socket, { type: 'error', code: 'user_not_found', message: 'Player User 不存在' });
        const cleaned = cleanOwnershipForWorld(message.ownership ?? user.ownership, message.defaultActorId ?? user.defaultActorId);
        updateUserRecord(user, {
          name: uniqueUserName(message.name ?? user.name, user.id),
          ownership: cleaned.ownership,
          defaultActorId: cleaned.defaultActorId,
          placementGrants: message.placementGrants ?? user.placementGrants,
          canSeeMonsterHealth: message.canSeeMonsterHealth,
          disabled: message.disabled ?? user.disabled,
          lineOfSightOverride: message.lineOfSightOverride,
        });
        await persistAccess();
        refreshOnlineUser(user.id);
        broadcastPresence();
        broadcastAccessSnapshots();
        return;
      }

      if (message.type === 'access.user.reset-claim') {
        const user = findUser(message.userId);
        if (!user) return sendSocket(socket, { type: 'error', code: 'user_not_found', message: 'Player User 不存在' });
        const claimCode = resetUserClaim(user);
        await persistAccess();
        for (const [clientSocket, clientSession] of sessions) {
          if (clientSession.userId === user.id) {
            sendSocket(clientSocket, { type: 'error', code: 'identity_reissued', message: 'GM 已重新签发你的身份，请使用新的认领码重新登录' });
            closeSocket(clientSocket, 1008, 'identity reissued');
          }
        }
        sendSocket(socket, { type: 'access.claim', user: publicUser(user), claimCode, message: '新的认领码只显示这一次，旧浏览器身份已失效。' });
        broadcastAccessSnapshots();
        return;
      }

      if (message.type === 'access.user.delete') {
        const userId = String(message.userId || '');
        const index = access.users.findIndex(user => user.id === userId);
        if (index < 0) return sendSocket(socket, { type: 'error', code: 'user_not_found', message: 'Player User 不存在' });
        access.users.splice(index, 1);
        await persistAccess();
        refreshOnlineUser(userId);
        broadcastPresence();
        broadcastAccessSnapshots();
        return;
      }
    }

    if (message?.type === 'vision.source.set') {
      if (session.role !== 'gm' && session.identityStatus !== 'active') {
        return sendSocket(socket, { type: 'vision.source.denied', code: 'identity_required', message: 'Active identity required' });
      }
      const tokenId = message.tokenId == null ? '' : String(message.tokenId).trim();
      if (tokenId && !sessionControlsToken(session, tokenId)) {
        return sendSocket(socket, { type: 'vision.source.denied', code: 'vision_source_not_controlled', message: 'Vision source is not controlled by this user' });
      }
      const beforeState = world.state;
      const previousSource = session.visionSourceTokenId;
      session.visionSourceTokenId = tokenId || null;
      const vision = tokenId ? describeVisionForToken(sceneOperationState(
        resolveSceneContext(world.state.preferences.worldV2, session).sceneId), tokenId) : null;
      if (vision?.partyId) {
        const operationId = `vision-${randomUUID()}`;
        let nextWorld;
        try {
          const now = new Date().toISOString();
          const state = { ...world.state, preferences: { ...world.state.preferences,
            worldV2: { ...world.state.preferences.worldV2, updatedAt: now } } };
          nextWorld = { ...world, revision: world.revision + 1, updatedAt: now, state,
            exploration: queueSourceCircle(world.exploration, state, vision, `${operationId}:0`, world.revision + 1) };
          assertCanonicalWorldState(state);
          await persistWorldCommit(nextWorld, beforeState, operationId);
        } catch (error) {
          session.visionSourceTokenId = previousSource;
          return sendSocket(socket, { type: 'vision.source.denied', code: error.code || 'persist_failed', message: error.message });
        }
        const baseRevision = world.revision;
        world = nextWorld;
        broadcastOperationCommit({ beforeState, afterState: world.state, operationId,
          baseRevision, revision: world.revision, updatedAt: world.updatedAt,
          results: [], originSessionId: session.id });
      }
      sendSocket(socket, {
        type: 'vision.source.ack', tokenId: session.visionSourceTokenId,
        revision: world.revision, audienceRevision: session.audienceRevision,
      });
      sendAudienceSnapshot(socket, session, 'vision.source.set');
      kickExploration();
      return;
    }

    if (message?.type === 'dice.roll') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `dice-${randomUUID()}`;
      const denyDice = (code, detail) => sendSocket(socket, {
        type: 'dice.roll.denied', operationId, code, message: detail,
      });
      if (session.role !== 'gm' && session.identityStatus !== 'active') {
        return denyDice('identity_pending', '等待 GM 批准身份后才能掷骰');
      }
      if (!world.state) {
        return denyDice('world_uninitialized', 'World 尚未初始化，无法执行掷骰');
      }
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      if (completed) {
        const blindDuplicate = message.blind === true;
        return sendSocket(socket, {
          type: 'dice.roll.ack',
          operationId,
          blind: blindDuplicate,
          revision: world.revision,
          committedRevision: completed.revision,
          duplicate: true,
          ...(blindDuplicate && session.role !== 'gm' ? { redacted: true } : {}),
        });
      }
      const expression = typeof message.expression === 'string' ? message.expression.trim() : '';
      if (!expression || expression.length > 200) {
        return denyDice('invalid_dice_expression', '骰子表达式不能为空或超过 200 字符');
      }
      const requestedMode = typeof message.mode === 'string' ? message.mode.trim() : 'auto';
      const mode = requestedMode === 'auto' || DICE_MODES.includes(requestedMode) ? requestedMode : 'auto';
      const parseOptionalNumber = (raw, min, max, labelText) => {
        if (raw === null || raw === undefined || raw === '') return null;
        const num = Number(raw);
        if (!Number.isFinite(num) || num < min || num > max) {
          throw Object.assign(new Error(`${labelText}超出允许范围`), { code: 'invalid_dice_options' });
        }
        return num;
      };
      let rollResult;
      let label;
      let blind;
      let chatText;
      let chatData;
      try {
        const target = parseOptionalNumber(message.target, -1_000_000, 1_000_000, '目标值');
        const rawThreshold = parseOptionalNumber(message.threshold, 2, 10, '成功阈值');
        const threshold = rawThreshold !== null ? Math.floor(rawThreshold) : null;
        const explodeOnTen = message.explodeOnTen === undefined ? undefined : message.explodeOnTen === true;
        const extraSuccessOnTen = message.extraSuccessOnTen === true;
        label = typeof message.label === 'string'
          ? message.label.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80)
          : '';
        blind = message.blind === true;
        rollResult = rollWithRules(expression, {
          ruleset: serverRuleset,
          mode,
          target,
          threshold,
          explodeOnTen,
          extraSuccessOnTen,
          rng: randomInt,
        });
        const cleanMeta = raw => (typeof raw === 'string'
          ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
          : '');
        const tokenId = cleanMeta(message.tokenId);
        const actorId = cleanMeta(message.actorId);
        const rollKind = cleanMeta(message.rollKind);
        chatText = formatRollSummary(rollResult, { label, blind });
        chatData = {
          kind: 'dice-roll',
          visibility: blind ? 'gm' : 'public',
          ...(label ? { label } : {}),
          ...(tokenId ? { tokenId } : {}),
          ...(actorId ? { actorId } : {}),
          ...(rollKind ? { rollKind } : {}),
          roll: rollResult,
          evaluation: rollResult.evaluation,
        };
      } catch (error) {
        return denyDice(error?.code || 'invalid_dice_expression', error?.message || '掷骰失败');
      }

      let applied;
      try {
        const now = new Date().toISOString();
        applied = await applyWorldOperationsAsync(world.state, [{
          type: 'chat.append',
          payload: { event: 'roll', text: chatText, data: chatData, channel: 'scene' },
        }], {
          now,
          seedSceneTriggers,
          isCanonicalData: assertCanonicalWorldState.isImmutableData,
          trustedOperationHooks: true,
          ruleset: serverRuleset,
          userId: session.userId,
          sessionId: session.id,
          source: { role: session.role, userId: session.userId, authoritativeDice: true },
          createChatMessage(input) {
            return {
              id: randomUUID(),
              type: 'roll',
              text: input.text,
              createdAt: now,
              sender: {
                id: session.userId || session.id,
                name: publicSession(session).name,
                role: session.role,
              },
              data: structuredClone(chatData),
            };
          },
        });
        assertCanonicalWorldState(applied.state);
      } catch (error) {
        return denyDice(error?.code || 'dice_commit_failed', error?.message || '掷骰记录保存失败');
      }

      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
        state: applied.state,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, applied.results),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyDice(error?.code === 'state_too_large' ? error.code : 'persist_failed', error?.message || '掷骰结果未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, applied.results);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: applied.results,
        originSessionId: session.id,
      });
      const ghostDiceHint = blind ? buildGhostDiceHint(rollResult, publicSession(session).name) : null;
      if (blind && ghostDiceHint && ghostDiceHint.dice.length) {
        const sceneId = resolveSceneContext(world.state.preferences.worldV2, session).sceneId;
        for (const [peerSocket, peerSession] of sessions) {
          if (peerSession.role === 'gm' || peerSession.identityStatus !== 'active') continue;
          if (!sameSceneAudience(peerSession, sceneId)) continue;
          sendSocket(peerSocket, {
            type: 'dice.ghost',
            operationId,
            revision: world.revision,
            ghostDiceHint,
          });
        }
      }
      return sendSocket(socket, {
        type: 'dice.roll.ack',
        operationId,
        blind,
        revision: world.revision,
        ...(blind && session.role !== 'gm' ? { redacted: true, ghostDiceHint } : { result: rollResult }),
      });
    }

    if (message?.type === 'action.ground.preview') {
      const operationId=String(message.operationId||'').slice(0,160);
      const deny=(code,detail)=>sendSocket(socket,{type:'action.ground.preview.denied',operationId,code,message:detail});
      if(!world.state || session.role!=='gm' && session.identityStatus!=='active')
        return deny('identity_pending','请先连接已获授权的场景。');
      const payload=message.payload;
      if(!payload?.ground || payload.resolutionId!=null || payload.groundGuard!=null)
        return deny('invalid_spell_ground','请重新选择地图法术和落点。');
      try {
        const scope=resolveSceneContext(world.state.preferences.worldV2,session);
        assertCurrentScene(scope,payload.sceneId,true);
        authorizeOperations(session,[{type:'scene.spell.cast',payload}],scope);
        const access=spellContextForSession(session,payload.casterTokenId);
        if(session.role!=='gm' && !access.spellVisibleTokenIds?.has(payload.casterTokenId))
          return deny('action_caster_forbidden','无法使用该施法者。');
        const {ground,targetIds,errors}=previewSpellCast(sceneOperationState(scope.sceneId),payload,{
          mapPackage:visionMapForScene(scope.scene),ruleset:serverRuleset,
          source:{role:session.role,userId:session.userId},...access});
        return sendSocket(socket,{type:'action.ground.preview.ack',operationId,ground,targetIds,errors});
      }catch(error){
        return deny(error.code||'invalid_spell_ground',error.message||'无法核对施法落点。');
      }
    }

    if (message?.type === 'action.cast') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `action-${randomUUID()}`;
      const denyCast = (code, detail) => sendSocket(socket, {
        type: 'action.cast.denied', operationId, code, message: detail,
      });
      if (session.role !== 'gm' && session.identityStatus !== 'active') {
        return denyCast('identity_pending', '等待 GM 批准身份后才能施放技能');
      }
      if (!world.state) {
        return denyCast('world_uninitialized', 'World 尚未初始化，无法施放技能');
      }
      if (message.ground!=null || message.groundGuard!=null || message.groundAvoidIds!=null)
        return denyCast('invalid_spell_ground','请通过地图施法入口核对落点。');
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      // The bounded transport cache can expire before a delayed retry. Only
      // return the original minimal acknowledgement to its current audience.
      const stored = world.state.preferences.worldV2?.resolutionBook?.find(r=>r.request?.operationId===operationId);
      if (completed||stored) {
        const record = stored?{action:'action.cast',sceneId:stored.sceneId,resolutionId:stored.id,status:stored.status}:completed.results?.[0] || {};
        if (session.role !== 'gm' && (record.action !== 'action.cast' || !sameSceneAudience(session, record.sceneId)
          || !stored?.request?.userId || stored.request.userId !== session.userId
          || !sessionControlsToken(session,stored.request.casterTokenId)))
          return denyCast('scene_not_active', '操作与当前场景不一致');
        return sendSocket(socket, {
          type: 'action.cast.ack',
          operationId,
          duplicate: true,
          revision: world.revision,
          committedRevision: stored?.request.revision??completed?.revision,
          resolutionId: record.resolutionId || null,
          status: record.status || null,
        });
      }

      const canonicalWorld = world.state.preferences?.worldV2;
      let scope;
      try {
        scope = resolveSceneContext(canonicalWorld, session, { sceneId: message.sceneId, activeOnly: true });
      } catch (error) {
        return denyCast(error.code, error.message);
      }
      const castState = sceneOperationState(scope.sceneId);
      const activeMap = visionMapForScene(scope.scene) || { metersPerUnit: 1, features: [] };
      const weaponCast = message.weaponRef !== undefined;
      const temporaryCost = message.situationalModifiers?.resourceCost;
      if (message.resourceCost !== undefined || temporaryCost !== undefined && !weaponCast)
        return denyCast('invalid_attack_resource', '临时修正消耗仅支持单次普通攻击');
      const precise = session.role !== 'gm' && (weaponCast || canonicalWorld.sceneRouting || activeMap.floors?.length > 1)
        ? spellContextForSession(session, message.casterTokenId).spellVisibleTokenIds : null;
      const activeScene = precise ? { ...scope.scene, tokens: scope.scene.tokens.filter(token => precise.has(token.id)) } : scope.scene;
      const actorsById = new Map((canonicalWorld.actors || []).map(actor => [String(actor.id), actor]));

      const casterTokenId = message.casterTokenId == null || message.casterTokenId === ''
        ? null
        : String(message.casterTokenId).trim();
      const casterToken = casterTokenId
        ? (activeScene.tokens || []).find(item => String(item.id) === casterTokenId) || null
        : null;
      if (casterTokenId && !casterToken) {
        return denyCast('caster_not_found', `施放者棋子不存在：${casterTokenId}`);
      }
      if (session.role !== 'gm') {
        if (!casterToken || !sessionControlsToken(session, casterToken.id, scope)) {
          return denyCast('action_caster_forbidden', '你没有控制该施放者棋子的权限');
        }
      }
      const combat = castState.preferences?.combatSystem?.combat;
      const offTurn = session.role !== 'gm' && combat?.state === 'active' &&
        String(currentCombatTokenId(castState) || '') !== String(casterToken.id);
      const locked = () => denyCast('combat_turn_locked', '当前不是你的回合，仅可使用有效的反应或借机攻击');
      if (offTurn && !(weaponCast && message.situationalModifiers?.opportunity === true &&
          combat.combatants.some(c => c.tokenId === casterToken.id))) return locked();
      let casterActor = null;
      if (casterToken) {
        try {
          casterActor = resolveTokenActor(
            { ...canonicalWorld, activeSceneId: activeScene.id },
            casterToken.id,
            { ruleset: serverRuleset },
          )?.actor || actorsById.get(String(casterToken.actorId)) || null;
        } catch {
          if (weaponCast) return denyCast('caster_not_found', '无法解析当前攻击者的角色数据');
          casterActor = actorsById.get(String(casterToken.actorId)) || null;
        }
      }

      const availableAction = id => {
        for (const list of [casterActor?.system?.actions, canonicalWorld.actions, serverRuleset?.actions?.presets]) {
          const matched = Array.isArray(list) && list.find(a => String(a?.id) === id);
          if (matched) return matched;
        }
        return null;
      };
      const explicitTargetIds = Array.isArray(message.targetIds)
        ? message.targetIds.map(String).slice(0, 64)
        : (message.targetId ? [String(message.targetId)] : []);
      let actionDef = null;
      if (weaponCast) {
        try {
          actionDef = prepareWeaponCast(message, { world: canonicalWorld, scene: activeScene, mapPackage: activeMap,
            casterToken, casterActor, ruleset: serverRuleset, role: session.role, targetIds: explicitTargetIds });
        } catch (error) {
          return denyCast(error.code || 'invalid_weapon_options', error.message);
        }
      } else if (typeof message.actionId === 'string' && message.actionId.trim()) {
        const actionId = message.actionId.trim();
        const matched = availableAction(actionId);
        if (!matched) return denyCast('action_not_found', `未找到技能定义或预设：${actionId}`);
        const validated = validateActionDefinition(matched);
        if (!validated.valid) return denyCast('invalid_action', validated.errors.join('; '));
        actionDef = validated.action;
      } else if (message.action && typeof message.action === 'object') {
        const validated = validateActionDefinition(message.action);
        if (!validated.valid) return denyCast('invalid_action', validated.errors.join('; '));
        actionDef = validated.action;
        // A player can send an ad-hoc action, but permanent map edits require
        // the terrain settings and footprint from a registered action.
        if (session.role !== 'gm' && message.terrainEnabled !== false && destructiveAreaAction(actionDef) &&
            !isSupportedSpell(actionDef, serverRuleset)) {
          const stored = availableAction(actionDef.id);
          const trusted = stored && validateActionDefinition(stored);
          if (!trusted?.valid || !trusted.action.terrain.enabled)
            return denyCast('action_terrain_forbidden', '请由 GM 先为此动作启用地形破坏');
          actionDef = trusted.action;
        }
      } else {
        return denyCast('invalid_action', '必须提供 actionId 或 action 定义');
      }

      if (isManagedCardAction(actionDef.id) &&
          serverRuleset.actor.ruleCards.pack.active.fromAction(casterActor?.system?.actions?.find(a => a.id === actionDef.id) || actionDef)?.type === 'ability') {
        return denyCast('card_cast_required', '请用主动卡入口释放，系统将自动核对消耗和目标');
      }
      const maneuver = serverRuleset.actions?.maneuverProfile?.(actionDef, casterActor);
      if (maneuver) {
        if (!casterToken || explicitTargetIds.length !== 1)
          return denyCast('invalid_action_target', '请指定战技施动者和一个目标');
        if (session.role !== 'gm') {
          const allowed = [casterActor?.system?.actions,canonicalWorld.actions,serverRuleset.actions?.presets]
            .some(list => Array.isArray(list) && list.some(a => a.id === maneuver.id));
          const visible = precise || spellContextForSession(session, casterToken.id).spellVisibleTokenIds;
          if (!allowed || !visible?.has(explicitTargetIds[0]))
            return denyCast('invalid_action_target', '请选择已获得的战技和可见目标');
        }
        actionDef = maneuver;
      }
      // Legacy single-floor area and multi-target actions follow the same
      // selection rules as routed scenes. Otherwise a hidden bystander changes
      // both the ACK shape and whether the combat message is projected.
      // Old single-target sheets can cast before selecting a vision source.
      // Compute a one-off view from the already authorized caster. A known ID
      // or a public token alone is not evidence of precise visibility.
      const legacyDirect = session.role !== 'gm' && !precise && !session.visionSourceTokenId
        && actionDef.targeting?.mode === 'single' && explicitTargetIds.length === 1
        && casterToken?.placement === 'map' && casterToken.vision?.enabled !== false && !casterToken.hidden;
      const viewer = legacyDirect ? { ...session, visionSourceTokenId: casterTokenId } : session;
      const selectable = precise || (session.role !== 'gm'
        ? spellContextForSession(viewer, casterTokenId).spellVisibleTokenIds : null);
      if (selectable && explicitTargetIds.some(id => !selectable.has(id))) return denyCast('invalid_action_target', '请选择当前场景可见棋子');
      const targetScene = !precise && selectable ? { ...activeScene, tokens: activeScene.tokens.filter(t => selectable.has(t.id)) } : activeScene;
      const opportunity = weaponCast && isOpportunity(serverRuleset, actionDef, message.situationalModifiers);
      if (offTurn && !opportunity) return locked();
      const validPoint = raw => (
        raw && typeof raw === 'object' && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y))
          ? { x: Number(raw.x), y: Number(raw.y) }
          : null
      );
      const resolutionMode = canonicalWorld?.settings?.combatResolutionMode === 'gm-review'
        ? 'gm-review'
        : 'auto';
      const now = new Date().toISOString();
      const resolutionId = `res-${randomUUID()}`;
      const actorInfo = {
        id: session.userId || session.id,
        name: publicSession(session).name,
        role: session.role,
      };

      if (message.consumeResource === false && session.role !== 'gm') {
        return denyCast('action_cost_override_forbidden', '只有 GM 可以手动免除费用');
      }
      const consumeResource = message.consumeResource !== false;
      const forceConsume = session.role === 'gm' && message.forceConsume === true;
      const forceInfiniteAmmo = session.role === 'gm' && message.forceInfiniteAmmo === true;
      const perShotOverride = message.perShotOverride !== undefined && message.perShotOverride !== null && Number(message.perShotOverride) >= 1
        ? Math.max(1, Math.floor(Number(message.perShotOverride)))
        : null;
      const situationalModifiers = maneuver && session.role !== 'gm' ? null : normalizeSituationalModifiers(message.situationalModifiers);
      const castOrigin = weaponCast || maneuver || (session.role !== 'gm' && destructiveAreaAction(actionDef)) ? casterToken : validPoint(message.origin);
      const castTargetPoint = validPoint(message.targetPoint);
      const castHeadingDeg = Number.isFinite(Number(message.headingDeg)) ? Number(message.headingDeg) : null;

      // 先校验目标与落点射程，严禁在超射程时扣减法术位/资源或生成战报
      // Range increments remain on the stored action for the attack roll.
      // Only the reach test needs the ruleset's maximum effective range.
      const reach = weaponCast ? serverRuleset.actions?.weaponRange?.(actionDef, casterActor) : null;
      const precheckTargets = resolveActionTargets({
        action: reach == null ? actionDef : { ...actionDef, rangeMeters: reach },
        geometryOnly: true,
        casterToken,
        casterActor,
        origin: castOrigin,
        targetPoint: castTargetPoint,
        headingDeg: castHeadingDeg,
        explicitTargetIds,
        scene: targetScene,
        actorsById,
        mapPackage: activeMap,
      });
      const quickSpell = isSupportedSpell(actionDef, serverRuleset);
      if (!quickSpell && precheckTargets.targetPointOutOfRange) {
        return denyCast('target_out_of_range', '落点超出技能射程');
      }
      if (!quickSpell && explicitTargetIds.length > 0 && precheckTargets.outOfRangeTargetIds?.length > 0 && precheckTargets.targets.length === 0) {
        return denyCast('target_out_of_range', '目标超出技能射程');
      }
      if (weaponCast && precheckTargets.targets.length !== 1)
        return denyCast('invalid_weapon_target', '该武器无法攻击此目标，请重新选择');

      let finalState;
      let finalResolution;
      let summary = null;
      try {
        if (quickSpell) {
          const applied = applySpellCastToState(castState, {
            sceneId: scope.sceneId, casterTokenId, spellId: actionDef.id, resolutionId, targetIds: explicitTargetIds,
            forceTurnAction: message.forceTurnAction === true,
            castingSourceId: message.castingSourceId, preparedSlotId: message.preparedSlotId, energyType: message.energyType, effectChoice:message.effectChoice,
            repeatOf:message.repeatOf, projectiles:message.projectiles, meteors:message.meteors, sharpDiscs:message.sharpDiscs,
            focusedTargetId:message.focusedTargetId,excludedTargetIds:message.excludedTargetIds,
            metamagic: message.metamagic, slotLevel: message.slotLevel, heighten: message.heighten, prepareOnCast: message.prepareOnCast,
            targetPoint: castTargetPoint, headingDeg: castHeadingDeg,
            terrainEnabled: message.terrainEnabled === true, includeAllies: message.includeAllies,
          }, { ruleset: serverRuleset, mapPackage: activeMap, now, spellModifiers: situationalModifiers,
            source: { role: session.role, userId: session.userId }, ...spellContextForSession(session, casterTokenId) });
          finalState = applied.state;
          finalResolution = structuredClone(applied.resolution);
          summary = applied.summary;
        } else {
          let baseState = castState;
          let resourceConsumed = null;
          let temporaryReceipt;
          if (consumeResource || temporaryCost) {
            const consumed = consumeCasterResourceInState(castState, {
              casterTokenId: casterToken ? String(casterToken.id) : null,
              casterActorId: casterActor?.id ? String(casterActor.id) : null,
              action: actionDef,
              temporaryCost,
              waiveCost: !consumeResource,
              force: forceConsume,
              ruleset: serverRuleset,
              perShotOverride,
              forceInfiniteAmmo,
            });
            baseState = consumed.state;
            resourceConsumed = consumed.resourceConsumed;
            temporaryReceipt = consumed.temporaryCost;
          }
          const protectionLedger = new Map();
          const pipelineResult = executeActionPipeline({
            action: actionDef,
            casterToken,
            casterActor,
            origin: castOrigin,
            targetPoint: castTargetPoint,
            headingDeg: castHeadingDeg,
            explicitTargetIds,
            scene: targetScene,
            terrainScene: scope.scene,
            actorsById,
            statusDefinitions: canonicalWorld.statusDefinitions || [],
            ruleset: serverRuleset,
            rng: randomInt,
            mapPackage: activeMap,
            terrainEnabled: typeof message.terrainEnabled === 'boolean' ? message.terrainEnabled : undefined,
            situationalModifiers,
            context: { role: session.role, userId: session.userId, protectionLedger },
          });
          if (consumeResource && protectionLedger.has('strike')) {
            const paid = {state:baseState,resourceConsumed};
            spendAttackCharges(paid,casterToken?.id,protectionLedger,serverRuleset);
            resourceConsumed = paid.resourceConsumed;
          }
          const pendingData = buildActionResolutionData(pipelineResult, {
            resolutionId,
            temporaryCost: temporaryReceipt,
            status: resolutionMode === 'gm-review' ? 'pending' : 'applied',
            mode: resolutionMode,
          });
          pendingData.sceneId = scope.sceneId;
          if (resourceConsumed) pendingData.resourceConsumed = resourceConsumed;

          if (baseState === castState) baseState = structuredClone(castState);
          prepareReactions(baseState, pendingData, {
            ruleset: serverRuleset, mapPackage: activeMap, force: message.forceTurnAction === true,
            turnKind: opportunity ? 'opportunity' : serverRuleset.combat?.turnActionKind?.(actionDef),
            meleeTargetId: weaponCast && actionDef.check?.attackType === 'melee' ? explicitTargetIds[0] : null,
          });
          if (pendingData.status !== 'pending') {
            const appliedAction = applyActionResolutionToState(baseState, pendingData, {
              now,
              ruleset: serverRuleset,
              mapPackage: activeMap,
              source: { role: session.role, userId: session.userId, authoritativeAction: true },
              resolvedBy: actorInfo,
            });
            finalState = appliedAction.state;
            finalResolution = appliedAction.resolution;
            summary = appliedAction.summary;
          } else {
            finalState = structuredClone(baseState);
            finalResolution = pendingData;
          }

          finalState.preferences.chatSystem = finalState.preferences.chatSystem && typeof finalState.preferences.chatSystem === 'object'
            ? finalState.preferences.chatSystem
            : { schemaVersion: 1, messages: [] };
          const chatMessages = Array.isArray(finalState.preferences.chatSystem.messages)
            ? finalState.preferences.chatSystem.messages
            : [];
          chatMessages.push({
            id: randomUUID(),
            type: 'combat',
            text: formatActionSummaryText(finalResolution),
            createdAt: now,
            sender: actorInfo,
            data: structuredClone(finalResolution),
          });
          retainChat(chatMessages);
          finalState.preferences.chatSystem.messages = chatMessages;
        }
        retainResolution(finalState.preferences.worldV2,finalResolution,{
          operationId,revision:world.revision+1,
          ...(session.role!=='gm'&&{userId:session.userId,casterTokenId}),
        });
        restoreSceneSelection(finalState);
        assertCanonicalWorldState(finalState);
      } catch (error) {
        return denyCast(error?.code || 'action_cast_failed', error?.message || '技能施放失败');
      }

      const opResults = [{ action: 'action.cast', sceneId: scope.sceneId, resolutionId, status: finalResolution.status, mode: resolutionMode }];
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: now,
        state: finalState,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, opResults),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyCast(error?.code === 'state_too_large' ? error.code : 'persist_failed', error?.message || '技能结果未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, opResults);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: opResults,
        originSessionId: session.id,
      });
      // The caster receives a direct acknowledgement in addition to the
      // projected chat. Never forward GM undo data or restricted HP deltas.
      if (weaponCast && session.role !== 'gm') {
        const target = finalResolution.targets?.[0];
        const visible = target && visiblePreciseToken(audienceStateFor(session), target.tokenId)
          && sessionControlsToken(session, message.casterTokenId);
        if (visible) playerAttackReceipts.set(session, { sceneId: scope.sceneId, userId: session.userId,
          casterTokenId: message.casterTokenId, targetTokenId: target.tokenId, resolutionId });
        return sendSocket(socket, {
          type: 'action.cast.ack', operationId, resolutionId, mode: resolutionMode,
          status: finalResolution.status, revision: world.revision,
          ...(visible && { rollSummary: attackRollSummary(target) }),
        });
      }
      if (session.role !== 'gm') {
        const audience = audienceStateFor(session);
        const allowed = visibleResultIds(audience);
        finalResolution = structuredClone(playerActionReceipt(finalResolution));
        delete finalResolution.undoSnapshot;
        delete finalResolution.reactionWindow;
        delete finalResolution.pendingCastStatuses;
        if ((finalResolution.targets || []).some(t => !visiblePreciseToken(audience, t.tokenId || t.targetId))) {
          // A partial target list or aggregate would reveal a hidden group.
          // Legacy single-floor direct casts can have no projected view at
          // all. Return only the caster's own action and roll for the one
          // explicitly requested opponent, never a name, card or applied HP.
          const [id] = explicitTargetIds, [target] = finalResolution.targets;
          const direct = legacyDirect && finalResolution.targets.length === 1 && String(target.tokenId || target.targetId) === id;
          finalResolution = { sceneId:scope.sceneId, resolutionId, status:finalResolution.status, mode:resolutionMode,
            ...(direct && {action:{id:actionDef.id,name:actionDef.name},targets:[{tokenId:id,totalDamage:target.totalDamage}]}) };
          summary = direct ? {} : null;
        } else for (const target of finalResolution.targets || []) {
          // A precisely visible opponent may still have a private sheet.
          // Keep the caster's own roll, never the applied HP delta.
          if (allowed.tokens.has(String(target.tokenId || target.targetId))) continue;
          delete target.beforeHealth;
          delete target.afterHealth;
          delete target.appliedDamage;
          delete target.appliedHealing;
          if (summary) {
            delete summary.totalDamageApplied;
            delete summary.totalHealingApplied;
          }
        }
      }
      return sendSocket(socket, {
        type: 'action.cast.ack',
        operationId,
        resolutionId,
        mode: resolutionMode,
        status: finalResolution.status,
        revision: world.revision,
        resolution: finalResolution,
        ...(summary ? { summary } : {}),
      });
    }

    if (message?.type === 'action.resolve') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `resolve-${randomUUID()}`;
      const denyResolve = (code, detail) => sendSocket(socket, {
        type: 'action.resolve.denied', operationId, code, message: detail,
      });
      if (session.role !== 'gm') {
        return denyResolve('action_resolve_gm_only', '只有 GM 可以审批或修改待结算战报');
      }
      if (!world.state) {
        return denyResolve('world_uninitialized', 'World 尚未初始化');
      }
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      if (completed) {
        const record = completed.results?.[0] || {};
        return sendSocket(socket, {
          type: 'action.resolve.ack',
          operationId,
          duplicate: true,
          revision: world.revision,
          committedRevision: completed.revision,
          resolutionId: record.resolutionId || null,
          status: record.status || null,
        });
      }

      const resolutionId = String(message.resolutionId || '').trim();
      const decision = String(message.decision || 'apply').trim();
      if (!resolutionId) return denyResolve('invalid_resolution_id', '缺少 resolutionId');
      if (!['apply', 'dismiss'].includes(decision)) {
        return denyResolve('invalid_decision', 'decision 必须为 apply 或 dismiss');
      }

      const now = new Date().toISOString();
      const gmInfo = {
        id: session.userId || session.id,
        name: publicSession(session).name,
        role: 'gm',
      };
      const existingMessages = world.state.preferences?.chatSystem?.messages || [];
      const targetMessageIndex = existingMessages.findIndex(item => (
        item?.type === 'combat'
        && item?.data?.kind === 'action-resolution'
        && String(item?.data?.resolutionId || '') === resolutionId
      ));
      if (targetMessageIndex < 0) {
        return denyResolve('resolution_not_found', `未找到待审批结算单：${resolutionId}`);
      }
      const targetMessage = existingMessages[targetMessageIndex];
      if (targetMessage.data?.status !== 'pending') {
        return denyResolve('resolution_already_finalized', `结算单已处理（当前状态：${targetMessage.data?.status}），禁止重复应用`);
      }

      let finalState;
      let finalResolution;
      let summary = null;
      try {
        const scope = reviewScene(session, message, targetMessage.data.sceneId);
        const reviewState = sceneOperationState(scope.sceneId);
        if (decision === 'dismiss') {
          ({ state: finalState, resolution: finalResolution } = dismissResolution(reviewState, targetMessage.data,
            { now, ruleset: serverRuleset, resolvedBy: gmInfo, allowUnrefunded: message.allowUnrefunded === true }));
          const msg = finalState.preferences.chatSystem.messages[targetMessageIndex];
          msg.data = finalResolution;
          msg.text = formatActionSummaryText(finalResolution);
        } else {
          const activeMap = visionMapForScene(scope.scene) || { metersPerUnit: 1, features: [] };
          checkGroundControl(targetMessage.data);
          const appliedAction = applyActionResolutionToState(reviewState, targetMessage.data, {
            now,
            groundAvoidIds: message.groundAvoidIds,
            ruleset: serverRuleset,
            mapPackage: activeMap,
            source: { role: 'gm', userId: session.userId, authoritativeAction: true },
            targetOverrides: message.targetOverrides || null,
            applyTerrain: typeof message.applyTerrain === 'boolean' ? message.applyTerrain : undefined,
            resolvedBy: gmInfo,
          });
          finalState = appliedAction.state;
          finalResolution = appliedAction.resolution;
          summary = appliedAction.summary;
          const msg = finalState.preferences.chatSystem.messages.find(item => String(item?.id) === String(targetMessage.id));
          if (msg) {
            msg.data = structuredClone(finalResolution);
            msg.text = formatActionSummaryText(finalResolution);
          }
        }
        retainResolution(finalState.preferences.worldV2,finalResolution);
        restoreSceneSelection(finalState);
        assertCanonicalWorldState(finalState);
      } catch (error) {
        return denyResolve(error?.code || 'action_resolve_failed', error?.message || '审批结算失败');
      }

      const opResults = [{ action: 'action.resolve', sceneId: finalResolution.sceneId, resolutionId, status: finalResolution.status, decision }];
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: now,
        state: finalState,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, opResults),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyResolve(error?.code === 'state_too_large' ? error.code : 'persist_failed', error?.message || '审批结果未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, opResults);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: opResults,
        originSessionId: session.id,
      });
      return sendSocket(socket, {
        type: 'action.resolve.ack',
        operationId,
        resolutionId,
        decision,
        status: finalResolution.status,
        revision: world.revision,
        resolution: finalResolution,
        ...(summary ? { summary } : {}),
      });
    }

    if (message?.type === 'action.undo') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `undo-${randomUUID()}`;
      const denyUndo = (code, detail) => sendSocket(socket, {
        type: 'action.undo.denied', operationId, code, message: detail,
      });
      if (session.role !== 'gm') {
        return denyUndo('action_undo_gm_only', '只有 GM 可以撤回已结算战斗行为');
      }
      if (!world.state) {
        return denyUndo('world_uninitialized', 'World 尚未初始化');
      }
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      if (completed) {
        const record = completed.results?.[0] || {};
        return sendSocket(socket, {
          type: 'action.undo.ack',
          operationId,
          duplicate: true,
          revision: world.revision,
          committedRevision: completed.revision,
          resolutionId: record.resolutionId || null,
          status: record.status || null,
        });
      }

      const resolutionId = String(message.resolutionId || '').trim();
      if (!resolutionId) return denyUndo('invalid_resolution_id', '缺少 resolutionId');
      const refundResources = message.refundResources !== false;
      const now = new Date().toISOString();
      const gmInfo = {
        id: session.userId || session.id,
        name: publicSession(session).name,
        role: 'gm',
      };
      const existingMessages = world.state.preferences?.chatSystem?.messages || [];
      const targetMessageIndex = existingMessages.findIndex(item => (
        item?.type === 'combat'
        && item?.data?.kind === 'action-resolution'
        && String(item?.data?.resolutionId || '') === resolutionId
      ));
      // Direct casts have private receipts even after a clear or automatic
      // trim. Only use this route for those casts. World operations have
      // their own additional occupancy and resource checks.
      const receipt = targetMessageIndex < 0 && world.state.preferences.worldV2?.resolutionBook
        ?.find(r=>r.id===resolutionId && r.request && r.status==='applied');
      const targetMessage = existingMessages[targetMessageIndex] || (receipt?.undo && {data:receipt.undo});
      if (!targetMessage) {
        return denyUndo('resolution_not_found', `未找到战报记录：${resolutionId}`);
      }
      if (targetMessage.data?.status !== 'applied') {
        return denyUndo('resolution_not_applied', `仅允许撤回已结算战报（当前状态：${targetMessage.data?.status}）`);
      }

      let finalState;
      let finalResolution;
      let summary;
      try {
        if(targetMessage.data.undoSnapshot?.areaSceneId)return denyUndo('area_undo_required','请从范围结算或环境编辑撤销。');
        const scope = reviewScene(session, message, targetMessage.data.sceneId ?? targetMessage.data.undoSnapshot?.areaSceneId);
        const reverted = revertActionResolutionInState(sceneOperationState(scope.sceneId), targetMessage.data, {
          mapPackage: visionMapForScene(scope.scene),
          refundResources,
          now,
          ruleset: serverRuleset,
          revertedBy: gmInfo,
        });
        finalState = reverted.state;
        finalResolution = reverted.resolution;
        summary = reverted.summary;
        const msg = finalState.preferences.chatSystem.messages[targetMessageIndex];
        if (msg) {
          msg.data = structuredClone(finalResolution);
          msg.text = formatActionSummaryText(finalResolution);
        }
        const paid = finalResolution.resourceConsumed;
        const reaction = finalResolution.reactionWindow;
        // The scene announcement is public. Names and balances of personal
        // pools belong only to the private resolution.
        const refundNote = !paid?.label ? '' : !finalResolution.resourcesRefunded ? '（未返还资源）'
          : paid.temporary || paid.temporaryCost ? '（已返还消耗的资源）'
            : `（已返还 ${paid.label} ×${paid.amount || 1}）`;
        finalState.preferences.chatSystem.messages.push({
          id: randomUUID(),
          type: 'system',
          text: reaction ? `${gmInfo.name} 撤回了一次${reaction.trigger === 'spell' ? '施法' : '攻击'}`
            : `${gmInfo.name} 撤回了【${finalResolution.action?.name || '技能'}】${refundNote}`,
          createdAt: now,
          sender: gmInfo,
          channel: 'scene', sceneId: scope.sceneId,
        });
        retainChat(finalState.preferences.chatSystem.messages);
        retainResolution(finalState.preferences.worldV2,finalResolution);
        restoreSceneSelection(finalState);
        assertCanonicalWorldState(finalState);
      } catch (error) {
        return denyUndo(error?.code || 'action_undo_failed', error?.message || '撤回失败');
      }

      const opResults = [{ action: 'action.undo', sceneId: finalResolution.sceneId, resolutionId, status: finalResolution.status, refundResources: finalResolution.resourcesRefunded === true }];
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: now,
        state: finalState,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, opResults),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyUndo(error?.code === 'state_too_large' ? error.code : 'persist_failed', error?.message || '撤回结果未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, opResults);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: opResults,
        originSessionId: session.id,
      });
      return sendSocket(socket, {
        type: 'action.undo.ack',
        operationId,
        resolutionId,
        status: finalResolution.status,
        resourcesRefunded: finalResolution.resourcesRefunded === true,
        revision: world.revision,
        resolution: finalResolution,
        summary,
      });
    }

    if (message?.type === 'actor.edit.request') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `edit-req-${randomUUID()}`;
      const denyEdit = (code, detail) => sendSocket(socket, {
        type: 'actor.edit.request.denied', operationId, code, message: detail,
      });
      if (!world.state) {
        return denyEdit('world_uninitialized', 'World 尚未初始化');
      }
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      if (completed) {
        const record = completed.results?.[0] || {};
        if (session.role !== 'gm' && (record.action !== 'actor.edit.request' || !sameSceneAudience(session, record.sceneId)
          || record.requesterId !== session.userId)) return denyEdit('scene_not_active', '操作与当前场景不一致');
        return sendSocket(socket, {
          type: 'actor.edit.request.ack',
          operationId,
          duplicate: true,
          revision: world.revision,
          committedRevision: completed.revision,
          status: record.status || 'applied',
          ...(record.requestId ? { requestId: record.requestId } : {}),
          actorId: record.actorId || null,
          tokenId: record.tokenId || null,
        });
      }

      const rawActorId = String(message.actorId || '').trim();
      const rawTokenId = String(message.tokenId || '').trim();
      const patch = message.patch;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return denyEdit('invalid_patch', 'patch 必须为对象');
      }
      if (!rawActorId && !rawTokenId) {
        return denyEdit('actor_target_required', '必须指定 actorId 或 tokenId');
      }

      const canonicalWorld = world.state.preferences?.worldV2;
      let scope;
      try {
        scope = resolveSceneContext(canonicalWorld, session, { sceneId: message.sceneId });
      } catch (error) { return denyEdit(error.code, error.message); }
      const user = session.role === 'gm' ? null : (access.users || []).find(item => String(item.id) === String(session.userId));
      if (session.role !== 'gm') {
        if (session.identityStatus !== 'active') {
          return denyEdit('identity_pending', '等待 GM 批准身份后才能修改角色卡');
        }
        if (rawTokenId) {
          if (!sessionControlsToken(session, rawTokenId, scope)) {
            return denyEdit('actor_edit_forbidden', '无权修改未控制棋子的角色卡');
          }
          const foundToken = scope.scene.tokens.find(item => item.id === rawTokenId);
          if (foundToken && rawActorId && String(foundToken.actorId || '') !== rawActorId) {
            return denyEdit('actor_token_mismatch', 'tokenId 与 actorId 不匹配');
          }
        } else {
          const actor = canonicalWorld?.actors?.find(item => String(item?.id ?? '') === rawActorId);
          if (!actor || actor.type !== 'pc' || user?.ownership?.[rawActorId] !== OWNERSHIP.OWNER) {
            return denyEdit('actor_edit_forbidden', '只能修改自己拥有控制权的玩家角色卡');
          }
        }
      }

      const now = new Date().toISOString();
      const requester = {
        id: session.userId || session.id,
        name: publicSession(session).name,
        role: session.role === 'gm' ? 'gm' : 'player',
      };
      const editMode = canonicalWorld?.settings?.playerSheetEditMode === 'direct' ? 'direct' : 'approval';
      const removal = Object.hasOwn(patch,'statusRemoval');
      const directApply = session.role === 'gm' || (editMode === 'direct' && !removal);

      let preview;
      try {
        const edit = {
          sceneId: scope.sceneId,
          actorId: rawActorId || null,
          tokenId: rawTokenId || null,
          patch,
        };
        preview = removal ? planStatusRemoval(world.state,edit,{apply:directApply})
          : applyActorEditPatchToState(world.state,edit,{ruleset:serverRuleset});
        if (!directApply && patch.operations?.some?.(op=>op?.pack?.compatibility)) {
          await roomContent.cardStore.validateWorld(serverRuleset,preview.state.preferences.worldV2);
        }
      } catch (error) {
        return denyEdit(error?.code || 'actor_edit_failed', error?.message || '角色卡修改校验失败');
      }

      let finalState;
      let requestId = null;
      let finalStatus = 'applied';
      try {
        if (directApply) {
          finalState = preview.state;
          finalStatus = 'applied';
        } else {
          finalState = structuredClone(world.state);
          requestId = `edit-${randomUUID()}`;
          finalStatus = 'pending';
          const diffLines = removal ? preview.diffLines : [...summarizeActorEditPatch(patch, message.summaryLines, serverRuleset),
            ...(preview.cardLines || [])].slice(0, 80);
          finalState.preferences ||= {};
          finalState.preferences.chatSystem = finalState.preferences.chatSystem && typeof finalState.preferences.chatSystem === 'object'
            ? finalState.preferences.chatSystem
            : { messages: [] };
          const chatMessages = Array.isArray(finalState.preferences.chatSystem.messages)
            ? finalState.preferences.chatSystem.messages
            : [];
          chatMessages.push({
            id: `chat-${randomUUID()}`,
            type: 'system',
            createdAt: now,
            sender: requester,
            text: `${requester.name} 提交了【${preview.actorName}】的${removal ? '减益解除' : '角色卡修改'}申请（待 GM 审批）`,
            data: {
              kind: 'actor-edit-request',
              sceneId: scope.sceneId,
              requestId,
              status: 'pending',
              actorId: preview.actorId,
              tokenId: preview.tokenId,
              actorName: preview.actorName,
              requester,
              patch: structuredClone(patch),
              ...(removal && {statusGuard:preview.guard, statusRemoval:true}),
              diffLines,
              createdAt: now,
            },
          });
          retainChat(chatMessages);
          finalState.preferences.chatSystem.messages = chatMessages;
        }
        assertCanonicalWorldState(finalState);
      } catch (error) {
        return denyEdit(error?.code || 'actor_edit_failed', error?.message || '角色卡修改失败');
      }

      const opResults = [{
        action: 'actor.edit.request',
        sceneId: scope.sceneId,
        requesterId: requester.id,
        status: finalStatus,
        ...(requestId ? { requestId } : {}),
        actorId: preview.actorId,
        tokenId: preview.tokenId,
      }];
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: now,
        state: finalState,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, opResults),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyEdit(['document_field_conflict','state_too_large'].includes(error?.code) ? error.code : 'persist_failed', error?.message || '角色卡修改未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, opResults);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: opResults,
        originSessionId: session.id,
      });
      return sendSocket(socket, {
        type: 'actor.edit.request.ack',
        operationId,
        status: finalStatus,
        ...(requestId ? { requestId } : {}),
        actorId: preview.actorId,
        tokenId: preview.tokenId,
        targetKind: preview.targetKind,
        revision: world.revision,
      });
    }

    if (message?.type === 'actor.edit.review') {
      const operationId = String(message.operationId || '').trim().slice(0, 160) || `edit-rev-${randomUUID()}`;
      const denyReview = (code, detail) => sendSocket(socket, {
        type: 'actor.edit.review.denied', operationId, code, message: detail,
      });
      if (session.role !== 'gm') {
        return denyReview('actor_edit_review_gm_only', '只有 GM 可以审批角色卡修改申请');
      }
      if (!world.state) {
        return denyReview('world_uninitialized', 'World 尚未初始化');
      }
      const completed = completedStatusOperations.get(operationId);
      if (completed?.movementKey) return sendSocket(socket,{type:'error',code:'operation_id_conflict',operationId});
      if (completed) {
        const record = completed.results?.[0] || {};
        return sendSocket(socket, {
          type: 'actor.edit.review.ack',
          operationId,
          duplicate: true,
          revision: world.revision,
          committedRevision: completed.revision,
          requestId: record.requestId || null,
          decision: record.decision || null,
          status: record.status || null,
        });
      }

      const requestId = String(message.requestId || '').trim();
      const decision = String(message.decision || '').trim();
      const note = typeof message.note === 'string' ? message.note.trim().slice(0, 300) : '';
      if (!requestId) return denyReview('invalid_request_id', '缺少 requestId');
      if (!['approve', 'reject'].includes(decision)) {
        return denyReview('invalid_decision', 'decision 必须为 approve 或 reject');
      }

      const now = new Date().toISOString();
      let finalState, opResults;
      try {
        const gmInfo = { id: session.userId || session.id, name: publicSession(session).name, role: 'gm' };
        ({ state: finalState, results: opResults } = reviewActorEdit({ requestId, decision, note }, gmInfo, now));
        assertCanonicalWorldState(finalState);
      } catch (error) {
        return denyReview(error?.code || 'actor_edit_review_failed', error?.message || '角色卡审批处理失败');
      }
      const [finalData] = opResults;
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: now,
        state: finalState,
        exploration: world.exploration,
        recentStatusOperations: recentStatusOperationsWith(operationId, nextRevision, opResults),
      };
      try {
        await persistWorldCommit(nextWorld, world.state, operationId);
      } catch (error) {
        return denyReview(['document_field_conflict','state_too_large'].includes(error?.code) ? error.code : 'persist_failed', error?.message || '角色卡审批结果未保存');
      }
      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      rememberStatusOperation(operationId, world.revision, opResults);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: opResults,
        originSessionId: session.id,
      });
      return sendSocket(socket, {
        type: 'actor.edit.review.ack',
        operationId,
        requestId,
        decision,
        status: finalData.status,
        revision: world.revision,
      });
    }

    if (message?.type === 'world.operation') {
      let envelope;
      try { envelope = assertWorldOperationMessage(message); }
      catch (error) {
        return sendWorldOperationDenied(socket, message, error?.code || 'invalid_world_operation', error?.message);
      }

      if (session.role !== 'gm' && session.identityStatus !== 'active') {
        return sendWorldOperationDenied(socket, message, 'identity_pending', '等待 GM 批准身份后才能操作 World');
      }

      if (session.role !== 'gm' && envelope.operations.some(operation => operation.type === 'scene.featureState.patch')) {
        return sendWorldOperationDenied(
          socket,
          message,
          'scene_feature_state_gm_only',
          'Only the GM can modify Scene Feature State',
        );
      }

      // Check before duplicate ACK lookup, including translated document writes.
      if (session.role !== 'gm' && envelope.operations.some(operation => operation.type === 'scene.trigger'||operation.type==='scene.field')) {
        return sendWorldOperationDenied(socket, message, 'scene_trigger_gm_only', '仅 GM 可编辑场景触发器');
      }

      const moving = movementKind(envelope.operations);
      const binding = checkMovementBinding(moving, envelope.operationId, envelope.baseRevision);
      if (binding) return sendWorldOperationDenied(socket, message, binding.code, binding.message);
      const movementKey = moving && createHash('sha256').update(JSON.stringify([
        WORLD_ID,session.role,session.role==='gm'?'gm':session.userId || session.id,envelope.operations
      ], (_key,v) => v && typeof v==='object' && !Array.isArray(v)
        ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex');
      const completed = completedStatusOperations.get(envelope.operationId);
      if (completed && (movementKey || completed.movementKey)) {
        if (completed.movementKey!==movementKey)
          return sendWorldOperationDenied(socket,message,'operation_id_conflict','移动回执与当前请求不匹配');
        try {
          authorizeOperations(session,envelope.operations,resolveSceneContext(world.state.preferences.worldV2,session));
        } catch {
          return sendWorldOperationDenied(socket,message,'movement_permission_changed','当前已无权读取该移动回执');
        }
      }
      if (completed) {
        return sendSocket(socket, {
          type: message._documentBatch === true ? 'document.batch.ack' : 'world.operation.ack',
          operationId: envelope.operationId,
          revision: world.revision,
          committedRevision: completed.revision,
          results: projectResultsForSession(completed.results, audienceStateFor(session), session),
          duplicate: true,
        });
      }

      if (!world.state) {
        return sendWorldOperationDenied(socket, message, 'world_uninitialized', 'World 尚未初始化，必须先由 GM 创建完整 World');
      }
      if (envelope.baseRevision !== world.revision) {
        const last=resolveSceneContext(world.state.preferences.worldV2,session).scene?.mapDesign?.history?.at(-1);
        if (last && last.revision<=world.revision && envelope.baseRevision<last.revision) {
          return sendWorldOperationDenied(socket,message,'map_design_changed','地图设计已修正，请在新地图上重新选择目标。');
        }
      }
      const safeFogRebase = canRebaseOverBackgroundFog(
        envelope.baseRevision, envelope.operations, message._documentBatch === true,
      );
      if (envelope.baseRevision !== world.revision && !safeFogRebase) {
        return sendWorldOperationDenied(socket, message, 'revision_conflict', 'World 已被其他操作更新，请先重新载入最新状态');
      }

      let applied;
      let committedOperations = [];
      let nextExploration;
      let journey;
      const subject=session.role==='gm'?'gm':session.userId;
      // Skip only consecutive, explicitly harmless receipts. Never bridge a
      // missing revision, a turn transition, permission edit or position write.
      const original=envelope.operations[0];
      const undoOnly = original.type === 'token.undoMove' && envelope.operations.length === 1;
      const interveningMoves = [];
      let priorJourney, cursor=world.revision;
      for(let i=(world.recentStatusOperations?.length||0)-1;i>=0;i--){
        const item=world.recentStatusOperations[i];
        if(item.revision!==cursor)break;
        if (item.preservesJourney) { cursor--; continue; }
        // Only undo may cross a different principal's independent short move.
        // Never use this exception to continue a plan. Missing metadata fails closed.
        const result = item.results?.[0];
        if (undoOnly && item.shortMoveOwner && item.shortMoveOwner !== subject &&
            !item.journey && item.results.length === 1 && result?.action === 'token.movePath' &&
            result.moveId && !result.triggered && result.sceneId && result.tokenIds?.length) {
          interveningMoves.push(result);
          cursor--;
          continue;
        }
        const address = item.journey?.receipt?.address;
        if (address && !interveningMoves.some(m => m.sceneId === address.sceneId &&
            m.tokenIds.some(id => address.tokenIds.includes(id)))) priorJourney=item.journey;
        break;
      }
      const preservesJourney=envelope.operations.every(o=>
        ['scene.fog.explore','chat.append'].includes(o.type) ||
        (o.type==='scene.settings.patch' && Object.keys(o.payload?.patch||{}).every(k=>k==='gridVisible')));
      if(envelope.operations.some(o=>o.payload?.journey)){
        const p=original.payload, plan=p.journey, next=plan?.points?.[plan?.seq];
        const reject=()=>sendWorldOperationDenied(socket,message,'journey_conflict','长程计划已过期，请重新预览');
        if(!subject || envelope.operations.length!==1 || original.type!=='token.movePath' ||
            !plan || typeof plan.id!=='string'|| !/^[a-zA-Z0-9_-]{1,80}$/.test(plan.id) ||
            !Number.isInteger(plan.seq)||plan.seq<0||!Array.isArray(plan.points)||plan.points.length>64||
            !plan.points.every(q=>Number.isFinite(q?.x)&&Number.isFinite(q?.y))||!next||
            p.waypoints?.length!==1 || p.waypoints[0].x!==next.x || p.waypoints[0].y!==next.y ||
            p.verticalAction || world.state.preferences.combatSystem?.combat?.state==='active')return reject();
        const signature=createHash('sha256').update(JSON.stringify([subject,p.sceneId,p.tokenId,
          p.tokenIds,p.movementMode,plan.points.map(q=>[q.x,q.y])])).digest('hex');
        const seen=world.recentStatusOperations?.some(r=>r.journey?.id===plan.id);
        // The first revision is part of the immutable plan id. Replaying an
        // evicted plan against a freshly read envelope revision must fail.
        if(plan.seq===0 ? (seen || !plan.id.startsWith(String(world.revision)+'-')) : (!priorJourney?.receipt || priorJourney.id!==plan.id ||
          priorJourney.revision!==cursor || priorJourney.session!==session.id ||
          priorJourney.signature!==signature || priorJourney.seq+1!==plan.seq))return reject();
        journey={id:plan.id,owner:subject,session:session.id,signature,seq:plan.seq,revision:world.revision+1};
      }
      try {
        const now = new Date().toISOString();
        const scope = resolveSceneContext(world.state.preferences?.worldV2, session);
        const authorizedOperations = authorizeOperations(session, envelope.operations, scope);
        // Ordinary short moves are undoable only in the original live session.
        // A durable duplicate ACK never restores that permission.
        let undoHistory = movementHistory;
        if (undoOnly && subject && priorJourney?.owner === subject
            && priorJourney.revision === cursor && priorJourney.receipt?.address?.moveId === original.payload.moveId
            && priorJourney.receipt.address.sceneId === scope.sceneId) {
          // A rejected or unpersisted undo must not alter live history.
          undoHistory = createMovementHistory();
          undoHistory.restoreReceipt(session, session.id, priorJourney.receipt);
        }
        await contentStorage.validateReferences(authorizedOperations, session);
        const operations = authorizedOperations;
        if (operations.some(operation => ['scene.environment.reset', 'scene.clear'].includes(operation.type))) {
          await createRecoveryPoint({ sceneId: operations.find(operation => ['scene.environment.reset', 'scene.clear'].includes(operation.type)).payload.sceneId,
            reason: 'authoritative-scene-reset' });
        }
        const pendingUpserts = new Map(
          operations
            .filter(op => op.type === 'scene.upsert' && op.payload?.scene?.id)
            .map(op => [String(op.payload.scene.id), op.payload.scene]),
        );
        for (const operation of operations.filter(operation => operation.type === 'scene.activate')) {
          const sid = String(operation.payload?.sceneId || '');
          const target = pendingUpserts.get(sid) || canonicalScene(sid);
          visionMapForScene(target);
        }
        committedOperations = operations;
        const explorationCapture = createExplorationOperationCapture({
          sourceIds: explorationSourcesForScene(scope.sceneId),
          ruleset: serverRuleset, mapForScene: visionMapForScene, describeVision: describeServerVision,
        });
        const mapPackage = visionMapForScene(scope.scene);
        applied = await applyWorldOperationsAsync(world.state, operations, {
          verifiedJourney:Boolean(journey),journeyCosts:journey?.seq ? priorJourney.costs : null,
          operationId:envelope.operationId,
          canConsent:(userId,id)=>sessionControlsToken({role:'player',userId,identityStatus:'active'},id,scope),
          now,
          seedSceneTriggers,
          isCanonicalData: assertCanonicalWorldState.isImmutableData,
          trustedOperationHooks: true,
          prepareMovementAdjudicationActor,
          ruleset: serverRuleset,
          mapMetrics: mapPackage || { metersPerUnit: 1 },
          mapPackage,
          mapForScene: visionMapForScene,
          userId: session.userId,
          ...(['scene.spell.cast', 'scene.ability', 'scene.weapon'].includes(operations[0]?.type) ? spellContextForSession(session, operations[0].payload.casterTokenId) : {}),
          checkGroundControl,
          ...(operations[0]?.type === 'scene.reaction' && session.role === 'player'
            ? { authorizedReactor: operations[0].payload.tokenId } : {}),
          sessionId: session.id,
          source: { role: session.role, userId: session.userId },
          movementHistory: undoHistory,
          prepareOperation: explorationCapture.prepareOperation,
          onOperationApplied: explorationCapture.onOperationApplied,
          validateTokenMovePath: args => validateAuthoritativeTokenMovePath({ ...args, ruleset: serverRuleset,
            canonicalMovementRuleset: serverRuleset, isCanonicalData: assertCanonicalWorldState.isImmutableData }),
          applyStatus(state, statusMessage) {
            return applyStatusMessage(state, statusMessage, {
              now, mutate: true, assumeNormalized: true,
              userId: session.userId,
              sessionId: session.id,
              role: session.role,
            });
          },
          createChatMessage(input) {
            const typeByEvent = {
              chat: 'chat', system: 'system', combat: 'combat', damage: 'damage', healing: 'healing', roll: 'roll',
            };
            const event = String(input.event || 'chat');
            if (!typeByEvent[event] || (event !== 'chat' && session.role !== 'gm')) {
              operationDenied('chat_type_forbidden', 'Only the GM can submit protected chat events');
            }
            return {
              id: randomUUID(),
              type: typeByEvent[event],
              text: input.text,
              createdAt: now,
              sender: {
                id: session.userId || session.id,
                name: publicSession(session).name,
                role: session.role,
              },
              data: session.role === 'gm' && input.data && typeof input.data === 'object'
                ? structuredClone(input.data)
                : null,
            };
          },
        });
        const singleEdit = session.role === 'gm' && operations.length === 1 && operations[0].payload?.environment
          && (operations[0].type === 'scene.field' || operations[0].type === 'scene.area.resolve');
        if (singleEdit) applied.state = assertCanonicalWorldState.environment(world.state, applied.state);
        else assertCanonicalWorldState(applied.state);
        nextExploration = explorationAfterOperations(explorationCapture.events, envelope.operationId, world.revision + 1);
      } catch (error) {
        return sendWorldOperationDenied(socket, message, error?.code || 'invalid_world_operation', error?.message, {
          ...(Array.isArray(error?.conflictIds) ? { conflictIds: error.conflictIds.map(String) } : {}),
        });
      }

      if (journey && subject && applied.operations.length===1 && applied.results[0]?.moveId && !applied.results[0].triggered) {
        const staged=createMovementHistory();
        staged.commit(world.state,applied,session,session.id);
        const receipt=staged.exportReceipt(session,session.id);
        if(receipt && journey.seq){
          for(const m of receipt.members){
            const old=priorJourney.receipt.members.find(o=>o.id===m.id);
            m.previous=old.previous;
            m.stack=old.stack;
            m.waypoints.push(...old.waypoints);
            journey.costs??=Object.create(null);
            journey.costs[m.id]=(priorJourney.costs?.[m.id]||0)+applied.results[0].motion.find(t=>t.tokenId===m.id).costMeters;
          }
        } else journey.costs=Object.fromEntries(applied.results[0].motion.map(m=>[m.tokenId,m.costMeters]));
        journey.receipt=receipt;
      }
      const nextRevision = world.revision + 1;
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: nextRevision,
        updatedAt: new Date().toISOString(),
        state: applied.state,
        exploration: nextExploration,
        recentStatusOperations: recentStatusOperationsWith(
          envelope.operationId,
          nextRevision,
          applied.results, movementKey, journey, preservesJourney,
          !journey && applied.operations.length === 1 && original.type === 'token.movePath'
            && applied.results[0]?.moveId && !applied.results[0].triggered ? subject : undefined,
        ),
      };
      try { await persistWorldCommit(nextWorld, world.state, envelope.operationId); }
      catch (error) {
        const code = ['document_field_conflict','state_too_large'].includes(error?.code) ? error.code : 'persist_failed';
        const description = code === 'persist_failed' ? `World 操作未保存：${error.message}` : error.message;
        return sendWorldOperationDenied(socket, message, code, description);
      }

      const baseRevision = world.revision;
      const beforeState = world.state;
      world = nextWorld;
      movementHistory.commit(beforeState, applied, session, session.id);
      if(journey?.receipt)movementHistory.restoreReceipt(session,session.id,journey.receipt);
      cancelInactivePortal();
      const actorCatalogChanged = envelope.operations.some(operation =>
        operation.type === 'actor.upsert' || operation.type === 'actor.delete');
      if (actorCatalogChanged) {
        try { await pruneAccessForCurrentWorld(); }
        catch (error) { console.error('[RPGmap] failed to prune Actor access references:', error); }
      }
      rememberStatusOperation(envelope.operationId, world.revision, applied.results, movementKey);
      let acknowledged = false;
      const acknowledge = originProjection => {
        if (acknowledged) return;
        acknowledged = true;
        let results = projectResultsForSession(applied.results, originProjection, session);
        const [operation] = committedOperations;
        const [result] = applied.results;
        // A private receipt is safe for this sender only, never the broadcast
        // or the durable replay of the operation.
        if (session.role !== 'gm' && committedOperations.length === 1 && operation.type === 'scene.weapon'
            && operation.payload?.weaponRef && operation.payload.action === 'resolve'
            && result?.action === 'scene.weapon' && sessionControlsToken(session, result.casterTokenId)
            && visiblePreciseToken(originProjection, result.targetTokenId)) {
          playerAttackReceipts.set(session, { sceneId: result.sceneId, userId: session.userId, casterTokenId: result.casterTokenId,
            targetTokenId: result.targetTokenId, resolutionId: result.resolutionId });
          results = [{ action: result.action, resolutionId: result.resolutionId, status: result.status,
            rollSummary: attackRollSummary({ attackChecks: result.checks }) }];
        }
        sendSocket(socket, {
          type: message._documentBatch === true ? 'document.batch.ack' : 'world.operation.ack',
          operationId: envelope.operationId,
          revision: world.revision,
          results,
          duplicate: false,
        });
      };
      // Movement has already passed authority checks and its accepted path is
      // durable in the same WAL record. Controlled Tokens that were visible to
      // the sender retain their identity/access during a pure coordinate move;
      // acknowledge that durable result before constructing other audiences.
      // Mixed operations or perception-only targets still use the fresh view.
      const pureMovement = committedOperations.length && committedOperations.every(operation =>
        ['token.move', 'token.movePath', 'token.reposition'].includes(operation.type))
        && applied.results.every(result => !result.triggered && ['token.move', 'token.movePath', 'token.reposition'].includes(result.action));
      const priorAudience = session.audienceProjection;
      if (pureMovement && (session.role === 'gm' || (priorAudience && applied.results.every(result =>
        (result.tokenIds || [result.tokenId]).every(tokenId => visiblePreciseToken(priorAudience, tokenId)
          && sessionControlsToken(session, tokenId)))))) acknowledge(priorAudience);
      broadcastOperationCommit({
        beforeState,
        afterState: world.state,
        operationId: envelope.operationId,
        baseRevision,
        revision: world.revision,
        updatedAt: world.updatedAt,
        results: applied.results,
        originSessionId: session.id,
        operations: committedOperations,
        documentBatch: message._documentBatch === true,
        onOriginProjection: acknowledge,
      });
      if (!acknowledged) acknowledge(session.audienceProjection || audienceStateFor(session));
      if (message[portalOrigin]) portalNotice(message[portalOrigin], 'GM 已批准进出申请');
      kickExploration();
      if (actorCatalogChanged) {
        broadcastAccessSnapshots();
      }
      return;
    }

    if (message?.type === 'world.push') {
      const worldOperationId = statusOperationIdForReply(message.operationId);
      if (session.role !== 'gm') {
        return sendSocket(socket, {
          type: 'world.denied', operationId: worldOperationId, code: 'world_push_gm_only',
          message: 'Full World replacement is restricted to the GM', revision: world.revision,
          updatedAt: world.updatedAt, state: audienceStateFor(session), audienceRevision: session.audienceRevision,
        });
      }
      const replacementReason = String(message.reason || '').trim();
      if (world.state && !/^(?:file-import:|backup-restore:|recovery:)/.test(replacementReason)) {
        return sendSocket(socket, {
          type: 'world.denied', operationId: worldOperationId, code: 'world_replace_explicit_only',
          message: 'Full World replacement requires an explicit import or recovery action', revision: world.revision,
          updatedAt: world.updatedAt, state: audienceStateFor(session), audienceRevision: session.audienceRevision,
        });
      }
      if (!message.state || typeof message.state !== 'object' || Array.isArray(message.state)) {
        return sendSocket(socket, { type: 'error', operationId: worldOperationId, code: 'invalid_state', message: 'World state must be an object' });
      }
      let incomingState, contentUpgrade, firstRoom;
      try {
        const current = world.state?.preferences?.worldV2;
        if (current?.ruleset) {
          // A replacement is not a world switch. Validate the old schema alias
          // before consulting the active module or preparing any new assets.
          const incoming = message.state.preferences?.worldV2;
          if (MANAGED && incoming?.id !== WORLD_ID) {
            throw Object.assign(new Error('请在管理页单独导入其他世界'), { code: 'world_identity_mismatch' });
          }
          bindWorldRules(current, serverRuleset);
          bindWorldRules({ id: incoming?.id, ruleset: resolveWorldRulesetReference(incoming) }, serverRuleset);
        } else {
          // A server with no initial snapshot may receive its first world over
          // the GM socket. Keep all candidate services private until commit.
          const incoming = message.state.preferences?.worldV2;
          const ref = incoming?.ruleset ? resolveWorldRulesetReference(incoming) : listBuiltInRulesets()[0];
          const ruleset = await rulePackages.get(ref);
          bindWorldRules({ ruleset:ref }, ruleset);
          const content = await prepareRoomContent(ruleset);
          firstRoom = { ruleset, content, mcp:createRoomMcp(ruleset, content.compendiumStore) };
        }
        contentUpgrade = await prepareContentUpgrade(message.state, path.join(STORAGE.uploadsDir, 'content'));
        incomingState = migrateWorldSchema3State(migrateLegacySceneFeatureStates(contentUpgrade.state).state, {
          statusDefinitions: (firstRoom?.ruleset ?? serverRuleset).statuses?.definitions,
        }).state;
        assertWorldState(incomingState);
        for (const ref of requiredDesigns(incomingState.preferences?.worldV2)) {
          if(!matchesDesign(ref,mapPackages.get(ref)))throw Error('该存档需要对应的地图修订包，请在管理页导入完整世界。');
        }
        await (firstRoom?.content ?? roomContent).cardStore.validateWorld(firstRoom?.ruleset ?? serverRuleset,incomingState.preferences?.worldV2);
        for (const scene of incomingState.preferences?.worldV2?.scenes || []) validateSceneOcclusion(scene, visionMapForScene(scene));
        await contentStorage.validateReferences(incomingState, session, { staged: new Set(contentUpgrade.records.map(record => `asset:${record.id}`)) });
      } catch (error) {
        return sendSocket(socket, { type: 'error', operationId: worldOperationId, code: error?.code || 'invalid_state', message: error?.message || 'World state 无效' });
      }
      if (world.state && !isSameChat(world.state, incomingState)) {
        return sendSocket(socket, { type: 'world.denied', operationId: worldOperationId, code: 'chat_server_only', message: '聊天记录只能通过服务器提交', revision: world.revision, updatedAt: world.updatedAt, state: audienceStateFor(session), audienceRevision: session.audienceRevision });
      }
      const baseRevision = Math.max(0, Number(message.baseRevision) || 0);
      if (baseRevision !== world.revision) {
        return sendSocket(socket, {
          type: 'world.conflict',
          operationId: worldOperationId,
          revision: world.revision,
          updatedAt: world.updatedAt,
          state: audienceStateFor(session), audienceRevision: session.audienceRevision,
        });
      }
      const encoded = JSON.stringify(incomingState);
      if (Buffer.byteLength(encoded) > MAX_WS_PAYLOAD) return sendSocket(socket, { type: 'error', operationId: worldOperationId, code: 'state_too_large', message: 'World state is too large' });
      assertCanonicalWorldState(incomingState);
      const nextWorld = {
        schemaVersion: 1,
        worldId: WORLD_ID,
        revision: world.revision + 1,
        updatedAt: new Date().toISOString(),
        state: incomingState,
        recentStatusOperations: world.recentStatusOperations || [],
        exploration: emptyExploration(),
      };
      try { assertWorldSnapshotSize(nextWorld); }
      catch (error) { return sendSocket(socket, { type: 'error', operationId: worldOperationId,
        code: error.code || 'persist_failed', message: error.message }); }
      try {
        if (MANAGED) await publishManagedContentReplacements(path.join(STORAGE.uploadsDir, 'content'), contentUpgrade.replacements);
        await commitStorageUpgrade(STORAGE, { ...(MANAGED ? {} : contentUpgrade.replacements),
          'world.json': Buffer.from(JSON.stringify(durableWorld(nextWorld))), 'users.json': Buffer.from(JSON.stringify(access)),
          'world.operations.ndjson': Buffer.alloc(0),
        });
      } catch (error) {
        try { await recoverStorageUpgrade(STORAGE); }
        catch (recoveryError) {
          // No session may continue writing against a partially restored set.
          storageBlocked = true;
          console.error('[RPGmap] import recovery requires intervention', recoveryError);
          server.close(); for (const connection of sessions.keys()) connection.destroy();
          return;
        }
        return sendSocket(socket, { type: 'error', operationId: worldOperationId, code: 'persist_failed', message: `World 未保存：${error.message}` });
      }
      if (firstRoom) {
        rulesetRegistry.register(firstRoom.ruleset);
        setActiveRuleset(firstRoom.ruleset);
        configureServerRuleset(firstRoom.ruleset);
        roomContent = firstRoom.content;
        mcpHandler = firstRoom.mcp;
      }
      worldWal.adoptCheckpoint();
      worldCheckpoint.cancel();
      world = nextWorld;
      endPortalRequest('世界已重新载入，请重新申请', 'portal_scene_changed');
      resetResumeHistory();
      const snapshot = {
        type: 'world.snapshot',
        operationId: worldOperationId,
        revision: world.revision,
        updatedAt: world.updatedAt,
        state: world.state,
        originSessionId: session.id,
        reason: String(message.reason || 'state-change').slice(0, 80),
      };
      broadcastWorld(snapshot);
      broadcastAccessSnapshots();
      return;
    }

    if (message?.type === 'world.snapshot.request') {
      if (session.role !== 'gm' && session.identityStatus !== 'active') return sendSocket(socket, { type: 'error', code: 'identity_pending', message: '等待 GM 批准身份' });
      return sendSocket(socket, { type: 'world.snapshot', revision: world.revision, updatedAt: world.updatedAt, state: audienceStateFor(session), audienceRevision: session.audienceRevision, originSessionId: null, reason: 'request' });
    }

    if (message?.type === 'ping') return sendSocket(socket, {
      type: 'pong',
      sentAt: Number(message.sentAt) || null,
      at: Date.now(),
    });
    sendSocket(socket, { type: 'error', code: 'unknown_message', message: 'Unknown message type' });
    }).catch(error => {
      console.error('[RPGmap] websocket message rejected:', error);
      if (!socket.destroyed) sendSocket(socket, { type: 'error', code: 'request_failed', message: '请求未完成，服务器保持运行。' });
    });
  }, cleanup, { maxPayload: MAX_WS_PAYLOAD });
});

let actualListenPort = null;
const serverStartedAt = new Date().toISOString();
async function refreshRuntimeEndpoint(worldIdOverride = null) {
  if (!actualListenPort || shuttingDown) return;
  const resolvedWorldId = worldIdOverride !== null && worldIdOverride !== undefined
    ? String(worldIdOverride)
    : String(worldBootstrapInfo().worldId || WORLD_ID || '');
  try {
    await writeRuntimeEndpoint({
      version: packageVersion,
      pid: process.pid,
      url: `http://127.0.0.1:${actualListenPort}`,
      mcpEndpoint: `http://127.0.0.1:${actualListenPort}/mcp`,
      userDataDir: MANAGEMENT_ROOT || STORAGE.root || ROOT,
      worldId: resolvedWorldId,
      startedAt: serverStartedAt,
    });
  } catch {
    // 跨应用发现文件写入失败时静默兜底，绝不阻塞主服务
  }
}

server.listen(PORT, HOST, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : PORT;
  actualListenPort = actualPort;
  console.log('');
  console.log('============================================================');
  console.log(` RPGmap Multiplayer Server  |  ${packageVersion}`);
  console.log(` Native MCP Endpoint        |  http://127.0.0.1:${actualPort}/mcp`);
  console.log('============================================================');
  console.log(` Local     : http://127.0.0.1:${actualPort}`);
  for (const url of listNetworkUrls(actualPort)) console.log(` Network   : ${url}`);
  console.log(` World     : ${WORLD_ID} · revision ${world.revision}`);
  console.log(` Users     : ${access.users.length} persistent Player identities`);
  console.log(` Map Root  : ${MAP_DIR}`);
  console.log(` World File: ${WORLD_FILE}`);
  console.log(` Users File: ${ACCESS_FILE}`);
  console.log(' Players   : Actor Ownership + Combat Turn Lock');
  console.log(' Mode      : Local / LAN only');
  if (PLAYER_JOIN_CODE) console.log(` JoinCode  : ${PLAYER_JOIN_CODE}`);
  console.log(` GMSecret  : ${GM_SECRET}`);
  console.log(` Build     : ${version.commit || 'unknown'}`);
  if (legacyMigrations.length) console.log(` Migrated  : ${legacyMigrations.map(item => item.type).join(', ')} from legacy data/`);
  console.log(' Status    : READY');
  kickExploration();
  console.log('============================================================');
  console.log(' Press Ctrl+C to stop the server.');
  console.log('');
  void refreshRuntimeEndpoint().finally(() => {
    process.parentPort?.postMessage({ type: 'rpgmap:ready', port: actualPort });
  });
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await clearRuntimeEndpoint({ pid: process.pid }).catch(() => {});
  worldCheckpoint.close();
  explorationClosed = true;
  explorationFogSender.clear();
  clearTimeout(explorationRetryTimer);
  explorationWorker?.terminate();
  await messageChain.catch(() => {});
  await persistChain.catch(() => {});
  await accessPersistChain.catch(() => {});
  // Accepted writes are already durable in the WAL. Draining both queues is
  // sufficient; projecting a loaded snapshot must not rewrite an untouched save.
  const connections = [...sessions.keys()];
  for (const socket of connections) closeSocket(socket, 1012, 'server restart');
  server.close();
  setTimeout(() => {
    // Browser preconnect sockets have no HTTP request yet and can otherwise
    // hold the old process open across an approved world switch.
    if (worldTransitionPending) server.closeAllConnections();
    for (const socket of connections) socket.destroy();
    if (process.connected) process.disconnect();
    if (process.parentPort) process.exit(0);
  }, 250);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
process.parentPort?.on('message', event => {
  if (event.data?.type === 'rpgmap:shutdown') void shutdown();
});
process.on('message', message => {
  if (message === 'rpgmap.shutdown') shutdown();
  if (process.env.NODE_ENV === 'test' && message === 'rpgmap.test.kill-exploration-worker') {
    explorationWorker?.terminate();
    process.send?.({ type: 'test.exploration-worker-killed' });
  }
});
