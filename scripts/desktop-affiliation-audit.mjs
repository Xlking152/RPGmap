import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { withoutMovementDialog, approvedIdentity, ChromePlayer, chromeExecutable, movePlayerBrowserProbe } from './desktop-player-browser-audit.mjs';

// Run against a fresh bundled World. Each Chrome process gets an independent temporary profile.
export async function runAffiliationAudit({ gm, eventually, freePort, catalogue, evidenceRoot,
  findings, captureScreenshots, durableWorld }) {
  const actorId = 'desktop-smoke-actor', tokenId = 'desktop-smoke-token';
  const origin = await gm.evaluate('location.origin');
  const health = await gm.evaluate("fetch('/api/health').then(r=>r.json())");
  const catalog = await catalogue();
  const players = [];
  const game = (client, fn, ...args) => client.evaluate(
    '(' + fn.toString() + ')(document.querySelector("#app")?.rpgMapApp,...' + JSON.stringify(args) + ')');
  const screenshot = async (client, name) => {
    if (!captureScreenshots) return;
    const png = await client.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(evidenceRoot, name + '.png'), Buffer.from(png.data, 'base64'));
  };
  const read = (client, id) => game(client, (api, id) => {
    const token = api.tokens.get(id);
    return token ? { id: token.id, type: token.affiliationType, x: token.x, y: token.y,
      follows: token.followOnTransition, mode: token.effects?.find(e => e.visionShare)?.visionShare.mode || 'off',
      control: api.multiplayer.canControlToken(id), rendered: !!document.querySelector('[data-token-id="' + id + '"]') } : null;
  }, id);
  const ready = (client, mapId) => eventually(() => game(client, (api, mapId, id) => {
    const status = api?.multiplayer?.getStatus();
    return status?.connected && !status.resuming && !status.applyingRemote && !status.pendingOperationCount
      && api.world.getActiveScene()?.mapPackage?.id === mapId && api.multiplayer.canControlToken(id);
  }, mapId, tokenId), { timeoutMs: 25000 });
  let stage = 'initialization';
  try {
    for (const name of ['Owner A', 'Owner B']) {
      stage = 'connect ' + name;
      const identity = await approvedIdentity({ origin, health, catalog, actorId, name });
      const browser = new ChromePlayer({ eventually, freePort, executable: chromeExecutable() });
      players.push(browser);
      await browser.launch(origin + '/');
      await eventually(() => game(browser, api => Boolean(api?.multiplayer)));
      await game(browser, (api, options) => api.multiplayer.connect(options), {
        name, requestedRole: 'player', joinCode: catalog.connection.joinCode, playerKey: identity.playerKey,
      });
      await ready(browser, 'm7-layout-capital');
      assert.equal(await game(browser, api => api.multiplayer.getStatus().session.userId), identity.userId);
    }
    const [owner, peer] = players;
    const clients = [gm, ...players];
    stage = 'verify continuous city';
    await Promise.all(clients.map(client => ready(client, 'm7-layout-capital')));
    const scenes = await Promise.all(clients.map(c=>game(c,api=>api.world.getActiveScene().id)));
    assert.equal(new Set(scenes).size,1);
    findings.push({test:'two approved Chrome owners share the continuous city with the GM',passed:true,scenes});
    for (const client of [owner, gm]) {
      const role = client === gm ? 'gm' : 'player';
      stage = role + ' open panel';
      await client.evaluate("document.querySelector('[data-affiliations-tool]').click()");
      await eventually(() => client.evaluate("!!document.querySelector('[data-rpgmap-affiliations-panel]:not([hidden])')"));
      for (const [type, mode, follows] of [
        ['light_construct', 'off', false], ['summon', 'add', true], ['companion', 'replace', true], ['follower', 'off', false],
      ]) {
        stage = role + ' ' + type + ' form';
        const before = await read(client, tokenId);
        await game(client, (api, id, type, mode, follows) => {
          api.selection.replace([id], id);
          const kind = type === 'light_construct' ? 'light' : 'summon';
          document.querySelector('[data-aff-open="' + kind + '"]').click();
          const form = document.querySelector('[data-aff-form="' + kind + '"]');
          if (kind === 'summon' && type !== 'summon') {
            form.elements.affiliationType.value = type;
            form.elements.shareVision.checked = mode !== 'off';
            if (mode !== 'off') form.elements.shareMode.value = mode;
            form.elements.followOnTransition.checked = follows;
          }
          form.elements.name.focus();
        }, tokenId, type, mode, follows);
        for (const field of ['name', type === 'light_construct' ? 'brightCells' : 'darkvisionCells']) {
          await client.evaluate('document.querySelector("[data-aff-form]").elements.' + field + '.focus()');
          for (const key of 'wasd') {
            const params = { key, code: 'Key' + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
            await client.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
            await client.call('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
          }
        }
        await client.evaluate('document.querySelector("[data-aff-form]").requestSubmit()');
        const result = await eventually(() => game(client, api => {
          const error = document.querySelector('.toast.error')?.textContent;
          const token = api.world.getActiveScene().tokens.find(t => t.affiliationType);
          if (error) return { error };
          if (token && !api.multiplayer.getStatus().pendingOperationCount && !document.querySelector('[data-aff-form]')) return { id: token.id };
        }), { timeoutMs: 10000 });
        assert.ok(result.id, result.error);
        const id = result.id;
        stage = role + ' ' + type + ' sync';
        const after = await read(client, tokenId);
        assert.deepEqual([after.x, after.y], [before.x, before.y]);
        await eventually(async () => {
          const disk = (await durableWorld()).state.preferences.worldV2;
          const matches = disk.scenes.flatMap(s => s.tokens).filter(t => t.id === id);
          assert.equal(matches.length, 1);
          assert.equal(matches[0].followOnTransition, follows);
          const states = await Promise.all(clients.map(c => read(c, id)));
          for (const [index, state] of states.entries()) {
            // A non-controller may receive the public token without private affiliation fields.
            const authorized = index === 0 || (index === 1 && role === 'player');
            if (authorized) assert.equal(state?.type, type);
            if (!authorized && !state) continue; // Fog can hide it from other players.
            assert.ok(state?.rendered, 'missing token in rendered map ' + JSON.stringify(states));
          }
          assert.equal(states[0].mode, mode);
          const controls = await Promise.all(clients.map(c => game(c, (api, id) => api.multiplayer.canControlToken(id), id)));
          assert.deepEqual(controls, [true, role === 'player', false]);
          return true;
        }, { timeoutMs: 8000 });
        if (type === 'light_construct' && role === 'player') {
          stage = 'player light movement';
          await screenshot(owner, 'player-orb');
          await screenshot(gm, 'gm-orb');
          // The authoritative fog projection can arrive after the Token.
          const target = await eventually(() => game(owner, (api, id) => {
            const t = api.tokens.get(id);
            return [[1,0],[0,1],[-1,0],[0,-1]].map(([dx,dy]) => ({ x:t.x+dx*api.mapPackage.gridSizeMeters, y:t.y+dy*api.mapPackage.gridSizeMeters }))
              .find(point => api.movementFast.inspectTokenMove(id, point).valid);
          }, id), { timeoutMs: 10000 });
          assert.ok(target, 'no legal light movement');
          const move = await withoutMovementDialog(owner, () => game(owner, movePlayerBrowserProbe, id, target));
          assert.equal(move.committed, true, JSON.stringify(move));
          assert.deepEqual(move.to, target);
          await eventually(async () => {
            const remote = await read(gm, id);
            return remote.x === move.to.x && remote.y === move.to.y;
          });
          findings.push({ test: 'authoritative Chrome light movement and GM sync', passed: true, move });
        }
        stage = role + ' ' + type + ' dismiss';
        await client.evaluate('document.querySelector("[data-aff-delete]").click()');
        await eventually(async () => {
          const world = (await durableWorld()).state.preferences.worldV2;
          return !world.actors.some(a => a.affiliationTokenId === id)
            && !world.scenes.some(s => s.tokens.some(t => t.id === id))
            && (await Promise.all(clients.map(c => read(c, id)))).every(t => !t);
        }, { timeoutMs: 10000 });
        findings.push({ test: 'form, permissions, durable sync and dismissal', role, type, mode, follows, passed: true });
      }
    }
    stage='player visibility on the street';
    const { checkSight }=await import('./desktop-sight-audit.mjs');
    await checkSight({game,owner,gm,tokenId,findings});
    for (const browser of players) assert.deepEqual(browser.exceptions, []);
  } catch (error) {
    findings.push({ test: stage, passed: false, error: error.message.slice(0, 500) });
    await screenshot(gm, 'failed-gm').catch(() => {});
    if (players[0]) await screenshot(players[0], 'failed-player').catch(() => {});
    throw error;
  } finally {
    await Promise.all(players.map(browser => browser.close()));
  }
}
