import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

export async function createWizard({ call }) {
  const creation = {
    classId: 'wizard', chosenFeatures: ['sch-evocation', 'wizard-bond-1'],
    createCharacter: {
      name: '测试法师', raceId: 'human', racialAbility: 'int', budget: 15,
      scores: { str: 10, dex: 13, con: 14, int: 15, wis: 12, cha: 8 },
    },
  };
  assert.equal((await call('preview_level_up', creation)).preview.ok, true);
  const { actorId } = await call('apply_level_up', { ...creation, confirmCreation: true });
  assert.ok(actorId);
  await call('award_xp', { actorIds: [actorId], mode: 'xp', amount: 15000 });
  for (let level = 2; level <= 5; level++) {
    const plan = { actorId, classId: 'wizard', hpMode: 'max', favoredBonus: 'hp', ...(level === 4 && { abilityBump: 'int' }) };
    const { preview } = await call('preview_level_up', plan);
    assert.equal(preview.ok, true);
    assert.equal(preview.after.totalLevel, level);
    await call('apply_level_up', plan);
  }
  return actorId;
}

const example = async file => JSON.parse(await readFile(new URL('../文档/示例/' + file + '.json', import.meta.url), 'utf8'));

export async function exerciseRules(ctx) {
  const { call, reject, step, stats, tokenId, actorId, foe, target, sheet, map, start, discover, checkAccess, cityId, position, point } = ctx;
  const hp = async () => (await sheet(foe)).health.current;
  const slot = async level => (await sheet()).spellSlots.find(s => s.level === level).current;
  const revision = async () => (await map()).revision;
  const preview = args => call('preview_rule_card', { tokenId, ...args }, 'rules');
  async function useCard(args) {
    const p = await preview(args);
    assert.ok(!p.errors?.length && p.previewId, JSON.stringify(p.errors));
    const confirmed = { tokenId, ...args, previewId: p.previewId };
    return { result: await call('apply_rule_card', confirmed, 'stdio'), confirmed };
  }

  await step('查询合集、法术效果与待做分类，核对绑定卡', async () => {
    const query = { category: 'spells', query: '加速术', limit: 10 };
    const found = (await call('search_compendium', query)).items.find(i => i.name === query.query);
    const entry = await call('get_compendium_item', { itemId: found.id, packId: found.packId });
    const catalog = { action: 'catalog', kind: 'spell', preset: 'effect' };
    const haste = (await preview({ ...catalog, query: query.query })).rows.find(r => r.ref === found.id);
    assert.deepEqual(haste.card, entry.binding.card);
    assert.equal(haste.card.type, 'spell');
    stats.spells = {};
    for (const preset of ['effect', 'helper', 'record']) {
      const page = await preview({ ...catalog, preset, limit: 1 });
      assert.equal(page.rows[0].preset, preset);
      stats.spells[preset] = page.total;
    }
    assert.equal(Object.values(stats.spells).reduce((a, b) => a + b), (await call('search_compendium', { category: 'spells', limit: 1 })).total);
  });

  const pack = {
    version: 2, ruleset: 'pf1e',
    cards: [
      ...(await example('PF1e主动与被动')).cards, ...(await example('主动赋予被动')).cards,
      { mode: 'passive', ref: 'chm-feat-法术升阶' },
      { mode: 'active', type: 'spell', ref: 'pf1e-burning-hands' },
    ],
  };
  const request = { action: 'import', pack };
  await step('导入混合规则卡，校验预览、去重、被动加值和导出', async () => {
    const before = await sheet();
    const p = await preview(request);
    assert.equal(p.changed, pack.cards.length);
    await reject('apply_rule_card', {
      tokenId, ...request, previewId: p.previewId, pack: { ...pack, cards: pack.cards.slice(0, 1) },
    }, 'stale_preview');
    assert.equal(await revision(), before.revision);
    const saved = await call('apply_rule_card', { tokenId, ...request, previewId: p.previewId }, 'stdio');
    assert.equal(saved.changed, pack.cards.length);
    const after = await sheet();
    assert.equal(after.combat.meleeAttack, before.combat.meleeAttack + 1);
    assert.deepEqual(after.attributes, before.attributes);
    assert.equal((await preview(request)).skipped, pack.cards.length);
    const exported = (await preview({ action: 'export' })).pack;
    assert.equal(exported.cards.length, pack.cards.length);
    assert.equal((await preview({ action: 'import', pack: exported })).changed, 0);
    stats.cards = saved.changed;
  });

  await step('独立 NPC 获得物品、扣除一次并保留模板', async () => {
    const target = await sheet(foe);
    const item = { id: 'sample-potion', name: '试用药剂', quantity: 2 };
    const quantity = data => data.inventory.find(i => i.id === item.id)?.quantity;
    await call('grant_compendium_item', { tokenId: foe, customItem: item });
    assert.equal(quantity(await sheet(foe)), 2);
    await call('spend_resource', { tokenId: foe, itemId: item.id, delta: -1 });
    assert.equal(quantity(await sheet(foe)), 1);
    assert.equal(quantity(await call('get_actor_sheet', { actorId: target.actorId })), undefined);
  });

  await step('施加、停用和移除增益，核对真实骰面与团体检定', async () => {
    const roll = await call('roll_dice', { expression: '1d20+3', postToChat: false });
    assert.equal(roll.result.total, roll.result.rolls[0] + 3);
    const save = async () => (await sheet(foe)).saves.find(s => s.id === 'ref').total;
    const before = await save();
    const buff = await call('add_buff', {
      tokenId: foe, name: '临时反射', indefinite: true, changes: [{ target: 'ref', value: 5, bonusType: 'morale' }],
    });
    const handle = { tokenId: foe, statusId: buff.statusId };
    assert.equal(await save(), before + 5);
    const group = await call('group_check', { tokenIds: [foe, tokenId], check: 'ref', dc: 14 });
    const check = group.results.find(row => row.tokenId === foe);
    assert.equal(check.total - check.evaluation.natural, before + 5);
    await call('update_buff', { ...handle, enabled: false });
    assert.equal(await save(), before);
    await call('remove_buff', handle);
    assert.ok(!(await sheet(foe)).statuses.some(s => s.statusId === handle.statusId));
  });

  const strike = { casterTokenId: tokenId, targetTokenId: foe, actionId: 'pf1e-longsword' };
  const aim = () => call('weapon_attack', { action: 'preview', ...strike });
  await step('武器预览、命中判定、同一请求重发、撤销和战技', async () => {
    const p = await aim();
    assert.deepEqual(p.attackBonuses, [3]);
    assert.equal(p.check.targetValue, (await sheet(foe)).ac);
    const confirmed = { action: 'resolve', ...strike, previewId: p.previewId };
    const attack = await call('weapon_attack', confirmed);
    assert.equal(attack.status, 'applied');
    const [check] = attack.checks;
    assert.equal(check.total, check.roll.rolls[0] + p.attackBonuses[0]);
    assert.equal(check.hit, check.total >= p.check.targetValue);
    const after = await revision();
    const remaining = await hp();
    assert.equal(remaining, 64 - attack.appliedDamage);
    assert.equal(attack.appliedDamage > 0, check.hit);
    assert.equal(attack.appliedDamage, attack.damageSegments.reduce((sum, hit) => sum + hit.amount, 0));
    assert.equal((await call('weapon_attack', confirmed)).repeated, true);
    assert.equal(await revision(), after);
    assert.equal(await hp(), remaining);
    const undo = resolutionId => ({ action: 'undo', resolutionId });
    assert.equal((await call('weapon_attack', undo(attack.resolutionId))).status, 'reverted');
    assert.equal(await hp(), 64);
    const attempt = await call('combat_maneuver', {
      action: 'resolve', maneuver: 'trip', casterTokenId: tokenId, targetTokenId: foe,
    });
    assert.equal(attempt.status, 'applied');
    assert.equal(attempt.check.defenseStat, 'cmd');
    assert.equal((await sheet(foe)).statuses.some(s => s.statusId === 'pf1e-prone' && s.enabled), attempt.check.hit);
    assert.equal((await call('combat_maneuver', undo(attempt.resolutionId))).status, 'reverted');
    assert.equal((await sheet(foe)).statuses.filter(s => s.enabled).length, 0);
  });

  await step('范围内选敌、固定伤害和战报撤回', async () => {
    const area = { shape: 'circle', radiusMeters: 1, origin: target, casterTokenId: tokenId, includeSelf: false, includeAllies: false };
    const heroHP = (await sheet()).health.current;
    const selection = await call('query_area_targets', area);
    assert.deepEqual(selection.hitTargets.map(t => t.tokenId), [foe]);
    const hit = await call('cast_area_attack', { ...area, damageAmount: 3, damageType: '火焰', name: '火花' });
    assert.equal(await hp(), 61);
    assert.equal((await sheet()).health.current, heroHP);
    assert.ok(hit.resolutionId);
    const undone = await call('clear_area_attacks', { undoResolutionId: hit.resolutionId });
    assert.equal(undone.undoneResolutionId, hit.resolutionId);
    assert.equal(await hp(), 64);
  });

  const spell = {
    casterTokenId: tokenId, spellId: 'pf1e-burning-hands', castingSourceId: 'wizard',
    targetPoint: target, targetIds: [foe],
  };
  await step('耗尽一环、二环代付和法术升阶、扣费、重试与退款', async () => {
    await call('spend_resource', { tokenId, castingSourceId: 'wizard', spellLevel: 1, delta: -await slot(1) });
    const cost = await slot(2);
    const before = await revision();
    const low = await call('cast_spell', { action: 'preview', ...spell });
    assert.match(low.errors.join(), /高环/);
    assert.equal(low.slotOptions.find(o => o.slotLevel === 1).available, false);
    stats.burningHands = [];
    for (const heighten of [false, true]) {
      const answer = low.slotOptions.find(o => o.slotLevel === 2 && !!o.heighten === heighten && o.available);
      assert.ok(answer?.prepareOnCast);
      const choice = { ...spell, slotLevel: answer.slotLevel, prepareOnCast: true, ...(heighten && { heighten }) };
      const p = await call('cast_spell', { action: 'preview', ...choice });
      assert.deepEqual(p.errors, []);
      assert.equal(p.dc, heighten ? 16 : 15);
      assert.equal(p.effectiveLevel, heighten ? 2 : 1);
      assert.equal(p.casterLevel, 5);
      assert.equal(p.damage[0].formula, '5d4');
      if (!heighten) assert.equal(await revision(), before);
      assert.equal(await slot(2), cost);
      const command = { action: 'cast', ...choice, previewId: p.previewId };
      const cast = await call('cast_spell', command, 'stdio');
      assert.equal(cast.status, 'applied');
      assert.equal(cast.dc, p.dc);
      assert.equal(cast.slotLevel, 2);
      assert.equal(await slot(1), 0);
      assert.equal(await slot(2), cost - 1);
      const after = await revision();
      const loss = 64 - await hp();
      const [hit] = cast.results;
      assert.equal(hit.tokenId, foe);
      assert.equal(hit.check.saveAbility, 'ref');
      assert.equal(hit.check.saveSucceeded, hit.check.total >= p.dc);
      const dice = hit.damageSegments[0].roll.rolls;
      assert.equal(dice.length, 5);
      assert.ok(dice.every(die => die >= 1 && die <= 4));
      const raw = dice.reduce((sum, die) => sum + die, 0);
      assert.equal(hit.appliedDamage, hit.check.saveSucceeded ? Math.floor(raw / 2) : raw);
      assert.equal(loss, hit.appliedDamage);
      assert.equal((await call('cast_spell', command)).repeated, true);
      assert.equal(await revision(), after);
      assert.equal(await slot(2), cost - 1);
      const undo = await call('cast_spell', { action: 'undo', resolutionId: cast.resolutionId });
      assert.equal(undo.status, 'reverted');
      assert.equal(await slot(2), cost);
      assert.equal(await hp(), 64);
      stats.burningHands.push({ heighten, dc: p.dc, formula: p.damage[0].formula });
    }
  });

  const stance = async () => (await sheet()).statuses.find(s => s.name === '专注近战');
  const rounds = async () => (await stance())?.duration.remaining;
  const join = async () => call('start_combat', { tokenIds: [tokenId, foe] });
  async function advanceRound() {
    const left = await rounds();
    const turn = await call('next_turn');
    assert.equal(await rounds(), left);
    const next = await call('next_turn');
    assert.equal(next.round, turn.round + 1);
    return rounds();
  }
  await step('主动卡赋予被动，整轮倒计时，脱战和长休暂停', async () => {
    const armor = (await sheet()).ac;
    const guard = await useCard({ action: 'use', actionId: 'rc-guard', targetIds: [tokenId] });
    assert.equal((await sheet()).ac, armor + 2);
    const after = await revision();
    assert.equal((await call('apply_rule_card', guard.confirmed)).repeated, true);
    assert.equal(await revision(), after);
    await useCard({ action: 'undo', resolutionId: guard.result.resolutionId });
    assert.equal((await sheet()).ac, armor);
    const used = await useCard({ action: 'use', actionId: 'rc-stance' });
    assert.equal(used.result.status, 'applied');
    assert.deepEqual((await aim()).attackBonuses, [4]);
    assert.equal(await rounds(), 3);
    await join();
    assert.equal(await advanceRound(), 2);
    await call('end_combat');
    await call('rest_actor', { kind: 'long', actorIds: [actorId] });
    assert.equal(await slot(1), 4);
    assert.equal(await rounds(), 2);
  });

  let noteInstance;
  const noteDetail = () => preview({ action: 'held', instanceId: noteInstance });
  await step('导入 v3 文字卡，核对目录、个性化、版本更新和可分享的原定义', async () => {
    const notes = await example('纯文字见闻包');
    await useCard({ action: 'import', pack: notes });
    assert.equal((await preview({ action: 'import', pack: notes })).changed, 0);
    noteInstance = (await preview({ action: 'held' })).items.find(r => r.packId === notes.packId).instanceId;
    const saved = await noteDetail();
    assert.equal(saved.template.name, '见闻卡');
    assert.equal(saved.detail.description, notes.cards[0].description);
    await useCard({ action: 'manage', instanceId: noteInstance, change: 'customize', overrides: { description: '个人航行记录' } });
    const revised = { ...notes, revision: '2', cards: [{ ...notes.cards[0], description: '修订后的进港说明' }] };
    await useCard({ action: 'update', pack: revised });
    const item = await noteDetail();
    assert.equal(item.detail.description, '个人航行记录');
    assert.equal(item.definition.description, revised.cards[0].description);
    const exported = await preview({ action: 'export' });
    const parts = [exported.pack];
    for (let part = 2; part <= exported.partCount; part++) parts.push((await preview({ action: 'export', part })).pack);
    assert.deepEqual(parts.find(p => p.packId === notes.packId), revised);
    assert.ok(!JSON.stringify(parts).includes('个人航行记录'));
  });

  const snapshot = async () => {
    const state = await map();
    const hero = await sheet();
    return {
      worldId: state.worldId, sceneId: state.sceneId, revision: state.revision,
      position: await position(), markers: state.markers, hero: hero.actorId,
      cards: (await preview({ action: 'export' })).pack, note: (await noteDetail()).detail,
      hp: await hp(), inventory: (await sheet(foe)).inventory, slots: hero.spellSlots, rounds: await rounds(),
    };
  };
  const saved = await snapshot();
  await step('重启为只读服务，核对世界、卡包、资源、剩余轮数及写入拦截', async () => {
    assert.equal(saved.worldId, cityId);
    assert.deepEqual(saved.position, point);
    await start(true);
    await discover(true);
    assert.equal((await map({}, 'stdio')).readOnly, true);
    assert.deepEqual(await snapshot(), saved);
    const [monster] = (await call('search_compendium', { category: 'monsters', limit: 1 })).items;
    const encounter = { x: point.x - 3, y: point.y, encounter: [{ itemId: monster.id, count: 2 }] };
    assert.equal((await call('spawn_token', { ...encounter, preview: true })).placements.length, 2);
    assert.ok((await aim()).previewId);
    assert.equal((await call('cast_spell', { action: 'preview', ...spell })).dc, 15);
    await checkAccess({
      cast_spell: { action: 'cast', ...spell },
      weapon_attack: { action: 'resolve', ...strike },
      spawn_token: encounter,
      review_actor_edit: { action: 'approve', requestId: 'sample' },
      manage_affiliation: { action: 'bind', tokenId: foe, ownerTokenId: tokenId, affiliationType: 'summon' },
      manage_party: { action: 'disband', groupId: 'party' },
      manage_trigger: { action: 'reset', triggerId: 'entry-bell' },
      roll_dice: { expression: '1d20', postToChat: true },
    });
    assert.deepEqual(await snapshot(), saved);
  });
  await step('恢复 GM 服务，继续倒计时并确认增益失效', async () => {
    await start();
    assert.deepEqual(await snapshot(), saved);
    await join();
    assert.equal(await advanceRound(), 1);
    assert.equal(await advanceRound(), 0);
    await call('end_combat');
    assert.equal((await stance()).enabled, false);
    assert.deepEqual((await aim()).attackBonuses, [3]);
    stats.stanceRounds = [3, 2, saved.rounds, 1, 0];
    await useCard({ action: 'manage', instanceId: noteInstance, change: 'remove' });
    assert.equal((await preview({ action: 'held' })).total, 0);
  });
}
