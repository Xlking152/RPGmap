import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pf1eRuleset as ruleset } from '../../src/rulesets/pf1e/index.js';
import { cardCharacters, withCardWorlds } from '../helpers/card-worlds.js';

function participants(sceneId) {
  const operations = cardCharacters(sceneId);
  const hero = operations[0].payload.actor;
  hero.system.health.max = hero.system.runtime.health.current = 120;
  hero.system.skills = [{ id: 'spellcraft', name: '法术辨识', ability: 'int', ranks: 4, classSkill: true }];
  hero.system.features = [
    { id: 'preset-dodge', name: '闪避', category: 'feat', enabled: true },
    { id: 'arcanist-exploits-6', name: '法术反制', category: 'classFeature', enabled: true },
  ];
  const wizard = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'dummy' });
  wizard.partyId = 'opposition';
  wizard.disposition = 'hostile';
  wizard.system.actions.push(structuredClone(ruleset.actions.presets.find(action => action.id === 'pf1e-longsword')));
  operations[1].payload.actor = wizard;
  Object.assign(operations[2].payload.token, { x: 490, y: 500 });
  Object.assign(operations[3].payload.token, { actorLink: true, name: '敌方法师', x: 491.5, y: 500 });
  operations[4].payload.patch.visibility.mode = 'public';
  return operations;
}

// Serialized into the shipping client. Only the opposing actor is driven by
// the independent GM socket. Configuration, responses and refunds use the UI.
async function exercise({ step, login, id, amount }) {
  const query = selector => document.querySelector(selector);
  const check = (value, reason) => { if (!value) throw Error('Reaction ' + step + ' / ' + reason); };
  async function wait(read, label) {
    const end = performance.now() + 7000;
    do {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 30));
    } while (performance.now() < end);
    throw Error('Reaction ' + step + ' waiting for ' + label + ' / ' + (query('dialog[open]')?.innerText ||
      query('[data-chat-log]')?.innerText || document.body.innerText).slice(-420));
  }
  const click = async selector => {
    const element = await wait(() => {
      const node = query(selector);
      return node && !node.disabled && !node.closest('[inert]') && node.getClientRects().length && node;
    }, selector);
    element.click();
  };
  function set(selector, value) {
    const input = query(selector);
    check(input, 'missing ' + selector);
    input.value = value;
    check(input.value === String(value), 'unavailable ' + value);
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }
  const api = await wait(() => query('#app')?.rpgMapApp?.multiplayer && query('#app').rpgMapApp, 'application');
  const balance = () => api.world.get().actors.find(actor => actor.id === 'hero').system.runtime.customResources
    .find(resource => resource.id === 'res-training').current;
  const editor = 'dialog[data-reaction-editor][open]';
  const dialog = 'dialog[open][data-reaction="' + id + '"]';
  const report = '[data-chat-log] details[data-resolution-id="' + id + '"]';
  const secret = /魔法飞弹|pf1e-magic-missile|必中力场飞弹/;
  async function log() {
    if (!query('[data-chat-log]').getClientRects().length) await click('[data-ui-sidebar="chat"]');
    await wait(() => query('[data-chat-log]').getClientRects().length, 'combat log');
    set('[data-chat-channel]', 'combat');
    const row = await wait(() => query(report), 'original report');
    if (!row.open) await click(report + ' summary');
    return row;
  }
  if (login) {
    await api.multiplayer.connect(login);
    await wait(() => api.multiplayer.getStatus().connected && api.tokens.get('tok-hero'), 'room');
    check(api.multiplayer.getStatus().session.role === login.requestedRole, 'role mismatch');
    api.selection.replace(['tok-hero']);
    const hero = api.tokens.get('tok-hero');
    api.map.setView([api.mapPackage.height - hero.y, hero.x], 5, { animate: false });
    await wait(() => query('[data-bd-settings]'), 'HUD');
    if (login.requestedRole === 'player') {
      await click('[data-bd-settings]');
      check(!query('[data-bd-reactions]'), 'player can edit GM configuration');
      await click('[data-bd-settings]');
    }
    return balance();
  }
  if (step === 'configure') {
    await click('[data-bd-settings]');
    await click('[data-bd-reactions]');
    for (const source of ['preset-dodge', 'arcanist-exploits-6']) {
      await click(editor + ' [data-rc-new]');
      set(editor + ' [name=sourceKey]', JSON.stringify(['feature', source]));
      if (source === 'preset-dodge') {
        set(editor + ' [name=acBonus]', 6);
        check(query(editor + ' [data-rc-index][aria-pressed=true] small').innerText.includes('AC +6'), 'stale AC value');
        set(editor + ' [name=acBonus]', 4);
      } else {
        await click(editor + ' [data-trigger=spell]');
        // This character's spellcraft bonus is +7, so even a 20 cannot pass.
        set(editor + ' [name=identifyDC]', 30);
        set(editor + ' [name=counterDC]', 0);
      }
      set(editor + ' [name=resourceId]', 'res-training');
      set(editor + ' [name=amount]', 7);
      check(query(editor + ' [data-rc-cost]').innerText.includes('不足'), 'missing cost warning');
      set(editor + ' [name=amount]', 2);
      check(/气\s*×\s*2/.test(query(editor + ' [data-rc-cost]').innerText), 'stale payment preview');
    }
    check(query(editor).querySelectorAll('[data-rc-index]').length === 2, 'expected two reactions');
  } else if (step === 'narrow') {
    const box = query(id ? dialog : editor);
    const body = box.querySelector('.bd-main');
    const footer = box.querySelector('footer');
    const fits = (element, left, right) => {
      const bounds = element.getBoundingClientRect();
      return bounds.width && bounds.left >= left - 1 && bounds.right <= right + 1;
    };
    await wait(() => window.innerWidth === 390 && fits(box, 0, window.innerWidth) &&
      body.scrollWidth <= body.clientWidth + 1 && footer.scrollWidth <= footer.clientWidth + 1 &&
      footer.getBoundingClientRect().bottom <= window.innerHeight + 1, 'narrow viewport');
    if (!id) {
      const selected = box.querySelector('[data-rc-index][aria-pressed=true]');
      check(selected.innerText.includes('法术反制'), 'wrong card after resize');
      await wait(() => {
        const nav = selected.parentElement.getBoundingClientRect();
        return fits(selected, nav.left, nav.right);
      }, 'selected reaction in horizontal list');
    }
  } else if (step === 'save') {
    await click(editor + ' [data-bd-save]');
    await wait(() => !query(editor) && api.world.get().settings.reactionCards?.length === 2, 'saved cards');
  } else if (step === 'attack') {
    const box = await wait(() => query(dialog), 'automatic attack prompt');
    check(box.innerText.includes('闪避') && box.innerText.includes('AC +4') && box.innerText.includes('气 × 2'),
      'invalid defense option ' + box.innerText);
    check(balance() === 6, 'defense charged before use');
    await click(dialog + ' footer [data-bd-cancel]');
    await wait(() => !query(dialog), 'dismissal');
    const row = await log();
    check(row.querySelector('[data-reaction-open]') && !row.querySelector('[data-action-undo-toggle]'),
      'missing reopen or leaked GM control');
    check(!query(dialog) && balance() === 6, 'dismissal spent resources or reopened itself');
  } else if (step === 'reopen') {
    await click(report + ' [data-reaction-open]');
    await wait(() => query(dialog + ' [data-rc-choose][aria-pressed=true]'), 'reopened prompt');
  } else if (step === 'identify') {
    const box = await wait(() => query(dialog), 'automatic spell prompt');
    check(box.innerText.includes('未知法术') && !secret.test(box.innerText), 'spell visible before identification');
    await click(dialog + ' [data-rc-identify]');
    await wait(() => box.innerText.includes('失败') && box.innerText.includes('仍可盲反'), 'failed check');
    check(!secret.test(box.innerText) && !query(dialog + ' [data-rc-identify]') &&
      query(dialog + ' [data-bd-save]').innerText.includes('盲反') && balance() === 4, 'unsafe identification result');
  } else if (step === 'defend' || step === 'counter') {
    await click(dialog + ' [data-bd-save]');
    await wait(() => !query(dialog) && balance() === amount, 'resource payment');
    await log();
    const row = await wait(() => query(report + '.is-applied'), 'final report');
    const expected = step === 'counter' ? '已反制' : 'AC +4';
    check(row.innerText.includes(expected) && /气\s*×\s*2/.test(row.innerText) && !secret.test(row.innerText) &&
      !row.querySelector('[data-reaction-open]'), 'unexpected outcome ' + row.innerText);
  } else if (step === 'undo') {
    const row = await log();
    await click(report + ' [data-action-undo-toggle]');
    check(row.querySelector('[data-action-undo-refund]')?.checked && row.innerText.includes('包含反应消耗'), 'missing refund');
    await click(report + ' [data-action-undo-confirm]');
    await wait(() => query(report + '.is-reverted') && balance() === amount, 'GM reversal');
  } else throw Error('unknown step ' + step);
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return balance();
}

export async function checkReactionRoom({ resources, send, evaluate }) {
  await withCardWorlds(async ({ a, activate }) => {
    const { gm, origin, gmSecret } = await activate(a);
    const sceneId = (await gm.world()).activeSceneId;
    await gm.apply(...participants(sceneId));
    const run = (step, id, amount, login) => evaluate('(' + exercise.toString() + ')(' +
      JSON.stringify({ step, id, amount, login }) + ')');
    async function enter(role) {
      const login = role === 'gm' ? { name: '主持人', requestedRole: role, gmSecret }
        : { name: '剑客', requestedRole: role, playerKey: await gm.claimCodeFor('hero') };
      await send('Page.navigate', { url: 'about:blank' });
      await send('Page.navigate', { url: origin + '/' });
      return run('enter', null, null, login);
    }
    async function capture(name) {
      if (!process.env.RPGMAP_CARD_SHOTS) return;
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.RPGMAP_CARD_SHOTS, 'Reaction-' + name + '.png'), Buffer.from(data, 'base64'));
    }
    const report = async id => (await gm.snapshot()).state.preferences.chatSystem.messages
      .find(message => message.data?.resolutionId === id)?.data;
    const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    async function narrow(name, id) {
      await resize(390, 844);
      await run('narrow', id);
      await capture(name + '-390');
      await resize(1440, 900);
    }
    await resize(1440, 900);
    try {
      assert.equal(await enter('gm'), 6);
      await run('configure');
      await capture('Settings');
      await narrow('Settings');
      await run('save');
      const cards = (await gm.world()).settings.reactionCards;
      assert.deepEqual(cards.map(c => [c.trigger, c.resourceCost.amount]), [['attack', 2], ['spell', 2]]);
      assert.equal(await enter('player'), 6);
      const attack = await gm.submit('action.cast', {
        sceneId, casterTokenId: 'tok-dummy', actionId: 'pf1e-longsword', weaponRef: 'action:pf1e-longsword', targetIds: ['tok-hero'],
      });
      assert.equal(attack.status, 'pending', attack.message);
      const id = attack.resolutionId;
      const before = await report(id);
      await run('attack', id);
      await capture('Log');
      assert.equal((await report(id)).reactionWindow.entries[0].status, 'waiting');
      await run('reopen', id);
      await capture('Defense');
      await run('defend', id, 4);
      assert.equal((await report(id)).targets[0].check.targetValue, before.targets[0].check.targetValue + 4);
      const cast = randomUUID();
      await gm.apply({ type: 'scene.spell.cast', payload: { sceneId, resolutionId: cast, casterTokenId: 'tok-dummy',
        spellId: 'pf1e-magic-missile', targetIds: ['tok-hero'] } });
      await run('identify', cast);
      await capture('Blind');
      await narrow('Blind', cast);
      await run('counter', cast, 2);
      const countered = await report(cast);
      assert.equal(countered.reactionWindow.countered, true);
      assert.deepEqual(countered.targets, []);
      assert.equal(await enter('gm'), 2);
      await run('undo', cast, 4);
      await run('undo', id, 6);
      for (const key of [id, cast]) {
        const result = await report(key);
        assert.equal(result.status, 'reverted');
        assert.equal(result.resourcesRefunded, true);
      }
      console.log(JSON.stringify({ reactionRoom: 'pf1e', reopened: true, defense: 4, blindCounter: true, refunds: 2 }));
    } catch (error) {
      await capture('Failure');
      throw error;
    } finally {
      await send('Page.navigate', { url: 'about:blank' });
    }
  }, { resources });
}
