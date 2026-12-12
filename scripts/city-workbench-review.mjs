import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { readUiReviewOptions } from './ui-review-options.mjs';

const root = path.resolve(import.meta.dirname, '..');
const { sessionName, mapVersion } = readUiReviewOptions(['--city', 'workbench', ...process.argv.slice(2)]);
const folder = path.join(root, 'output', sessionName);
const session = JSON.parse(await readFile(path.join(folder, 'session.json'), 'utf8'));
assert.equal(path.resolve(session.dataRoot), path.join(folder, 'data'));
assert.equal(new URL(session.hostUrl).origin, session.origin);
assert.equal(new URL(session.hostUrl).hostname, '127.0.0.1');
const { world: hostedWorld } = await (await fetch(session.origin + '/api/health')).json();
assert.equal(hostedWorld.worldId, session.worldId);
assert.equal(hostedWorld.mapPackage.version, mapVersion);
const output = path.join(root, 'output', 'playwright', sessionName);
await mkdir(output, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.RPGMAP_PLAYWRIGHT_CORE || 'playwright-core');
const browser = await chromium.launch({channel: 'chrome', headless: true});
const ctx = await browser.newContext({viewport: {width: 1440, height: 900}});
const page = await ctx.newPage();
const errors = [];
const capture = async (name) => {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page overflow: ' + name);
  await page.screenshot({path:path.join(output, name + '.png')});
};
page.on('pageerror', error=>errors.push(error.message));
page.on('response', response=>{if(response.status()>=400)errors.push(response.status()+' '+new URL(response.url()).pathname);});
try {
  const manager = await browser.newContext();
  await manager.addCookies([{ url:session.origin, name:'rpgmap_manager', value:session.managerSecret, httpOnly:true, sameSite:'Strict' }]);
  const setup = await manager.newPage();
  setup.on('pageerror',error=>errors.push(error.message));
  setup.on('response',response=>{if(response.status()>=400)errors.push(response.status()+' '+new URL(response.url()).pathname);});
  await setup.goto(session.origin+'/setup');
  const query = setup.getByLabel('搜索世界名称或规则');
  for(const [layout,width,height] of [['desktop',1440,900],['mobile',390,844]]) {
    await setup.setViewportSize({width,height});
    await query.fill('未匹配-9');
    await setup.getByText('没有匹配的世界').waitFor();
    assert.equal(await setup.getByLabel('世界详情').isVisible(),false);
    await query.fill('兰州');
    await setup.getByLabel('世界详情').waitFor();
    assert(await setup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await setup.screenshot({path:path.join(output,layout+'-setup.png'),mask:[setup.locator('.setup-connection')]});
  }
  await manager.close();
  await page.goto(session.hostUrl);
  await page.waitForFunction(()=>document.querySelector('#app')?.rpgMapApp?.multiplayer.getStatus()?.session?.role === 'gm');
  const portrait = 'data:image/webp;base64,' + (await readFile(path.join(root,'scripts/fixtures/ui-silver-portrait.webp'))).toString('base64');
  await page.evaluate(async ({worldId, portrait, start}) => {
    const api = document.querySelector('#app').rpgMapApp, world = api.world.get();
    if (world.id !== worldId) throw new Error('Review world changed');
    const actor = id => ({...api.ruleset.actor.createFromImport({formName:'普通',identity:{name:id==='city-runner'?'西市行旅':'州衙书记'},
      avatarDataUrl:id==='city-runner'?portrait:null,resources:{hp:{max:24},stamina:{max:12},willpower:{max:10}},attributes:[],
      checks:{skills:[],saves:[]},badStatuses:[],combat:{attacks:[],defenses:[]},source:{type:'manual'}},{actorId:id}),id,type:'pc',partyId:'west-market'});
    const ops = [];
    for(const id of ['city-runner','city-clerk']) if(!world.actors.some(entry=>entry.id === id))
      ops.push({type:'actor.upsert',payload:{actor:actor(id)}});
    if(!api.tokens.get('city-runner-token'))ops.push({type:'token.create',payload:{sceneId:world.activeSceneId,token:{
      id:'city-runner-token',name:'西市行旅',actorId:'city-runner',actorLink:true,placement:'map',...start,
      diameterMeters:1,elevationMeters:0,visibility:{mode:'public',userIds:[]},effects:[]}}});
    if(ops.length)await api.world.performOperations(ops,{source:'city-workbench-review'});
    for(const [id,title,folder,mode,markdown] of [
      ['city-gate-note','北门交接簿','城防','public','## 今日交接\n北门开关与渡口通行由当班守卫记录。\n\n- 西市集合\n- 北门交接\n- 浮桥会合'],
      ['city-market-note','西市货单','街市','gm','## 船货\n收货地点：黄河浮桥。']]){
      if(!api.journals.list().some(entry=>entry.id === id))
        await api.journals.save({entry:{id,title,folder,visibility:{mode,userIds:[]}},markdown});
    }
    await api.chat.message('西市行旅已到北门。');
    await api.chat.combat('北门巡查 · 第一回合');
  },{worldId:session.worldId,portrait,start:mapVersion === '1.1.2' ? {x:3268.5,y:2195.5} : {x:3370.5,y:1774.5}});
  await page.locator('.leaflet-container .leaflet-pane svg [data-feature-id="gate-north"]').first().waitFor({state:'attached'});
  for (const [layout, width, height] of [['desktop',1440,900],['mobile',390,844]]) {
    await page.setViewportSize({width,height});
    const toggle=page.locator('[data-inspector-toggle]');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await page.locator('[data-ui-panel="actors"]').click();
    const scope = page.getByLabel('角色范围'); await scope.selectOption('placed');
    assert.equal(await page.locator('[data-entity-list] article:visible').count(),1);
    await capture(layout+'-actors');
    await page.locator('[data-entity-action="scene-tokens"]:visible').click();
    await page.locator('.entity-sheet[data-token-id="city-runner-token"]').waitFor();
    await capture(layout+'-instance-sheet');
    await page.getByRole('button',{name:'关闭角色卡'}).click();
    await scope.selectOption('unplaced'); assert.equal(await page.locator('[data-actor-id="city-clerk"]:visible').count(),1);
    await page.locator('[data-ui-sidebar="chat"]').click();
    await page.getByLabel('筛选跑团记录').selectOption('combat');
    await page.locator('.chat-log .chat-entry.combat').first().waitFor();
    assert.equal(await page.locator('.chat-log .chat-entry.chat').count(),0); await capture(layout+'-history');
    const commands = page.locator('[data-world-commands] > summary');
    if (await commands.isVisible() && !await page.locator('[data-journal]').isVisible()) await commands.click();
    await page.locator('[data-journal]').click();
    const journal=page.locator('.journal-dialog[open]');
    const search=journal.getByLabel('搜索资料');await search.fill('城防');
    await journal.getByRole('button',{name:'北门交接簿'}).click();
    await journal.getByText('今日交接',{exact:true}).waitFor();
    assert.equal(await journal.getByRole('button',{name:'西市货单'}).count(),0);await capture(layout+'-journal');
    const panes = await journal.evaluate(dialog => {
      const rect = name => dialog.querySelector(name).getBoundingClientRect().toJSON();
      return { index: rect('.journal-index'), reader: rect('.journal-main') };
    });
    assert(panes.reader.width > 120 && panes.reader.height > 90, 'Journal reader must remain usable');
    assert(layout === 'desktop' ? panes.index.right <= panes.reader.left + 1 : panes.index.bottom <= panes.reader.top + 1,
      'Journal navigation must not cover the reader');
    await journal.getByRole('button',{name:'编辑',exact:true}).click();
    await journal.getByLabel('可见范围').selectOption('party');await journal.getByLabel('队伍 ID').waitFor();
    assert.equal(await journal.getByLabel('用户 ID').count(),0);
    await journal.getByRole('button',{name:'取消',exact:true}).click();
    await journal.getByRole('button',{name:'关闭资料页'}).click();
  }
  assert.deepEqual(errors,[]);
  await writeFile(path.join(output,'review.json'),JSON.stringify({passed:true,mapVersion:hostedWorld.mapPackage.version,widths:[1440,390],managerSearch:true,actorScopes:true,instanceSheet:true,combatFilter:true,journalFolders:true,journalScopeEditor:true,errors},null,2));
  console.log('City GM desktop and 390px workbench review passed.');
} finally { await browser.close(); }
