import assert from 'node:assert/strict';
import { withCardWorlds } from '../helpers/card-worlds.js';
import { buildTideExample } from '../../examples/tide/build.mjs';
import { tideAssets } from '../../examples/tide/tide-ui.js';
import tide, { tidePack } from '../../examples/tide/tide-ruleset.js';
import { createDefaultActor } from '../../src/actor/model.js';
import { prepareRuleset } from '../../src/ruleset/contract.js';
import { buildRulesetArchive } from '../../deployment/local-server/ruleset-store.mjs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Executed in the same browser tab across four managed launches. Use real clicks
// and observe accepted state, without replacing the client's ruleset or store.
async function exercise({ login, version, fingerprint, label, step }) {
  const find = selector => document.querySelector(selector);
  const many = selector => [...document.querySelectorAll(selector)];
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const wait = async (condition, title) => {
    const end = performance.now() + 6500;
    do {
      const value = condition();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (performance.now() < end);
    throw Error(step + ' waiting for ' + title + ' / ' + document.body.innerText.slice(-390));
  };
  const click = async selector => (await wait(() => find(selector + ':not(:disabled)'), selector)).click();
  const api = await wait(() => find('#app')?.rpgMapApp?.multiplayer && find('#app').rpgMapApp, 'client');
  await api.multiplayer.connect(login);
  await wait(() => api.multiplayer.getStatus().connected && api.tokens.get('tok-pilot'), 'pilot');
  const player = login.requestedRole === 'player';
  const system = () => api.world.get().actors.find(actor => actor.id === 'pilot').system;
  check(api.multiplayer.getStatus().session.role === login.requestedRole, 'wrong role');
  check(api.ruleset.version === version && api.ruleset.metadata.packageFingerprint === fingerprint, 'wrong version');
  api.selection.replace(['tok-pilot']);
  await api.entities.openToken('tok-pilot', 'overview');
  const sheet = '.entity-sheet ';
  const tab = await wait(() => find(sheet + '[data-sheet-tab=overview]'), 'overview');
  check(tab.textContent.includes(label), 'wrong tab ' + tab.textContent);
  check(!find(sheet + '[data-sheet-tab=actions]') && !find(sheet + '[data-sheet-tab=inventory]'), 'legacy controls visible');
  check(find('[data-rule-field=force]')?.textContent.includes('3'), 'missing derived stat');
  const prefix = '/api/packages/rulesets/tide/' + version + '/content/' + fingerprint + '/files/';
  await wait(() => many(sheet + 'img').some(img => img.src.includes(prefix + 'assets/wave.svg') && img.naturalWidth), 'rule icon');
  const start = JSON.stringify(system());
  await click(sheet + '[data-sheet-tab=checks]');
  await click('[data-rule-skill=surge] [data-sheet-detail]');
  const detail = 'dialog[open] .rc-face';
  const read = async () => {
    await wait(() => find(detail)?.textContent.includes('消耗潮能 2 点。'), 'skill description');
    await click('dialog[open] [data-rc-close]');
  };
  await read();
  check(!player || !find('[data-sheet-control=skill]:not(:disabled)'), 'player GM-only skill');
  await click(sheet + '[data-sheet-action=close]');
  await click('[data-rc-shortcut="skill:surge"]');
  await read();
  check(JSON.stringify(system()) === start, 'reading mutated the actor');
  await click('[data-compendium-browser-tool]');
  await click('[data-cb-folder=skills]');
  await click('[data-cb-item-id=surge]');
  await click('[data-cb-card-detail]');
  await read();
  await click('[data-cb-close]');
  await click('[data-compendium-browser-tool]');
  await click('[data-compendium-browser]:not([hidden]) [data-cb-cards]');
  const catalogue = '.rc-catalogue[open] ';
  const row = await wait(() => many(catalogue + '[data-row]').find(n => n.textContent.includes('涌浪')), 'catalogue row');
  row.click();
  await wait(() => find(catalogue + '[data-detail] .rc-face')?.textContent.includes('消耗潮能 2 点。'), 'card body');
  if (version === '1.0.0') {
    const branch = many(catalogue + '[data-dir]').find(n => n.textContent.includes('航海 / 潮技'));
    check(branch && find(catalogue + '[data-detail]').textContent.includes('资源 wave'), 'extension requirements');
    branch.click();
    check(many(catalogue + '[data-row]').length === 6, 'generated cards');
  } else check(!find(catalogue + '[data-dirs]').textContent.includes('航海 / 潮技'), 'extension leaked between versions');
  check(JSON.stringify(system()) === start, 'catalogue spent resources');
  if (step === 0) {
    await click(catalogue + '[data-pick]');
    await click(catalogue + '[data-rc=learn]');
    await click('.rc-review[open] [data-rc=confirm]');
    await wait(() => system().cardLibrary?.[0]?.instances?.some(item => item.cardId === 'surge'), 'learn skill');
    check(system().resources.water === 6, 'learning spent resources');
  }
  await click(catalogue + '[data-rc-close]');
  if (step === 0) {
    await api.entities.openToken('tok-pilot', 'overview');
    await click('[data-sheet-control=form][data-control-id=deep]');
    await wait(() => system().form === 'deep', 'switch form');
    await click('[data-sheet-control=resource][data-control-id=breath][data-step="-1"]');
    await wait(() => system().resources.breath === 2, 'second pool');
    await click(sheet + '[data-sheet-action=close]');
    await click('[data-hud-action-id="skill:surge"]');
    await wait(() => system().resources.water === 4, 'spend first pool');
  }
  if (step === 2 || step === 3) check(system().form === 'deep' && system().resources.breath === 2 && system().resources.water === 4, 'reopen');
  if (step === 1) check(system().form === 'shore' && system().resources.water === 6, 'world leak');
  const learned = system().cardLibrary?.[0]?.instances?.length ?? 0;
  check(learned === (step === 1 ? 0 : 1), 'learned card persistence');
  await api.entities.openToken('tok-pilot', 'checks');
  await wait(() => find('[data-rule-skill=surge]'), 'reopen sheet');
  if (learned) {
    await click('[data-sheet-detail=held]');
    await read();
  }
  if (step === 0) await click(sheet + '[data-sheet-action=close]');
  if (step === 1) await click(sheet + '[data-sheet-tab=overview]');
  return { step, version, learned, role: login.requestedRole, label, form: system().form, pools: system().resources };
}

export async function checkRuleInterfaces({ resources, send, evaluate }) {
  const { bytes: example, entry: code } = await buildTideExample();
  await withCardWorlds(async ({ a, activate, request }) => {
    const setup = await activate(a);
    const mapPackage = (await setup.gm.world()).scenes[0].mapPackage;
    const worlds = [];
    for (const [version, label] of [['1.0.0', '航海概览'], ['2.0.0', '远航概览']]) {
      const filename = 'assets/skills.json';
      let bytes = example;
      if (version !== tide.version) {
        const pack = { ...tidePack, compatibility: { rulesetVersion: version } };
        const files = { ...tideAssets.files, [filename]: JSON.stringify(pack) };
        files['assets/tide-ui.json'] = files['assets/tide-ui.json'].replace('航海概览', label);
        files['assets/wave.svg'] = files['assets/wave.svg'].replace('#42c6df', '#ffb441');
        bytes = buildRulesetArchive({ ruleset: { ...tide, version }, entry: code.replaceAll(tide.version, version),
          files, metadata: { ...tideAssets.metadata, cardPacks: [filename] } });
      }
      const installed = await request('/api/manage/rulesets', bytes);
      const created = await request('/api/manage/worlds', { name: label, mapPackage, ruleset: { id: tide.id, version } });
      worlds.push({ id: created.id, version, label, fingerprint: installed.fingerprint });
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const [step, info] of [worlds[0], worlds[1], worlds[0], worlds[0]].entries()) {
      const { gm, origin, gmSecret } = await activate(info.id);
      const world = await gm.world();
      if (step < 2) {
        const actor = createDefaultActor({ id: 'pilot', type: 'pc', ruleset: prepareRuleset(tide) });
        await gm.apply({ type: 'actor.upsert', payload: { actor } }, { type: 'token.create', payload: {
          sceneId: world.activeSceneId, token: { id: 'tok-pilot', actorId: 'pilot', name: actor.name, actorLink: true,
            x: 3, y: 3, diameterMeters: 1, placement: 'map', hidden: false },
        } });
      }
      const login = step === 3 ? { name: '水手', requestedRole: 'player', playerKey: await gm.claimCodeFor('pilot') }
        : { name: '船长', requestedRole: 'gm', gmSecret };
      await send('Page.navigate', { url: origin + '/' });
      try {
        const result = await evaluate('(' + exercise.toString() + ')(' + JSON.stringify({ ...info, login, step }) + ')');
        assert.equal(result.version, info.version);
        console.log(JSON.stringify(result));
        if (process.env.RPGMAP_CARD_SHOTS) {
          const { data } = await send('Page.captureScreenshot', { format: 'png' });
          await writeFile(join(process.env.RPGMAP_CARD_SHOTS, 'Tide-' + step + '.png'), Buffer.from(data, 'base64'));
        }
        const cleared = await evaluate(`(async () => {
          const api = document.querySelector('#app').rpgMapApp;
          api.destroy();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return !document.querySelector('#app').rpgMapApp && !document.querySelector(
            '[data-combat-hud],.entity-sheet,.rc-reader[open],.rc-catalogue[open],.rpg-ip-backdrop');
        })()`);
        assert.ok(cleared, 'previous room left controls or dialogs behind');
      } finally {
        await send('Page.navigate', { url: 'about:blank' });
      }
    }
  }, { resources });
}
