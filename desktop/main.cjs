'use strict';

const { app, BrowserWindow, dialog, ipcMain, session, shell, utilityProcess, Menu } = require('electron');
const { createWriteStream, mkdirSync } = require('node:fs');
const { mkdir, stat, readFile, writeFile, rename } = require('node:fs/promises');
const { randomBytes } = require('node:crypto');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { resolveDesktopPaths, isLocalApplicationUrl, redactLogLine, stopUtilityProcess, verifyInstalledPayload } = require('./runtime-paths.cjs');

// The installed identity comes from the packaged application, never an inherited shell flag.
const development = app.isPackaged === false || require('../package.json').name === 'rpgmap-development';
const preview = !development && /^4\.\d+\.\d+-rc\.\d+$/.test(app.getVersion?.() || '');
const candidateTest = !development && !preview && process.env.RPGMAP_CANDIDATE_TEST === '1';
if (development) {
  // Ignore inherited profile, world, pack, credentials and discovery overrides.
  for (const key of Object.keys(process.env)) {
    if (/^RPGMAP_/i.test(key) && key !== 'RPGMAP_TEST_HIDE_WINDOW') delete process.env[key];
  }
  if (!path.isAbsolute(process.env.LOCALAPPDATA || '')) throw Error('开发版需要独立的本地应用目录。');
}
const desktopPaths = () => resolveDesktopPaths({
  packaged: app.isPackaged, projectRoot: path.resolve(__dirname, '..'), preview, development,
  resourcesPath: app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../../resources'),
  env: process.env, electronUserData: app.getPath('userData'),
});
app.setName(development ? 'RPGmapDev' : preview ? 'RPGmap Preview 4' : 'RPGmap');
app.setAppUserModelId(development ? 'org.rpgmap.desktop.dev' : preview ? 'org.rpgmap.desktop.preview4' : 'org.rpgmap.desktop');
if (candidateTest) {
  // Never let an incomplete test launch fall back to the installed profile.
  const stable = path.join(process.env.LOCALAPPDATA || path.dirname(app.getPath('userData')), 'RPGmap');
  for (const directory of [process.env.RPGMAP_DATA_DIR, process.env.RPGMAP_DISCOVERY_DIR]) {
    if (!directory || !path.isAbsolute(directory) || directory !== directory.trim()) {
      throw new Error('候选测试需要独立的数据目录和发现目录，均须为绝对路径。');
    }
    const relative = path.relative(stable, directory);
    if (!path.isAbsolute(relative) && !relative.startsWith(`..${path.sep}`)) {
      throw new Error('候选测试不能使用正式版数据目录。');
    }
  }
}
if (development || preview || candidateTest) {
  const profile = desktopPaths();
  if (development) {
    const fs = require('node:fs');
    // Do not follow a junction to an installed user's profile.
    for (const dir of [path.dirname(profile.dataRoot), profile.dataRoot, profile.configurationDir, profile.discoveryDir, profile.logsDir]) {
      if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw Error('开发版目录不能为链接。');
    }
    mkdirSync(profile.logsDir, { recursive: true });
    app.setAppLogsPath(profile.logsDir);
    app.setPath('crashDumps', profile.logsDir);
  }
  mkdirSync(profile.configurationDir, { recursive: true });
  app.setPath('userData', profile.configurationDir);
  app.setPath('sessionData', profile.configurationDir);
  process.env.RPGMAP_DISCOVERY_DIR = profile.discoveryDir;
}
let window;
let server;
let origin;
let paths;
let shuttingDown = false;
let quitReady = false;
let logStream;
let restarting = false;
let restartCompletion = null;
let restartResolve = null;
let restartReject = null;
let pendingInstaller = null;
const managerSecret = randomBytes(32).toString('hex');
const gmSecret = randomBytes(32).toString('hex');
const secrets = [managerSecret, gmSecret];

function prepareRestartCompletion() {
  restartCompletion = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('服务重启超时，请查看运行日志并重新启动 RPGmap。')), 75000);
    restartResolve = () => { clearTimeout(timer); resolve(); };
    restartReject = error => { clearTimeout(timer); reject(error); };
  });
  restartCompletion.catch(() => {});
}

function log(message) {
  logStream?.write(`${new Date().toISOString()} ${redactLogLine(message, secrets)}\n`);
}

function trustedSender(event) {
  return window && event.sender === window.webContents
    && event.senderFrame === window.webContents.mainFrame
    && isLocalApplicationUrl(event.senderFrame.url, origin);
}

function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedSender(event)) throw new Error('此操作只允许从 RPGmap 主窗口调用。');
    if (shuttingDown) throw new Error('RPGmap 正在保存并退出。');
    return handler(...args);
  });
}

async function management(endpoint, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${origin}/api/manage/${endpoint}`, {
    method,
    headers: { 'X-RPGmap-Manager': managerSecret, Origin: origin, ...headers },
    body,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || result.error || `请求失败：${response.status}`);
  return result;
}

async function currentGameUrl() {
  const catalog = await management('catalog');
  const target = catalog.connection?.localUrl || catalog.connection?.hostUrl || `${origin}/`;
  if (!isLocalApplicationUrl(target, origin)) throw new Error('服务器返回了不匹配的本地游戏地址。');
  return target;
}

function rulesetImportDetails(preview, repair) {
  const state = preview.installedStatus;
  const dependency = item => `${item.id}@${item.version}${item.fingerprint ? ' · ' + item.fingerprint : ''}`;
  if (preview.code === 'ruleset_version_history_invalid') throw new Error('版本登记文件损坏，请从备份恢复登记文件后再安装。');
  if (state === 'builtin') throw new Error('该版本随程序预置，不能用外部规则包覆盖。');
  if (state === 'conflict') throw new Error(`${dependency(preview)} 已有不同内容，请改用原包或使用新版本。`);
  if (preview.missingDependencies?.length) throw new Error('请先补齐依赖：' + preview.missingDependencies.map(dependency).join('、'));
  if (repair && (state !== 'repair' || preview.id !== repair.id || preview.version !== repair.version || preview.fingerprint !== repair.fingerprint)) {
    throw new Error('修复需要相同版本、相同指纹的原包，未安装所选文件。');
  }
  return [
    '仅导入信任作者提供的规则包。安装后会执行规则代码，不提供第三方代码沙箱。',
    state === 'repair' ? '将用同指纹原包修复此版本。' : state === 'reuse' ? '已安装相同版本和内容，将复用原包。' : '',
    preview.fingerprint && '指纹：' + preview.fingerprint,
    '依赖：' + (preview.dependencies?.map(dependency).join('、') || '无'),
    `资源：${Object.keys(preview.resources || {}).length} 项 · 迁移声明：${preview.migrations?.length || 0} 项`,
    preview.ui && '界面配置：' + preview.ui,
    ...(preview.cardPacks || []).map(pack => pack.summary || `随包规则卡 · ${pack.title} ${pack.revision} · ${pack.count} 张`),
  ].filter(Boolean).join('\n');
}

async function pickImport(kind, repair) {
  const specs = {
    map: { extension: 'rpgmap', endpoint: 'maps', name: 'RPGmap 地图包', maximum: 256 * 1024 * 1024 },
    ruleset: { extension: 'rpgrules', endpoint: 'rulesets', name: 'RPGmap 规则包', maximum: 64 * 1024 * 1024 },
    world: { extension: 'json', endpoint: 'worlds/import', name: 'RPGmap World 存档', maximum: 256 * 1024 * 1024 },
  };
  const spec = specs[kind];
  if (!spec) throw new Error('不支持的内容类型。');
  const selection = await dialog.showOpenDialog(window, {
    title: `导入${spec.name}`,
    properties: ['openFile'],
    filters: [{ name: spec.name, extensions: kind === 'world' ? ['json','zip'] : [spec.extension] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return { canceled: true };
  const selected = selection.filePaths[0];
  const worldZip=kind==='world' && path.extname(selected).toLowerCase()==='.zip';
  if (!worldZip && path.extname(selected).toLowerCase() !== `.${spec.extension}`) throw new Error(`请选择 .${spec.extension} 文件。`);
  const info = await stat(selected);
  const limit=worldZip?64*1024*1024:spec.maximum;
  if (!info.isFile() || info.size > limit) throw new Error(`请选择不超过 ${limit / 1024 / 1024} MiB 的普通文件。`);
  const bytes = await readFile(selected);
  if (kind !== 'world') {
    // The installed identity comes from the packaged application, never an inherited shell flag.
const development = app.isPackaged === false || require('../package.json').name === 'rpgmap-development';
const preview = !development && await management(`${spec.endpoint}/inspect`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    const accepted = await dialog.showMessageBox(window, {
      type: 'question', buttons: [kind === 'ruleset' ? '信任并导入' : '导入', '取消'], defaultId: 1, cancelId: 1,
      title: `导入${spec.name}`, message: preview.title,
      detail: `ID：${preview.id}\n版本：${preview.version}\n兼容契约：${JSON.stringify(preview.compatibility || {}).slice(0, 256)}\n文件数：${preview.filesCount}\n${kind === 'ruleset' ? rulesetImportDetails(preview, repair) : '检查完成。导入将安装独立地图包，不修改已有场景。'}`,
    });
    if (accepted.response !== 0) return { canceled: true };
  }
  return management(spec.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': worldZip ? 'application/zip' : kind === 'world' ? 'application/json' : 'application/octet-stream' },
    body: bytes,
  });
}

function registerBridge() {
  let importing = false;
  handle('rpgmap:pf1e-book', async operation => {
    if (importing || !['import','rollback'].includes(operation)) throw new Error('请等待当前导入结束。');
    importing = true;
    const run = (op, options = {}) => new Promise((resolve,reject) => {
      const { Worker } = require('node:worker_threads');
      const worker = new Worker(path.join(paths.runtimeRoot,'server','pf1e-local.mjs'), {
        workerData:{task:'pf1e-book',op,...options,userDir:path.join(paths.dataRoot,'compendiums'),
          bundledDir:paths.bundledRulesDir},
      });
      worker.once('message', m => m.error ? reject(new Error(m.error)) : resolve(m.result));
      worker.once('error',reject);
      worker.once('exit',code => reject(new Error('资料导入进程已退出 '+code)));
    });
    try {
      if (operation==='rollback') {
        const prompt=await dialog.showMessageBox(window,{type:'question',buttons:['取消','回退'],defaultId:0,cancelId:0,
          message:'回到上一次导入前的规则书？',detail:'现有角色、世界和自建合集保持不变。'});
        return prompt.response===1 ? await run('rollback') : {canceled:true};
      }
      const selection=await dialog.showOpenDialog(window,{title:'导入本机 PF1e 中文规则书 v2.32.0',properties:['openFile'],
        filters:[{name:'中文规则书',extensions:['chm']}]});
      if (selection.canceled || !selection.filePaths[0]) return {canceled:true};
      const preview=await run('preview',{input:selection.filePaths[0]});
      const {revision,counts:c,audit:a}=preview;
      const confirm=await dialog.showMessageBox(window,{type:'question',buttons:['取消',preview.base?'更新规则书':'导入规则书'],defaultId:0,cancelId:0,
        message:'已核对 '+a.pages+' 页，是否启用本地资料？',
        detail:['法术 '+c.spells+' · 专长 '+c.feats+' · 特性 '+c.traits+' · 动作 '+c.actions+' · 物品 '+c.items+' · 生物 '+c.monsters,
          c.classes ? '职业 '+c.classes+' · 变体 '+c.archetypes+' · 神话 '+c.mythic : '',
          '保留自建冲突项 '+preview.custom+' 条，补充内置资料 '+preview.builtin+' 条。合并重复法术 '+a.duplicates+' 条，待核对 '+a.pending+' 条。',
          '职业表与法术正文的环位差异 '+a.levelConflicts+' 处，详情见各条目。未匹配到正文的法表记录 '+a.listUnmatched+' 条。',
          '仅本机宿主与 GM 可查看本地译文。切换后可回退，现有角色保持不变。'].filter(Boolean).join('\n')});
      return await run(confirm.response===1?'apply':'cancel',{revision});
    } finally { importing=false; }
  });
  handle('rpgmap:open-data', async () => {
    const error = await shell.openPath(paths.dataRoot);
    if (error) throw new Error(error);
    return { opened: true };
  });
  handle('rpgmap:import-package', (kind, repair) => pickImport(kind, repair));
  handle('rpgmap:import-world', () => pickImport('world'));
  handle('rpgmap:import-legacy-directory', async () => {
    const selection = await dialog.showOpenDialog(window, {
      title: '选择旧版 RPGmap 数据目录（map/）', properties: ['openDirectory'],
    });
    if (selection.canceled || !selection.filePaths[0]) return { canceled: true };
    const directory = path.resolve(selection.filePaths[0]);
    if (!(await stat(directory)).isDirectory()) throw new Error('请选择旧版数据目录。');
    return management('worlds/import-directory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory }) });
  });
  handle('rpgmap:launch-world', async worldId => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(worldId) || worldId.endsWith('.')) throw new Error('World ID 无效。');
    try {
      prepareRestartCompletion();
      const activated = await management('worlds/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ worldId }) });
      if (activated.restartRequired) await restartCompletion;
      else restartResolve?.();
      await window.loadURL(await currentGameUrl());
      return { launched: true };
    } finally {
      restartResolve?.();
      restartCompletion = null;
      restartResolve = null;
      restartReject = null;
    }
  });
  handle('rpgmap:show-setup', async () => {
    await window.loadURL(`${origin}/setup`);
    return { opened: true };
  });
  handle('rpgmap:set-port', async port => {
    if (development) throw Error('开发环境由系统自动分配回环端口。');
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口必须是 1024–65535 的整数。');
    try {
      prepareRestartCompletion();
      const changed = await management('settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ port }) });
      if (changed.restartRequired) await restartCompletion;
      else restartResolve?.();
      await window.loadURL(`${origin}/setup`);
      return { port, updated: true };
    } finally {
      restartResolve?.();
      restartCompletion = null; restartResolve = null; restartReject = null;
    }
  });
  handle('rpgmap:open-browser', async () => {
    if (development) throw Error('请使用独立浏览器配置打开开发环境，避免共享正式版凭据。');
    await shell.openExternal(await currentGameUrl());
    return { opened: true };
  });
  handle('rpgmap:exit', async () => {
    app.quit();
    return { closing: true };
  });
  handle('rpgmap:install-update', async () => {
    if (development) throw new Error('开发版禁止运行正式安装器。');
    if (candidateTest) throw new Error('候选测试期间不能从应用内运行安装器。');
    if (preview) throw new Error('试用版独立运行，请解压新的试用包到另一目录后启动。');
    const selection = await dialog.showOpenDialog(window, {
      title: '选择新版 RPGmap 安装器', properties: ['openFile'],
      filters: [{ name: 'RPGmap 安装器', extensions: ['exe'] }],
    });
    if (selection.canceled || !selection.filePaths[0]) return { canceled: true };
    const selected = selection.filePaths[0];
    const filename = path.basename(selected);
    if (!/^RPGmap-Setup-\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\.exe$/.test(filename)) throw new Error('请选择正式命名的 RPGmap-Setup-版本号.exe。');
    const checksum = await readFile(path.join(path.dirname(selected), 'SHA256SUMS.txt'), 'utf8').catch(() => '');
    const record = checksum.split(/\r?\n/).map(line => /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim())).find(match => match?.[2] === filename);
    if (!record) throw new Error('安装器目录缺少对应 SHA256SUMS.txt 校验记录。');
    const bytes = await readFile(selected);
    if (bytes[0] !== 0x4d || bytes[1] !== 0x5a || createHash('sha256').update(bytes).digest('hex') !== record[1].toLowerCase()) throw new Error('安装器校验失败，请重新下载完整交付文件。');
    const accepted = await dialog.showMessageBox(window, {
      type: 'question', buttons: ['保存并运行安装器', '取消'], defaultId: 1, cancelId: 1,
      title: '升级 RPGmap', message: `运行 ${filename}？`,
      detail: '已检查文件完整性。请使用可信来源提供的安装器；哈希校验不能确认发布者身份。RPGmap 将正常停服并保存用户数据，然后打开安装器。',
    });
    if (accepted.response !== 0) return { canceled: true };
    pendingInstaller = selected;
    app.quit();
    return { closing: true };
  });
}

function pipeLog(stream, name) {
  if (!stream) return;
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    pending += chunk;
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      log(`${name}: ${pending.slice(0, newline).replace(/\r$/, '')}`);
      pending = pending.slice(newline + 1);
    }
    if (pending.length > 32768) {
      log(`${name}: [overlong log line omitted]`);
      pending = '';
    }
  });
  stream.on('end', () => { if (pending) log(`${name}: ${pending}`); });
}

async function startServer(worldId, requestedPort) {
  await stat(paths.serverEntry);
  await stat(path.join(paths.staticDir, 'index.html'));
  let settings = {};
  try { settings = JSON.parse(await readFile(path.join(paths.configurationDir, 'settings.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`无法读取端口设置：${error.message}`); }
  const configuredPort = development || candidateTest ? 0 : Number(requestedPort ?? process.env.RPGMAP_PORT ?? settings.port ?? (preview ? 30040 : 30000));
  if (!Number.isInteger(configuredPort) || configuredPort < 0 || configuredPort > 65535) throw new Error('RPGmap 端口无效。');
  const child = utilityProcess.fork(paths.serverEntry, [], {
    cwd: paths.serverDir,
    serviceName: development ? 'RPGmapDev Local Server' : 'RPGmap Local Server',
    stdio: 'pipe',
    env: {
      ...process.env,
      HOST: development || candidateTest ? '127.0.0.1' : '0.0.0.0', PORT: String(configuredPort),
      RPGMAP_DESKTOP: '1',
      RPGMAP_DATA_DIR: paths.dataRoot,
      RPGMAP_STATIC_DIR: paths.staticDir,
      RPGMAP_PUBLIC_DIR: paths.staticDir,
      RPGMAP_PACKAGE_ROOT: paths.serverDir,
      RPGMAP_BUNDLED_MAPS_DIR: paths.bundledMapsDir,
      RPGMAP_VERIFY_BUNDLED: '1',
      RPGMAP_MANAGER_SECRET: managerSecret,
      RPGMAP_GM_SECRET: gmSecret,
      ...(worldId ? { RPGMAP_WORLD_ID: worldId } : {}),
    },
  });
  server = child;
  pipeLog(child.stdout, 'server');
  pipeLog(child.stderr, 'server error');
  child.on('exit', code => {
    log(`server exit: ${code}`);
    if (!shuttingDown && !restarting && window) {
      restartReject?.(new Error(`本地服务意外退出，退出码 ${code}。`));
      dialog.showMessageBox(window, { type: 'error', title: 'RPGmap 服务已停止', message: '本地服务已停止。请重新启动 RPGmap，存档将从持久化数据恢复。', detail: `退出码：${code}\n日志目录：${paths.logsDir}` });
    }
  });
  child.on('message', message => {
    if (message?.type === 'rpgmap:restart'
      && (!message.worldId || /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(message.worldId))
      && (message.port === undefined || Number.isInteger(message.port) && message.port >= 0 && message.port <= 65535)) {
      superviseRestart(child, message.worldId, message.port).catch(error => {
        log(`Restart failed: ${error.stack || error.message}`);
        restartReject?.(error);
        restarting = false;
        dialog.showErrorBox('World 启动失败', `${error.message}\n请重新打开 RPGmap。`);
      });
    }
  });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error('本地服务启动超时，请查看日志。')); }, 60000);
    const onExit = code => { cleanup(); reject(new Error(`本地服务启动失败，退出码 ${code}。`)); };
    const onMessage = message => {
      if (message?.type !== 'rpgmap:ready') return;
      if (!Number.isInteger(message.port) || message.port < 1 || message.port > 65535) return;
      cleanup();
      resolve(`http://127.0.0.1:${message.port}`);
    };
    function cleanup() { clearTimeout(timeout); child.removeListener('exit', onExit); child.removeListener('message', onMessage); }
    child.once('exit', onExit);
    child.on('message', onMessage);
  });
}

const partition = development ? 'persist:rpgmap-development' : 'persist:rpgmap-desktop';

async function authorizeDesktopSession() {
  await session.fromPartition(partition).cookies.set({
    url: origin, name: 'rpgmap_manager', value: managerSecret,
    path: '/', httpOnly: true, secure: false, sameSite: 'strict',
  });
}

async function superviseRestart(child, worldId, port) {
  if (restarting || shuttingDown) return;
  restarting = true;
  log(`Restarting service: world=${worldId || 'catalog'} port=${port ?? 'configured'}; waiting for persistence.`);
  await stopUtilityProcess(child, { onTimeout: () => log('World switch graceful stop timed out.') });
  if (shuttingDown) return;
  origin = await startServer(worldId, port);
  await authorizeDesktopSession();
  restarting = false;
  if (restartResolve) restartResolve();
  else await window?.loadURL(`${origin}/setup`);
  log(`World ready: ${worldId}`);
}

async function createWindow() {
  const desktopSession = session.fromPartition(partition);
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktopSession.setPermissionCheckHandler(() => false);
  // HTTP cookies are host-scoped, not port-scoped. Never forward the launcher
  // credential to an unrelated service running on another loopback port.
  desktopSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (!isLocalApplicationUrl(details.url, origin)) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'cookie') headers[key] = String(headers[key]).split(';').filter(item => !/^\s*rpgmap_manager=/.test(item)).join(';');
      }
    }
    callback({ requestHeaders: headers });
  });
  await authorizeDesktopSession();
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 640,
    title: `${development ? 'RPGmapDev' : 'RPGmap'} ${app.getVersion()}`, backgroundColor: '#f2eee6', show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      session: desktopSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  if (development) {
    window.on('page-title-updated', event => event.preventDefault());
    const downloads = path.join(paths.dataRoot, 'downloads');
    mkdirSync(downloads, { recursive: true });
    desktopSession.setDownloadPath(downloads);
  }
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => { if (!isLocalApplicationUrl(target, origin)) event.preventDefault(); });
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.on('close', event => {
    if (!quitReady) { event.preventDefault(); app.quit(); }
  });
  window.on('closed', () => { window = null; });
  window.once('ready-to-show', () => { if (!(process.env.NODE_ENV === 'test' && process.env.RPGMAP_TEST_HIDE_WINDOW === '1')) window?.show(); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'RPGmap', submenu: [
      { label: '返回管理首页', click: () => window?.loadURL(`${origin}/setup`) },
      { label: '打开用户数据目录', click: () => shell.openPath(paths.dataRoot) },
      { type: 'separator' }, { label: '退出', click: () => app.quit() },
    ] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '显示', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
  ]));
  registerBridge();
  await window.loadURL(`${origin}/setup`);
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Closing local service; waiting for persistence.');
  window?.webContents.send('rpgmap:closing');
  await stopUtilityProcess(server, { onTimeout: () => log('Graceful stop timed out; preserving the service and blocking exit/update.') });
  log('Desktop shutdown complete.');
  if (logStream) await new Promise(resolve => logStream.end(resolve));
  if (pendingInstaller) {
    const installer = spawn(pendingInstaller, [], { detached: true, stdio: 'ignore', windowsHide: true });
    installer.on('error', error => dialog.showErrorBox('安装器无法启动', error.message));
    installer.unref();
  }
  quitReady = true;
  app.quit();
}

function handleShutdownFailure(error) {
  log(`Desktop shutdown blocked: ${error.stack || error.message}`);
  shuttingDown = false;
  pendingInstaller = null;
  dialog.showErrorBox('RPGmap 尚未完成保存', `${error.message}\n程序未启动安装器。${paths ? `\n日志目录：${paths.logsDir}` : ''}`);
  window?.show();
  window?.focus();
}

function handleSecondInstance(_event, commandLine) {
  if (commandLine.includes('--rpgmap-exit-existing')) {
    app.quit();
    return;
  }
  if (window?.isMinimized()) window.restore();
  window?.show();
  window?.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', handleSecondInstance);
  app.on('before-quit', event => { if (!quitReady) { event.preventDefault(); shutdown().catch(handleShutdownFailure); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    paths = desktopPaths();
    await mkdir(paths.logsDir, { recursive: true });
    await mkdir(paths.configurationDir, { recursive: true });
    app.setPath('userData', paths.configurationDir);
    logStream = createWriteStream(path.join(paths.logsDir, `desktop-${new Date().toISOString().slice(0, 10)}.log`), { flags: 'a' });
    log(`RPGmap ${app.getVersion()} | data=${paths.dataRoot} | resources=${paths.runtimeRoot}`);
    const receipt = await verifyInstalledPayload({
      manifestPath: path.join(app.isPackaged ? paths.runtimeRoot : path.dirname(paths.runtimeRoot), 'INSTALL-MANIFEST.json'),
      runtimeRoot: paths.runtimeRoot,
      applicationRoot: app.isPackaged ? app.getAppPath() : path.join(path.dirname(paths.runtimeRoot), 'application'),
      version: app.getVersion(), development,
    });
    try {
      const discoveryModule = await import(pathToFileURL(path.join(paths.serverDir, 'runtime-discovery.mjs')).href);
      await discoveryModule.writeInstallManifest({
        version: app.getVersion(),
        exePath: process.execPath,
        installDir: path.dirname(process.execPath),
        userDataDir: paths.dataRoot,
      });
    } catch (error) {
      log(`Install manifest write skipped: ${error?.message || error}`);
    }
    origin = await startServer();
    await createWindow();
    await management('catalog');
    const readyRecord = path.join(paths.configurationDir, 'last-successful-program.json');
    await writeFile(`${readyRecord}.tmp`, `${JSON.stringify({ ...receipt, at: new Date().toISOString(), applicationDirectory: path.dirname(paths.runtimeRoot) }, null, 2)}\n`);
    await rename(`${readyRecord}.tmp`, readyRecord);
    if (development && process.env.NODE_ENV === 'test' && process.env.RPGMAP_TEST_HIDE_WINDOW === '1') {
      // Headless development probes coordinate through a private per-session directory.
      const done = path.join(paths.configurationDir, 'end-probe');
      const timer = setInterval(() => {
        if (require('node:fs').existsSync(done)) { clearInterval(timer); app.quit(); }
      }, 200);
      setTimeout(() => app.quit(), 90000).unref();
    }
    log(`Program startup check passed: ${receipt.files} files, ${receipt.manifestSha256}`);
  }).catch(async error => {
    log(error.stack || error.message);
    if (development && process.env.RPGMAP_TEST_HIDE_WINDOW === '1') console.error(error.message);
    else dialog.showErrorBox('RPGmap 无法启动', `${error.message}\n${paths ? `日志目录：${paths.logsDir}` : ''}`);
    await shutdown();
  });
}
