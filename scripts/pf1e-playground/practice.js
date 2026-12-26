import { openRuleCardDialog } from '../../src/ui/rule-card-dialog.js';
import { openCardStudio, openPersonalization } from '../../src/ui/cards/studio.js';
import { openTransfer } from '../../src/ui/cards/review.js';
import { downloadCardPack } from '../../src/ui/cards/download.js';
import { renderCardFace, cardView } from '../../src/ui/cards/detail.js';
import { linkedCard } from '../../src/rule-cards/presentation.js';
import { holdings } from '../../src/rule-cards/links.js';
import { registerPf1eSpells } from '../../src/rulesets/pf1e/spell-index.js';
import { registerPf1eActions } from '../../src/rulesets/pf1e/action-index.js';
import { pf1eRuleset as ruleset } from '../../src/rulesets/pf1e/index.js';
import { createInitialState } from '../../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../../src/world/model.js';
import { applyWorldOperations } from '../../src/world/operations.js';
import { resolveStatuses, reduceStatusOperation } from '../../src/status/model.js';
import { statusTarget } from '../../src/status/targets.js';
import { previewAbilityCast, previewSpellCast, describeLearnedSpell } from '../../src/actions/spell-cast.js';
import { previewWeaponAttack } from '../../src/actions/weapon-attack.js';
import { previewSceneManeuver } from '../../src/actions/combat-maneuver.js';
import { escapeHtml as esc } from '../../src/ui/html.js';
import { resolveTokenActor } from '../../src/token/actor.js';
import { selectSpellRank, spellRankPicker } from '../../src/actions/ui/spell-rank.js';

const data = JSON.parse(document.getElementById('records').textContent);
registerPf1eSpells(data.spells);
registerPf1eActions(data.actions);
const mapPackage = {
  id: 'table',
  version: '1',
  title: '练习场',
  width: 100,
  height: 100,
  metersPerUnit: 1,
  features: [],
};
const ctx = {
  ruleset,
  mapPackage,
  source: { role: 'gm' },
  applyStatus(current, operation, options) {
    const next = structuredClone(current);
    const applied = reduceStatusOperation(next.preferences.entitySystem, operation, options);
    next.preferences.entitySystem = applied.state;
    return { state: next, results: applied.results };
  },
};
const cards = ruleset.actor.ruleCards,
  svc = cards.pack;
let state,
  turn,
  pick,
  target,
  energy,
  history,
  previous,
  selection = {},
  fullAttack = false;
const fighting = () => state.preferences.combatSystem?.combat?.state === 'active';
const mainSpell = 'pf1e-burning-hands';
const world = () => state.preferences.worldV2;
const who = (id) => resolveTokenActor(world(), id, { ruleset }).actor;
const scene = () => world().scenes[0];
const entity = () => ({
  schemaVersion: 4,
  actors: world().actors,
  tokens: scene().tokens,
  statusDefinitions: world().statusDefinitions,
});
const effects = (id) =>
  resolveStatuses(entity(), { actor: who(id), token: scene().tokens.find((t) => t.id === id), ruleset }).statuses;
const stats = (id) => ruleset.actor.derive(who(id), { effects: effects(id) });
const run = (operation) => {
  const result = applyWorldOperations(state, [operation], ctx);
  state = result.state;
  return result;
};
function runtime(input) {
  const operations = (Array.isArray(input) ? input : [input]).map(operation => ({
    type: 'actor.runtime.perform', payload: { sceneId: scene().id, tokenId: 'hero', operation },
  }));
  state = applyWorldOperations(state, operations, ctx).state;
}
function init() {
  const base = createInitialState(mapPackage);
  const hero = ruleset.actor.templates.createFromPreset('pf1e-preset-elf-wizard-5', { id: 'hero' });
  hero.name = '岚';
  hero.partyId = 'blue';
  hero.system.actions = [];
  hero.system.features = [{ id: 'chm-feat-法术升阶', name: '法术升阶', category: 'feat', enabled: true }];
  hero.system.runtime.customResources = [
    { id: 'focus', name: '专注', current: 3, max: 3 },
    { id: 'qi', name: '气', current: 6, max: 6 },
  ];
  const source = hero.system.spellcasting.sources[0];
  source.spellbook = [];
  source.knownSpellIds = [];
  source.preparedSlots = [];
  const dummy = ruleset.actor.templates.createFromPreset('pf1e-preset-goblin-warrior', { id: 'dummy' });
  dummy.name = '训练假人';
  dummy.partyId = 'red';
  dummy.system.health.max = 100;
  dummy.system.runtime.health = ruleset.health.createRuntime({ max: 100, current: 50 });
  // The mock caster has spent all 1st-level slots. A 2nd-level slot is free.
  hero.system.runtime.spellSlots[1].current = source.spellSlots[1].current = 0;
  const examples = svc.wrap(
    [mainSpell, 'chm-spell-加速术', 'pf1e-spell-slow']
      .map((ref) => ({ mode: 'active', type: 'spell', ref }))
      .concat(data.examples.cards)
  );
  const result = ruleset.actor.applyRuntimeOperation(hero, svc.operation(examples));
  if (result.blocked) throw new Error(result.message || result.blocked);
  for (const card of examples.cards.filter((c) => c.type === 'spell' && c.ref !== mainSpell)) {
    const r = ruleset.actor.applyRuntimeOperation(hero, {
      type: 'casting.prepare',
      castingSourceId: source.id,
      spellId: card.ref,
    });
    if (r.blocked) throw new Error(r.message || r.blocked);
  }
  const marker = (actor, x) => ({
    id: actor.id,
    actorLink: actor === hero,
    name: actor.name,
    actorId: actor.id,
    placement: 'map',
    partyId: actor.partyId,
    x,
    y: 40,
    diameterMeters: 1.5,
    effects: [],
  });
  base.preferences.entitySystem = {
    schemaVersion: 4,
    actors: [hero, dummy],
    tokens: [marker(hero, 40), marker(dummy, 41.5)],
    statusDefinitions: [...ruleset.statuses.definitions],
  };
  const w = createWorldV2FromRuntimeState(base, { mapPackage, ruleset, worldId: 'practice' });
  w.scenes[0].settings.lineOfSightEnabled = false;
  state = projectWorldV2ToRuntimeState(base, w, ctx);
  turn = 0;
  pick = mainSpell;
  selection = {};
  fullAttack = false;
  target = 'dummy';
  energy = 'fire';
  history = ['示例法师已学法术升阶。一环已用尽，二环留有一个空位。'];
  previous = null;
}
const standard = new Map(svc.builtIn.catalog().map((row) => [row.ref, row]));
const library = ruleset.actor.cardLibrary;
function list() {
  const hero = who('hero');
  const rows = [
    ...hero.system.features
      .filter((f) => f.ruleCard)
      .map((f) => ({ feature: f, name: f.name, key: f.id, card: svc.asPassive(cards.export(f)) })),
    ...hero.system.features
      .filter((f) => !f.ruleCard)
      .flatMap((feature) => {
        const card = svc.builtIn.reference(feature);
        const row = card && standard.get(card.ref);
        return row ? [{ feature, card, key: feature.id, name: feature.name, ref: row }] : [];
      }),
    ...hero.system.actions
      .map((item) => ({ key: item.id, card: svc.active.fromAction(item), name: item.name, item }))
      .filter((row) => row.card),
    ...[...holdings(hero.system)].filter(({instance}) =>
      !instance.links.some(l=>l.collection === 'features' || l.collection === 'actions')).map(({instance})=>({
        key:instance.id, name:library.get(hero,instance.id).card.name, held:instance, card:{type:'reference'},
      })),
  ];
  for (const row of rows) {
    const instance = row.held || linkedCard(hero.system, row.feature ? 'features' : 'actions', row.key);
    if (instance?.overrides.name) row.name = instance.overrides.name;
  }
  return rows;
}
function plan({ key, card, item }) {
  const request = {
    sceneId: scene().id,
    casterTokenId: 'hero',
    action: 'resolve',
    resolutionId: crypto.randomUUID(),
  };
  const t = card.type;
  if (t === 'weapon' || t === 'maneuver') {
    const attack = t === 'weapon';
    const payload = {
      ...request,
      targetTokenId: target,
      ...(attack ? { actionId: key, fullAttack } : { maneuver: svc.active.maneuverKey(key) }),
    };
    const preview = (attack ? previewWeaponAttack : previewSceneManeuver)(state, payload, ctx);
    return { preview, type: attack ? 'scene.weapon' : 'scene.maneuver', payload };
  }
  const spell = t === 'spell';
  const known = spell && describeLearnedSpell(item, stats('hero').spellcasting);
  const shape = spell ? known.action?.targeting : card.targeting || item.targeting;
  const payload = {
    ...request,
    ...(spell ? { spellId: key, castingSourceId: 'wizard' } : { actionId: key }),
    ...selection,
    ...(selection.metamagic?.includes('focused') ? { focusedTargetId: target } : {}),
  };
  if (spell && known.choices.some((c) => c.energyOptions)) payload.energyType = energy;
  if (['single', 'multi'].includes(shape?.mode) || !shape) payload.targetIds = [target];
  else if (shape.mode !== 'self') {
    const { x, y } = scene().tokens.find((t) => t.id === target);
    payload.targetPoint = { x, y };
  }
  const preview = (spell ? previewSpellCast : previewAbilityCast)(state, payload, ctx);
  return { preview, type: spell ? 'scene.spell.cast' : 'scene.ability', payload };
}
const $ = (id) => document.getElementById(id);
const sign = (x) => (x >= 0 ? '+' + x : String(x));
const energyNames = { fire: '火焰', cold: '寒冷', acid: '强酸', electricity: '闪电', sonic: '音波' };
let timer;
function tip(message) {
  clearTimeout(timer);
  $('helper').textContent = message;
  timer = setTimeout(() => ($('helper').textContent = ''), 4600);
}
const watch = (fn) => () => {
  try {
    fn();
  } catch (e) {
    tip(e.message);
  }
};
function log(message) {
  history.unshift((fighting() ? '第 ' + turn + ' 轮' : '战斗外') + ' · ' + message);
  history.length = Math.min(history.length, 6);
}
const label = (card) =>
  card.mode === 'passive' ? '被动' : { weapon: '普攻', spell: '法术', maneuver: '战技', ability: '技能', reference:'规则卡' }[card.type];
function unit(id) {
  const d = stats(id),
    hp = d.health;
  const tags = effects(id)
    .filter((s) => s.enabled !== false)
    .map((s) => {
      const label =
        esc(s.name) +
        (s.duration?.unit === 'rounds'
          ? ' ' + s.duration.remaining + ' 轮' + (fighting() ? '' : ' · 暂停')
          : s.indefinite
            ? ' · 直到解除'
            : '');
      return s.derived
        ? '<span class="spot">' + label + '</span>'
        : `<button class="spot" title="GM 解除效果" data-owner="${id}" data-scope="${esc(s.scope)}" data-remove="${esc(s.definitionId)}">${label} ×</button>`;
    });
  const resist = Object.entries(d.defense.resistances || {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => energyNames[k] + '抗力 ' + n);
  return `<article class="unit ${id === 'hero' ? '' : 'golem'}"><div class="who"><span class="dot">${id === 'hero' ? '岚' : '靶'}</span><div><h3>${esc(who(id).name)}</h3><small>${id === 'hero' ? '精灵法师 · 5 级' : '相距 1.5 米'}</small></div></div>
 <div class="row"><span class="stat">生命 ${hp.current} / ${hp.max}</span><span class="stat">AC ${d.defense.ac}</span></div>
 <div class="track"><i style="width:${Math.max(0, Math.min(100, (hp.current / hp.max) * 100))}%"></i></div>
 <div class="row"><span>力量 <b>${d.abilities.str.score}</b></span><span>移速 <b>${d.combat.speedFeet} 尺</b></span><span>近战 <b>${sign(d.combat.meleeAttack)}</b></span><span>反射 <b>${sign(d.saves.ref)}</b></span></div>
 <div class="pills">${tags.join('') + resist.map((t) => '<span class="spot">' + esc(t) + '</span>').join('') || '<small>无临时效果</small>'}</div></article>`;
}
function choose(r) {
  pick = r.key;
  selection = {};
  fullAttack = false;
  const c = r.card;
  if (c.type === 'spell') {
    const a = describeLearnedSpell(r.item, stats('hero').spellcasting).action;
    target = a?.targeting?.includeSelf && !a.effects?.damage?.length ? 'hero' : 'dummy';
  } else {
    const config = c.targeting || r.item?.targeting;
    target = config?.mode === 'self' || (config?.includeSelf && !c.effects?.damage?.length) ? 'hero' : 'dummy';
  }
  render();
}
function render() {
  const rows = list();
  const r = rows.find((r) => r.key === pick) || rows[0];
  pick = r.key;
  $('round').textContent = fighting() ? '战斗中 · 第 ' + turn + ' 轮' : '战斗外 · 持续生效，暂停计时';
  $('combat').textContent = fighting() ? '结束战斗' : '进入战斗';
  $('next').disabled = !fighting();
  $('count').textContent = rows.length + ' 张';
  const offset = $('pile').scrollTop;
  $('pile').innerHTML = rows
    .map(
      (row) =>
        `<button data-key="${esc(row.key)}" aria-pressed="${row.key === pick}"><span class="kind ${row.feature ? 'pass' : row.card.type === 'spell' ? 'mag' : ''}">${label(row.card)}</span><strong>${esc(row.name)}</strong><span class="sub">${row.held ? (row.held.enabled ? '查阅' : '停用') : row.feature ? (row.card.enabled ? '启用' : '停用') : '主动'}</span></button>`
    )
    .join('');
  $('pile').scrollTop = offset;
  for (const [i, btn] of Array.from($('pile').children).entries()) btn.onclick = () => choose(rows[i]);
  $('units').innerHTML = unit('hero') + unit('dummy');
  for (const btn of document.querySelectorAll('[data-remove]'))
    btn.onclick = watch(() => {
      const { owner, remove, scope } = btn.dataset;
      const token = scene().tokens.find(t => t.id === owner);
      run({ type: 'status.remove', payload: { ...statusTarget(token,scope), statusId: remove } });
      previous = null;
      log('GM 已解除 ' + who(owner).name + ' 的效果');
      render();
    });
  const slots = stats('hero').spellcasting.sources[0].spellSlots;
  const resources = who('hero').system.runtime.customResources;
  $('slot').textContent =
    [1, 2, 3].map((i) => i + ' 环 ' + slots[i].current + '/' + slots[i].max).join('　') +
    resources.map(r => '　' + r.name + ' ' + r.current + '/' + r.max).join('');
  $('undo').disabled = !previous;
  $('history').innerHTML = history.map((x) => '<li>' + esc(x) + '</li>').join('');
  show(r);
}
function show(r) {
  const { card: c, item, key, feature } = r;
  const actor = who('hero');
  const held = r.held || linkedCard(actor.system,feature ? 'features' : 'actions',key);
  const view = held && cardView({ruleset,actor,instanceId:held.id});
  const toggleCard = () => change(library.change(actor,held.id,held.enabled?'disable':'enable').operation,'调整 ' + view.name);
  const personalize = () => openPersonalization({ruleset,actor,instanceId:held.id,documentNode:document,
    onChange:plan=>change(plan.operation,'修改个人设置')});
  if (r.held) {
    $('choose').innerHTML = renderCardFace(view) + '<button id="edit">个人设置</button>' +
      (view.template.modules.length ? '<button id="enable">' + (held.enabled?'停用':'启用') + '</button>' : '');
    $('edit').onclick = personalize;
    if ($('enable')) $('enable').onclick = watch(toggleCard);
    return;
  }
  const spell = c.type === 'spell';
  let preview = {},
    error = '',
    explanation = '',
    title = '',
    notes = '',
    op;
  if (feature) {
    title = c.enabled ? '已启用 · 满足条件时自动计算' : '已停用';
    explanation = r.ref ? r.ref.hint : cards.describe(cards.export(feature), who('hero'));
    notes = r.ref ? [c.choice, c.weaponActionId].filter(Boolean).join(' · ') : '';
  } else {
    try {
      op = plan(r);
      preview = op.preview;
      error = preview.errors?.join(' · ') || '';
      const ch = preview.attacks?.[0]?.check || preview.check;
      title = ch
        ? '1d20 ' + sign(ch.modifier) + ' 对 ' + ch.defenseLabel + ' ' + ch.targetValue
        : preview.action?.check.kind === 'save'
          ? '目标豁免 · DC ' + preview.action.check.dc
          : preview.mode === 'manual'
            ? 'GM 裁定'
            : '直接生效';
      if (preview.action) explanation = svc.active.detail(preview.action);
      else if (preview.damage)
        explanation = preview.damage
          .map((d) => d.damageType + ' ' + d.formula + (d.bonus ? ' ' + sign(d.bonus) : ''))
          .join(' · ');
      else if (c.type === 'maneuver') explanation = '战技检定 · CMB 对抗 CMD';
      if (preview.attackBonuses)
        title =
          (fullAttack ? '全回合' : '单次') +
          '命中 ' +
          preview.attackBonuses.map(sign).join(' / ') +
          '　对 AC ' +
          ch.targetValue;
      if (spell && preview.slotLevel > preview.spellLevel)
        explanation =
          (preview.heighten ? '升阶' : '高环代付') +
          ' · 有效 ' +
          preview.effectiveLevel +
          ' 环 · 消耗 ' +
          preview.slotLevel +
          ' 环位 · ' +
          explanation;
      if (preview.definition)
        explanation = explanation.replaceAll(preview.definition.id, preview.definition.description);
      if (preview.calculation?.summary) explanation = preview.calculation.summary;
      notes = [
        preview.components?.summary,
        ...(ch?.modifierSources || []).map((a) => a.label + ' ' + sign(a.value)),
        ...(preview.gmNotes || []),
      ]
        .filter(Boolean)
        .join(' · ');
    } catch (e) {
      error = e.message;
    }
  }
  const info = spell && describeLearnedSpell(item, stats('hero').spellcasting);
  if (info)
    notes = [
      selection.slotLevel && preview.slotLevel > preview.spellLevel
        ? '法师 · CL ' + preview.casterLevel + ' · 已选 ' + preview.slotLevel + ' 环位'
        : info.hint,
      notes,
    ]
      .filter(Boolean)
      .join(' · ');
  const canPrepare = info?.choices?.some(
    (a) =>
      a.known &&
      a.needsPreparation &&
      stats('hero').spellcasting.sources[0].spellSlots[a.level].current > 0 &&
      !selection.slotLevel
  );
  const kind = feature ? '被动生效' : '主动释放 · ' + svc.active.types[c.type];
  const self = (preview.action?.targeting || c.targeting)?.mode === 'self' || preview.centered;
  const ready = feature || (op && !error && preview.mode !== 'manual');
  const command = feature
    ? c.enabled
      ? '停用被动'
      : '启用被动'
    : c.type === 'weapon'
      ? '发动攻击'
      : c.type === 'maneuver'
        ? '发动战技'
        : spell
          ? '施放法术'
          : '释放技能';
  $('choose').innerHTML = `<div class="row"><h2>${esc(r.name)}</h2><span class="tag">${esc(kind)}</span></div>
 <div class="callout ${error ? 'warning' : ''}"><b>${esc(title || '施放条件未满足')}</b><span>${esc(explanation)}</span>${error ? '<strong>' + esc(error) + '</strong>' : ''}</div>
 <p class="sub">${esc(notes)}</p>
 <div class="end">
 ${spell ? spellRankPicker(preview.slotOptions, preview.repeat, selection.repeatOf) : ''}
 ${preview.effectOptions ? `<label>生效方式<select id="effect"><option value="">请选择</option>${preview.effectOptions.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label>` : ''}
 ${(preview.powerInputs || []).map((f) => `<label>${esc(f.label)} <input type="number" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}" data-value="${esc(f.id)}"></label>`).join('')}
 ${c.type === 'weapon' ? `<label><input id="full" type="checkbox" ${fullAttack ? 'checked' : ''}>全回合攻击</label>` : ''}
 ${feature ? '' : self ? '<span>目标 · 自身</span>' : `<label class="target">${preview.area ? '落点' : '目标'}<select id="aim"><option value="dummy">训练假人</option><option value="hero">岚（自身）</option></select></label>`}
 ${preview.energyOptions ? `<select aria-label="选择能量类型" id="energy">${preview.energyOptions.map((o) => '<option value="' + esc(o.id) + '">' + esc(o.name) + '</option>').join('')}</select>` : ''}
 ${held ? '<button id="edit">个人设置</button>' : !r.ref && !c.grantedBy && (feature || c.type === 'ability') ? '<button id="edit">编辑卡片</button>' : ''}
 ${canPrepare ? '<button id="prepare">准备一份</button>' : ''}
 <button id="use" class="solid use" ${!ready ? 'disabled' : ''}>${esc(!feature && view?.template.labels.use || command)}</button>
 </div>`;
  const rank = document.querySelector('[data-spell-rank]');
  if (rank)
    rank.onchange = (e) => {
      selectSpellRank(selection, e.target.value);
      show(r);
    };
  if ($('full'))
    $('full').onchange = (e) => {
      fullAttack = e.target.checked;
      show(r);
    };
  if ($('aim')) {
    $('aim').value = target;
    $('aim').onchange = (e) => {
      target = e.target.value;
      show(r);
    };
  }
  if ($('energy')) {
    $('energy').value = energy;
    $('energy').onchange = (e) => {
      energy = e.target.value;
      show(r);
    };
  }
  if ($('effect')) {
    $('effect').value = selection.effectChoice || preview.effectChoice || '';
    $('effect').onchange = (e) => {
      if (e.target.value) selection.effectChoice = e.target.value;
      else delete selection.effectChoice;
      show(r);
    };
  }
  for (const input of $('choose').querySelectorAll('[data-value]'))
    input.onchange = () => {
      if (input.value !== '' && input.reportValidity()) {
        (selection.powerValues ||= {})[input.dataset.value] = Number(input.value);
        show(r);
      }
    };
  if (held) $('choose').insertAdjacentHTML('beforeend',renderCardFace(view));
  if ($('edit')) $('edit').onclick = held ? personalize : () => editor(r);
  if ($('prepare'))
    $('prepare').onclick = watch(() =>
      change({ type: 'casting.prepare', castingSourceId: 'wizard', spellId: key }, '已准备 ' + r.name)
    );
  $('use').onclick = watch(() => {
    if (held && feature) return toggleCard();
    if (r.ref) {
      change(
        { type: 'feature.upsert', feature: { ...feature, enabled: !c.enabled } },
        (c.enabled ? '已停用 ' : '已启用 ') + r.name
      );
      return;
    }
    if (feature) {
      const old = cards.export(feature);
      change(
        { type: 'ruleCard.upsert', cardId: key, expectedCard: old, card: { ...old, enabled: !old.enabled } },
        (old.enabled ? '已停用 ' : '已启用 ') + r.name
      );
      return;
    }
    run({ type: op.type, payload: op.payload });
    const rec = state.preferences.chatSystem.messages.at(-1).data;
    previous =
      rec.status === 'applied'
        ? {
            type: op.type === 'scene.spell.cast' ? 'scene.spell.undo' : op.type,
            payload: { action: 'undo', sceneId: scene().id, resolutionId: rec.resolutionId },
          }
        : null;
    selection = {};
    log(
      r.name +
        ' · ' +
        (rec.slotLevel > rec.spellLevel
          ? (rec.heighten ? '升阶' : '代付') + ' ' + rec.slotLevel + ' 环位 · DC ' + rec.dc + ' · '
          : '') +
        (previous ? '' : '等待裁定 · ') +
        rec.targets
          .map((t) =>
            [
              t.targetName,
              t.check?.label,
              t.appliedDamage ? '伤害 ' + t.appliedDamage : '',
              t.appliedHealing ? '治疗 ' + t.appliedHealing : '',
              ...(t.appliedStatuses || []).map((s) => s.label),
              ...(t.removedStatuses || []).map((s) => '解除 ' + s.label),
              ...(t.statusWarnings || []),
            ]
              .filter(Boolean)
              .join(' · ')
          )
          .join('，')
    );
    render();
  });
}
function change(op, message) {
  const before = new Set(list().map((r) => r.key));
  runtime(op);
  previous = null;
  log(message);
  const added = list().filter(r => !before.has(r.key));
  const fresh = added.find(r => r.item) || added[0];
  if (fresh) {
    choose(fresh);
    $('pile').querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  } else render();
  return true;
}
function editor(row, pack) {
  const onPack = (op, info) => change(op, '规则卡已保存 · ' + info.changed + ' 张变更');
  if (!row) return openCardStudio({ruleset,actor:who('hero'),documentNode:document,isGm:true,
    startTemplate:'active',effects:effects('hero'),onPack,pack,
    onPreview: current => new Promise(resolve => {
      let applied = false;
      const review = openTransfer(document, {
        ruleset, actor:who('hero'), target:'actor', label:'岚 · 本次离线练习', packs:[current],
        commit({operations}) { applied = change(operations, '已导入 ' + (current.title || current.packId)); },
      });
      review.addEventListener('close',()=>resolve(applied),{once:true});
    }),
  });
  openRuleCardDialog({
    actor: who('hero'),
    service: cards,
    feature: row?.feature,
    effects: effects('hero'),
    activeCard: row?.item && row.card,
    onPack,
    onSave: (card, cardId, original) =>
      change(
        { type: 'ruleCard.upsert', card, ...(cardId ? { cardId, expectedCard: original } : {}) },
        '已保存被动 · ' + card.name
      ),
  });
}
$('add').onclick = () => editor();
$('martial').onclick = () => editor(null, data.martial);
$('combat').onclick = watch(() => {
  const combat = fighting()
    ? null
    : {
        id: 'training',
        state: 'active',
        round: 1,
        turnIndex: 0,
        combatants: ['hero', 'dummy'].map((tokenId) => ({ id: tokenId, actorId: tokenId, tokenId })),
      };
  run({ type: 'combat.replace', payload: { combatSystem: { schemaVersion: 1, combat } } });
  turn = combat ? 1 : 0;
  previous = null;
  log(combat ? '进入战斗，继续计时' : '脱战，效果保持生效，轮数暂停');
  render();
});
$('next').onclick = watch(() => {
  if (!fighting()) return;
  const combat = state.preferences.combatSystem.combat;
  for (let i = 0; i < combat.combatants.length; i++) run({ type: 'combat.advance', payload: {} });
  turn = state.preferences.combatSystem.combat.round;
  previous = null;
  log('已结算持续时间');
  render();
});
$('undo').onclick = watch(() => {
  run(previous);
  previous = null;
  log('已撤回上次施放，恢复扣费和战斗效果。');
  render();
});
$('reset').onclick = () => {
  init();
  render();
  tip('已恢复初始卡组和练习场');
};
$('export').onclick = watch(() => {
  downloadCardPack(library.exportActor(who('hero')).packs);
});
init();
render();
