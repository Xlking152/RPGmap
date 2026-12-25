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
      { id: 'world-b', name: '西北行旅', ruleset: { id: 'infinite-horror', version: '1.1.0' }, sceneCount: 1, backups: [{ id: 'backup-b', reason: 'manual', createdAt: '2026-10-15T09:00:00Z' }] },
    ],
    connection: { port: 30000, playerUrls: ['http://192.168.1.2:30000'], joinCode: 'ABCD', mcpUrl: 'http://127.0.0.1:30000/mcp' },
  };
}

async function setup({ catalog = fixture(), storage = new Map(), desktop, post, confirm = () => true, clipboard } = {}) {
  const container = new Element('div'), requests = [];
  const context = {
    document: { createElement: tag => new Element(tag), title: '' },
    location: { origin: 'http://127.0.0.1:30000', port: '30000', assign() {} },
    URL, module: { exports: {} }, confirm, mcpProfiles, mcpEndpoint,
    globalThis: { navigator: { clipboard }, localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } },
  };
  vm.runInNewContext(script, context);
  const api = await context.module.exports.startDesktopSetup({ container, desktop, fetchImpl: async (url, options) => {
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
