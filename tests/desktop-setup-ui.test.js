import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { mcpEndpoint, mcpProfiles } from '../src/ui/mcp-endpoint.js';

const source = await readFile(new URL('../src/app/desktop-setup.js', import.meta.url), 'utf8');
const script = `${source.replace(/^import .*;\r?\n/gm, '').replace('export async function startDesktopSetup', 'async function startDesktopSetup')}\nmodule.exports = { startDesktopSetup };`;

class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {};
    this.listeners = new Map(); this.value = ''; this.hidden = false; this.disabled = false;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
    if (['value', 'type', 'id'].includes(name)) this[name] = value;
  }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  append(...children) { children.forEach(node => { node.parent = this; this.children.push(node); }); }
  prepend(...children) { children.forEach(node => { node.parent = this; }); this.children.unshift(...children); }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
  focus() { this.focused = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() { return this.disabled ? undefined : this.listeners.get('click')?.({}); }
  event(type) { return this.listeners.get(type)?.({ preventDefault() {} }); }
}

const descendants = node => [node, ...node.children.flatMap(descendants)];
const hasClass = (node, name) => node.className?.split(' ').includes(name);
const findClass = (node, name) => descendants(node).find(item => hasClass(item, name));
const findText = (node, tag, text) => descendants(node).find(item => item.tag === tag && item.textContent === text);
const fieldByLabel = (node, label) => descendants(node).find(item => item.attributes['aria-label'] === label);

function fixture() {
  return {
    appVersion: '3.0.0', activeWorldId: 'world-a',
    maps: [{ id: 'lanzhou', version: '1.1.0', name: '北宋兰州城', previewUrl: '/api/packages/maps/lanzhou/1.1.0/files/preview.webp' }],
    rulesets: [{ id: 'infinite-horror', version: '1.1.0', name: '无限规则', builtIn: true }],
    worlds: [
      { id: 'world-a', name: '兰州纪事', ruleset: { id: 'infinite-horror', version: '1.1.0' }, sceneCount: 2, updatedAt: '2026-10-16T10:00:00Z', backups: [{ id: 'backup-a', reason: 'manual', createdAt: '2026-10-16T09:00:00Z' }] },
      { id: 'world-b', name: '西北行旅', ruleset: { id: 'infinite-horror', version: '1.1.0' }, sceneCount: 1, backups: [{ id: 'backup-b', accessCount: 0, reason: 'manual', createdAt: '2026-10-15T09:00:00Z' }] },
    ],
    connection: { port: 30000, playerUrls: ['http://192.168.1.2:30000'], joinCode: 'ABCD', mcpUrl: 'http://127.0.0.1:30000/mcp' },
  };
}

async function setup({ catalog = fixture(), storage = new Map(), desktop, post, confirm = () => true, clipboard, health, assign = () => {} } = {}) {
  const container = new Element('div'), requests = [];
  const context = {
    document: { createElement: tag => new Element(tag), title: '' },
    location: { origin: 'http://127.0.0.1:30000', port: '30000', assign },
    URL, AbortSignal, setTimeout: fn => setImmediate(fn), module: { exports: {} }, confirm, mcpProfiles, mcpEndpoint,
    globalThis: { navigator: { clipboard }, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } },
  };
  vm.runInNewContext(script, context);
  const api = await context.module.exports.startDesktopSetup({ container, desktop, fetchImpl: async (url, options) => {
    if (url === '/api/health' && health) return health(options);
    requests.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : undefined });
    if (options.method === 'GET') return { ok: true, json: async () => structuredClone(catalog) };
    return post ? post(url, options) : { ok: true, json: async () => ({}) };
  } });
  const panel = name => descendants(container).find(node => node.dataset.view === name);
  const navigate = name => {
    const navigation = findClass(container, 'setup-navigation');
    return navigation.children.find(node => node.children.some(child => child.textContent === name)).click();
  };
  return { container, api, requests, panel, navigate, storage };
}

test('installed art follows the active scene and a map in any scene cannot be uninstalled', async () => {
  const catalog = fixture();
  catalog.worlds[0].activeSceneId = 'second';
  catalog.worlds[0].scenes = [{ id: 'first', mapPackage: { id: 'another', version: '1' } },
    { id: 'second', mapPackage: { id: 'lanzhou', version: '1.1.0' } }];
  const ui = await setup({ catalog });
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail-preview').attributes.src, catalog.maps[0].previewUrl);
  const remove = descendants(ui.panel('maps')).find(node => node.tag === 'button');
  const cardDelete = descendants(findClass(ui.panel('maps'), 'setup-map-card')).find(node => node.tag === 'button');
  assert.ok(cardDelete && cardDelete.disabled);
  assert.equal(cardDelete.textContent, '删除地图');
  assert.match(cardDelete.attributes.title || '', /删除对应世界/);
  assert.equal(remove.disabled, false);
});

test('P8: child scenes mark only their own installed regional map version in use', async () => {
  const catalog = fixture();
  const item = { id:'region', name:'区域', scenes:[{id:'region-market'}] };
  catalog.maps = [{...item,version:'1.2.0'}, {...item,version:'1.3.0'}];
  catalog.worlds[0].scenes = [{mapPackage:{id:'region-market',version:'1.3.0'}}];
  const ui = await setup({catalog});
  const buttons = descendants(ui.panel('maps')).filter(node => node.tag === 'button' && node.textContent === '删除地图');
  assert.deepEqual(buttons.map(b=>b.disabled),[false,true]);
});

test('P8: unreadable recovery points are reported by filename without hiding healthy worlds or backups', async () => {
  const catalog = fixture();
  catalog.unreadableBackups = ['broken.json', 'partial.json'];
  const ui = await setup({ catalog });
  for (const page of ['worlds','backups']) {
    const note = findClass(ui.panel(page), 'setup-warning');
    assert.match(note.textContent, /2 个恢复点/);
    assert.match(note.textContent, /backups.*broken\.json.*partial\.json/);
  }
  assert.ok(findClass(ui.panel('worlds'), 'setup-world-row'));
  assert.ok(findClass(ui.panel('backups'), 'setup-backup-row'));
});

test('recovery point search scopes matching records and hides stale restore actions', async () => {
  const ui = await setup();
  const backups = ui.panel('backups');
  const query = fieldByLabel(backups, '搜索恢复点名称或日期');
  query.value = '2026-10-15';
  query.event('input');
  assert.equal(findClass(backups, 'setup-detail').hidden, true);
  query.value = '2026-10-16';
  query.event('input');
  assert.equal(findClass(backups, 'setup-detail').hidden, false);
});

test('management navigation persists its selected view and separates five work areas', async () => {
  const storage = new Map();
  const first = await setup({ storage });
  assert.equal(first.panel('worlds').hidden, false);
  assert.equal(descendants(first.container).filter(node => node.dataset.view).length, 5);
  await first.navigate('地图');
  assert.equal(first.panel('worlds').hidden, true);
  assert.equal(first.panel('maps').hidden, false);
  await first.api.refresh();
  assert.equal(first.panel('maps').hidden, false);
  assert.equal(storage.get('rpgmap:management:view'), 'maps');
  const second = await setup({ storage });
  assert.equal(second.panel('maps').hidden, false);
  assert.equal(second.panel('settings').hidden, true);
});

test('world search filters keyed rows without replacing the input and selection opens real details', async () => {
  const ui = await setup();
  const input = fieldByLabel(ui.container, '搜索世界名称或规则');
  const rows = descendants(ui.panel('worlds')).filter(node => hasClass(node, 'setup-world-row'));
  input.value = '西北'; await input.event('input');
  assert.deepEqual(rows.map(row => row.hidden), [true, false]);
  assert.equal(fieldByLabel(ui.container, '搜索世界名称或规则'), input);
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail-title').children[0].textContent, '西北行旅');
  await fieldByLabel(ui.panel('worlds'), '查看 西北行旅').click();
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail-title').children[0].textContent, '西北行旅');
  assert.equal(rows[1].dataset.selected, 'true');
  input.value = '不存在'; await input.event('input');
  assert.equal(findText(ui.panel('worlds'), 'h3', '没有匹配的世界').parent.hidden, false);
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail').hidden, true);
  input.value = '无限规则'; await input.event('input');
  assert.deepEqual(rows.map(row => row.hidden), [false, false]);
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail').hidden, false);
});

test('world deletion requires confirmation and sends DELETE /api/manage/worlds', async () => {
  let accepted = false;
  const ui = await setup({ confirm: () => accepted });
  const detailDelete = findText(findClass(ui.panel('worlds'), 'setup-detail'), 'button', '删除世界');
  assert.ok(detailDelete, 'detail panel exposes a 删除世界 button');
  await detailDelete.click();
  assert.equal(ui.requests.some(req => req.method === 'DELETE'), false);
  accepted = true;
  const rowDelete = fieldByLabel(ui.panel('worlds'), '删除世界 西北行旅');
  assert.ok(rowDelete, 'world list row exposes a quick delete button');
  await rowDelete.click();
  const deleted = ui.requests.find(req => req.method === 'DELETE');
  assert.equal(deleted?.url, '/api/manage/worlds?id=world-b');
});

test('management previews come from catalog references and never assume an installed map belongs to a world', async () => {
  const catalog = fixture();
  const ui = await setup({ catalog });
  assert.equal(descendants(ui.panel('worlds')).some(node => node.tag === 'img'), false);
  assert.equal(findClass(ui.panel('maps'), 'setup-map-preview').attributes.src, catalog.maps[0].previewUrl);
  catalog.worlds[0].mapPackage = { id: 'lanzhou', version: '1.1.0' };
  await ui.api.refresh();
  assert.equal(findClass(ui.panel('worlds'), 'setup-detail-preview').attributes.src, catalog.maps[0].previewUrl);
});

test('create world dialog validates blank selections and submits selected package references', async () => {
  const ui = await setup();
  await findText(ui.container, 'button', '新建世界').click();
  const dialog = findClass(ui.container, 'setup-dialog');
  assert.equal(dialog.open, true);
  assert.equal(fieldByLabel(dialog, 'World 名称').focused, true);
  const form = findClass(dialog, 'setup-create-world');
  fieldByLabel(dialog, 'World 名称').value = '  新旅程  ';
  fieldByLabel(dialog, 'World 规则').value = '';
  await form.event('submit');
  assert.equal(ui.requests.some(request => request.method === 'POST'), false);
  assert.equal(dialog.open, true, 'failed creation retains the editable dialog');
  fieldByLabel(dialog, 'World 规则').value = '0';
  await form.event('submit');
  const submitted = ui.requests.find(request => request.url === '/api/manage/worlds');
  assert.deepEqual(submitted.body, { name: '新旅程', ruleset: { id: 'infinite-horror', version: '1.1.0' }, mapPackage: { id: 'lanzhou', version: '1.1.0' } });
  assert.equal(dialog.open, false);
  assert.equal(findClass(ui.container, 'setup-dialog'), undefined);
});

test('missing packages disable create and unavailable world launch without hiding dependency errors', async () => {
  const catalog = fixture(); catalog.maps = [];
  catalog.worlds[0].missingDependencies = [{ id: 'lanzhou', version: '1.1.0' }];
  const ui = await setup({ catalog });
  const detail = findClass(ui.panel('worlds'), 'setup-detail');
  assert.equal(findText(detail, 'button', '启动世界').disabled, true);
  assert.match(findClass(detail, 'setup-warning').textContent, /lanzhou@1\.1\.0/);
  await findText(ui.container, 'button', '新建世界').click();
  assert.equal(findText(findClass(ui.container, 'setup-dialog'), 'button', '创建世界').disabled, true);
});

test('damaged rules stay searchable without being selectable, and repair targets only the original fingerprint', async () => {
  const catalog = fixture();
  const pin = { id: 'broken', version: '1.2', fingerprint: 'a'.repeat(64) };
  catalog.activeWorldId = null;
  catalog.worlds[0].ruleset = { id: pin.id, version: pin.version };
  catalog.worlds[0].missingDependencies = [{ ...pin, code: 'ruleset_archive_corrupt' }];
  catalog.unavailableRulesets = [
    { ...pin, title: '待修复', code: 'ruleset_archive_corrupt', repairable: true },
    { id: 'conflict', version: '2.0', code: 'ruleset_builtin_conflict', repairable: false },
  ];
  const calls = [];
  const ui = await setup({ catalog, desktop: { importPackage: async (kind, target) => {
    calls.push([kind, { ...target }]); return { canceled: true };
  } } });
  const detail = findClass(ui.panel('worlds'), 'setup-detail');
  assert.equal(findText(detail, 'button', '启动世界').disabled, true);
  assert.match(findClass(detail, 'setup-warning').textContent, /broken@1\.2.*ruleset_archive_corrupt/);
  await findText(detail, 'button', '查看规则包').click();
  const rules = ui.panel('rulesets');
  assert.equal(rules.hidden, false);
  const rows = descendants(rules).filter(n => n.tag === 'article');
  assert.equal(rows.filter(row => !row.hidden).length, 1);
  assert.equal(descendants(rules).filter(n => n.textContent === '用原包修复').length, 1);
  await findText(rules, 'button', '用原包修复').click();
  assert.deepEqual(calls, [['ruleset', pin]]);
  assert.equal(ui.requests.some(req => req.method !== 'GET'), false);
  await ui.navigate('世界');
  await findText(ui.container, 'button', '新建世界').click();
  const select = fieldByLabel(findClass(ui.container, 'setup-dialog'), 'World 规则');
  assert.equal(select.children.length, 2, 'placeholder and available rule only');
});

test('rules list shows exact dependencies, declared assets and removal protection for dependents and backups', async () => {
  const catalog = fixture();
  const base = { id: 'base', version: '1' };
  catalog.rulesets.push(base, {
    id: 'addon', version: '2', dependencies: [base], resources: { icon: 'assets/图标.png' },
    references: [{ worldId: 'archived', backupId: 'keep' }], migrations: [{ from: '1', to: '2' }],
  });
  const ui = await setup({ catalog });
  const rows = descendants(ui.panel('rulesets')).filter(n => n.tag === 'article');
  const baseButton = findText(rows[1], 'button', '卸载'), addonButton = findText(rows[2], 'button', '卸载');
  assert.ok(baseButton.disabled && addonButton.disabled);
  assert.match(baseButton.attributes.title, /addon@2/);
  assert.match(addonButton.attributes.title, /archived.*恢复点 keep/);
  for (const value of ['base@1', 'assets/图标.png', '1 → 2']) assert.ok(findText(rows[2], 'dd', value));
});

test('confirmed removal submits the fingerprint shown to the operator', async () => {
  const catalog = fixture();
  const fingerprint = 'c'.repeat(64);
  catalog.rulesets.push({ id: 'external', version: '1', fingerprint });
  let prompt;
  const ui = await setup({ catalog, confirm: message => { prompt = message; return true; } });
  await findText(ui.panel('rulesets'), 'button', '卸载').click();
  assert.ok(prompt.includes(fingerprint));
  assert.equal(ui.requests.find(r => r.method === 'DELETE')?.url, '/api/manage/rulesets?id=external&version=1&fingerprint=' + fingerprint);
});

test('web startup waits past the outgoing server, a closed port and a mismatched version before using fresh connection details', async () => {
  const catalog = fixture(), targets = [];
  const target = catalog.worlds[1];
  let count = 0;
  const ui = await setup({
    catalog, assign: url => targets.push(url),
    post: async () => ({ ok: true, json: async () => ({ restartRequired: true, connection: { hostUrl: '/#old' } }) }),
    health: async () => {
      count++;
      if (count === 2) throw new Error('closed');
      if (count === 4) {
        catalog.activeWorldId = target.id;
        catalog.connection.hostUrl = '/#ready';
      }
      const world = { initialized: true, worldId: count === 1 ? 'world-a' : target.id,
        ruleset: count === 3 ? { ...target.ruleset, version: '2' } : target.ruleset };
      return { ok: true, json: async () => ({ world }) };
    },
  });
  await fieldByLabel(ui.panel('worlds'), '查看 西北行旅').click();
  await findText(findClass(ui.panel('worlds'), 'setup-detail'), 'button', '启动世界').click();
  assert.equal(count, 4);
  assert.deepEqual(targets, ['http://127.0.0.1:30000/#ready']);
});

test('backup restore uses the selected world and record, and cancellation performs no write', async () => {
  let accepted = false;
  const ui = await setup({ confirm: () => accepted });
  await ui.navigate('恢复点');
  const selector = fieldByLabel(ui.panel('backups'), '恢复点所属世界');
  selector.value = 'world-b'; await selector.event('change');
  await findText(ui.panel('backups'), 'button', '恢复此记录').click();
  assert.equal(ui.requests.some(request => request.url.endsWith('/restore')), false);
  accepted = true;
  await findText(ui.panel('backups'), 'button', '恢复此记录').click();
  assert.deepEqual(ui.requests.find(request => request.url.endsWith('/restore')).body, { worldId: 'world-b', backupId: 'backup-b' });
  assert.equal(ui.panel('backups').hidden, false);
});

test('old restore points require an explicit confirmed access policy', async () => {
  for (const [label, accessPolicy] of [['恢复并保留当前玩家', 'keep-current'], ['恢复并清空玩家', 'reset']]) {
    let accepted = false;
    const ui = await setup({ confirm: message => { assert.match(message, /玩家/); return accepted; } });
    await ui.navigate('恢复点');
    const panel = ui.panel('backups');
    assert.equal(findText(panel, 'button', '恢复此记录'), undefined);
    await findText(panel, 'button', label).click();
    assert.equal(ui.requests.some(request => request.url.endsWith('/restore')), false);
    accepted = true;
    await findText(panel, 'button', label).click();
    assert.deepEqual(ui.requests.find(request => request.url.endsWith('/restore')).body,
      { worldId: 'world-a', backupId: 'backup-a', accessPolicy });
  }
});

test('settings preserve desktop integration, display MCP endpoints, and validate port', async () => {
  const calls = [];
  const desktop = Object.fromEntries(['importWorld', 'importLegacyDirectory', 'openDataDirectory', 'openGameInBrowser', 'installUpdate', 'exit', 'setPort', 'launchWorld'].map(name => [name, async value => calls.push([name, value])]));
  const ui = await setup({ desktop });
  await ui.navigate('设置');
  assert.ok(findText(ui.panel('settings'), 'code', 'http://127.0.0.1:30000/mcp'));
  for (const title of ['打开用户数据目录', '导入旧版数据目录', '在浏览器打开游戏', '运行新版安装器', '保存并退出']) await findText(ui.panel('settings'), 'button', title).click();
  assert.deepEqual(calls.map(call => call[0]), ['openDataDirectory', 'importLegacyDirectory', 'openGameInBrowser', 'installUpdate', 'exit']);
  let port = fieldByLabel(ui.panel('settings'), '服务端口'); port.value = '80';
  await findClass(ui.panel('settings'), 'setup-port-form').event('submit');
  assert.equal(calls.some(call => call[0] === 'setPort'), false);
  port = fieldByLabel(ui.panel('settings'), '服务端口'); port.value = '31000';
  await findClass(ui.panel('settings'), 'setup-port-form').event('submit');
  assert.deepEqual(calls.at(-1), ['setPort', 31000]);
  const browser = await setup();
  assert.equal(findText(browser.container, 'button', '保存并退出'), undefined);
  assert.ok(findText(browser.panel('settings'), 'button', '导入旧版存档'));
});

test('management requests render server text safely and preserve the last valid catalog on mutation failure', async () => {
  const catalog = fixture(); catalog.worlds[0].name = '<img src=x onerror=alert(1)>';
  const ui = await setup({ catalog, post: async () => ({ ok: false, status: 409, json: async () => ({ message: '备份失败', references: [{ worldId: 'world-a' }] }) }) });
  assert.ok(findText(ui.panel('worlds'), 'h3', '<img src=x onerror=alert(1)>'));
  await findText(findClass(ui.panel('worlds'), 'setup-detail'), 'button', '建立恢复点').click();
  const status = descendants(ui.container).find(node => node.attributes.role === 'status');
  assert.match(status.textContent, /备份失败.*world-a/);
  assert.equal(status.dataset.error, 'true');
  assert.equal(descendants(ui.panel('worlds')).filter(node => hasClass(node, 'setup-world-row')).length, 2);
});

test('management copies the selected MCP profile and quotes the installed Stdio path across refresh', async () => {
  const catalog = fixture(), copied = [];
  catalog.connection.mcpStdioPath = 'D:\\TRPG\\RPG map\\resources\\mcp\\src\\stdio.mjs';
  const ui = await setup({ catalog, clipboard: { writeText: async value => copied.push(value) } });
  const control = name => fieldByLabel(ui.panel('settings'), name);
  const profile = control('MCP 工具组');
  assert.equal(profile.value, 'all');
  profile.value = 'rules';
  profile.event('change');
  await control('复制 MCP 地址').click();
  assert.equal(control('MCP 工具组').value, 'rules');
  await control('复制 MCP Stdio 命令').click();
  const url = catalog.connection.mcpUrl + '?profile=rules';
  assert.deepEqual(copied, [url, 'node "' + catalog.connection.mcpStdioPath + '" --url "' + url + '"']);
});
