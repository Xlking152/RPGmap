import { readConnectionState } from '../../multiplayer/connection-state.js';
import { MAX_TEMPORARY_COST } from '../../actions/attack-temporary-cost.js';
import { attackSignature, initialAttack, planBasicAttack, seriesPayload } from './attack-plan.js';
import { attackBody, updateAttackStatus } from './attack-view.js';
import { showAttackReceipt } from './attack-receipt.js';
import { deckDialogStyles } from './dialog.js';
import { attackStyles } from './attack-styles.js';
import { confirmActionCost } from './turn-warning.js';

async function execute(api, model, draft) {
  const connection = readConnectionState(api);
  if (api.world?.isSceneTransitionPending?.() || !connection?.connected &&
      (connection?.retainsServerState || api.isLocalWorldActive?.() === false)) {
    throw new Error('请等待场景载入或联机恢复');
  }
  const { ctx, weapon, target } = model;
  if (draft.fullAttack || draft.followMode) {
    const resolutionId = `res-${globalThis.crypto.randomUUID()}`;
    const turn = await confirmActionCost(api, ctx.tokenId, draft.fullAttack ? 'full' : 'standard', weapon.action.name);
    const payload = { ...seriesPayload(model, draft), ...turn, resolutionId };
    const ack = await api.world.performOperations([{ type: 'scene.weapon', payload }], { source: 'weapon:full-attack' });
    const result = ack?.results?.find(row => row.resolutionId === resolutionId);
    return result || { resolutionId, status: model.review ? 'pending' : 'applied' };
  }
  return api.actions.castImmediate({
    casterTokenId: ctx.tokenId, casterActorId: ctx.actor.id, targetIds: [target.id],
    weaponRef: weapon.ref, action: weapon.action, ...model.override,
    situationalModifiers: draft.page === 'custom' ? { ...draft.modifiers } : null,
  });
}

function clearCorrection(draft) {
  draft.temporary = false;
  for (const key of ['checkBonus','damageBonus','label','resourceCost']) delete draft.modifiers[key];
  for (const key of ['checkBonus','damageBonus','label','amount']) delete draft.inputs[key];
}

function setOption(draft, field, value) {
  const m = draft.modifiers;
  if (field === 'sequence') {
    draft.fullAttack = value === 'full';
    draft.followMode = value.startsWith('follow:') ? value.slice(7) : '';
    draft.followTargets = [];
    draft.override = {};
    delete draft.inputs.perShotOverride;
    if (!draft.fullAttack) {
      delete m.offhandActionId;
      delete m.flurry;
    }
    if (draft.fullAttack || draft.followMode) {
      draft.inputs = {};
      clearCorrection(draft);
    }
    return;
  }
  if (field === 'hand' && value && value !== 'main') {
    delete m.offhandActionId;
    delete m.flurry;
  }
  if (field === 'opportunity' && !value) delete m.movingOpportunity;
  if ((field === 'opportunity' || field === 'movingOpportunity') && !value) {
    delete m.movementSquare;
    delete draft.inputs.movementSquare;
  }
  if (field === 'movingOpportunity' && value) m.movementSquare = 1;
  if (value === '' || value == null) delete m[field];
  else m[field] = value;
}

function chooseWeapon(draft, ref, pool) {
  const { label, checkBonus, damageBonus, resourceCost } = draft.modifiers;
  draft.weaponRef = ref;
  draft.modifiers = {};
  if (draft.temporary) {
    if (label) draft.modifiers.label = label;
    if (checkBonus && !pool) draft.modifiers.checkBonus = checkBonus;
    if (damageBonus) draft.modifiers.damageBonus = damageBonus;
    if (resourceCost) draft.modifiers.resourceCost = resourceCost;
  }
  draft.fullAttack = false;
  draft.followMode = '';
  draft.followTargets = [];
  draft.override = {};
  draft.costOpen = false;
  delete draft.inputs.movementSquare;
  delete draft.inputs.perShotOverride;
  if (pool) delete draft.inputs.checkBonus;
}

export function openAttackChoice(api, { documentNode: doc, live, onClose, warn }) {
  const current = live();
  const draft = initialAttack(api, current);
  const dialog = doc.createElement('dialog');
  dialog.className = 'bd-editor ba-dialog';
  dialog.setAttribute('aria-label', '普通攻击');
  dialog.innerHTML = `<style>${deckDialogStyles}${attackStyles}</style><div class="ba-shell"></div>`;
  const shell = dialog.querySelector('.ba-shell');
  const read = (ctx = live()) => planBasicAttack(api, ctx, draft);
  let model = read(current);
  let closed = false, picking = false, submitting = false;
  const off = [];

  function close() {
    if (closed) return;
    closed = true;
    off.splice(0).forEach(dispose => dispose?.());
    if (picking) api.actions.cancel('');
    if (dialog.open) dialog.close();
    dialog.remove();
    onClose();
  }
  function fail(error) {
    close();
    warn(error?.message || '无法进行本次攻击');
  }
  const invalid = () => shell.querySelector('[data-attack-input="amount"]:invalid')
    ? `消耗数量须为 1 至 ${MAX_TEMPORARY_COST} 的整数` : shell.querySelector('[data-attack-input="movementSquare"]:invalid')
    ? '移动格数须为正整数' : shell.querySelector('[data-attack-input="perShotOverride"]:invalid')
      ? '弹药消耗须为 1 至 99 的整数' : shell.querySelector('input:invalid') ? '临时修正须为 −99 至 +99 的整数' : '';
  const status = (error = '', partial = false) =>
    updateAttackStatus(shell, model, invalid() || error, submitting, partial, draft);

  function paint(next, { reset = false, focus, error = '' } = {}) {
    model = next;
    const active = doc.activeElement;
    const selector = 'button,select,input';
    const index = !reset && active && shell.contains(active) ? [...shell.querySelectorAll(selector)].indexOf(active) : -1;
    const scrolls = ['.ba-body','.ba-config','.ba-preview','.ba-weapons'].map(key => [key, shell.querySelector(key)?.scrollTop]);
    dialog.dataset.page = draft.page;
    dialog.dataset.pane = draft.mobilePreview ? 'preview' : 'config';
    dialog.setAttribute('aria-label', draft.page === 'custom' ? '自定义攻击' : '普通攻击');
    shell.innerHTML = attackBody(model, draft);
    status(error);
    if (!dialog.open) dialog.showModal();
    if (!reset) for (const [key, scroll] of scrolls) {
      const element = shell.querySelector(key);
      if (element && scroll) element.scrollTop = scroll;
    }
    const destination = focus ? shell.querySelector(focus) : shell.querySelectorAll(selector)[index];
    (destination || dialog).focus({ preventScroll: true });
    if (focus) destination?.scrollIntoView({ block: 'nearest' });
  }

  function refresh() {
    if (closed || picking || submitting) return;
    try {
      const next = read();
      // Painting a live map may update the HUD every frame. Keep the user's
      // focus, scroll and IME composition intact on unrelated notifications.
      if (attackSignature(next) !== attackSignature(model) || next.targetError !== model.targetError ||
          next.blocked !== model.blocked || next.target?.name !== model.target?.name ||
          next.target?.audienceRestricted !== model.target?.audienceRestricted ||
          next.weapons.map(r => r.ref).join('\n') !== model.weapons.map(r => r.ref).join('\n')) paint(next);
    } catch (err) { fail(err); }
  }

  async function submit(quick, prior = model, picked = false) {
    if (closed || submitting || picking || invalid()) return;
    const next = read();
    const same = { includeTarget: !picked };
    if (attackSignature(next, same) !== attackSignature(prior, same)) {
      paint(next, { error: '攻击者、装备或目标已变化，请核对后再攻击' });
      return;
    }
    if (next.follow && !draft.followTargets.length) return pick(false, true);
    if (next.blocked || next.targetError || !next.target) {
      paint(next, { error: next.blocked || next.targetError || '请选择可见的目标' });
      return;
    }
    model = next;
    submitting = true;
    shell.inert = true;
    status();
    let result;
    try {
      result = await execute(api, model, draft);
      if (!result) throw new Error('本次攻击未提交，请核对角色与目标');
    } catch (error) {
      submitting = false;
      shell.inert = false;
      if (!closed) paint(read(), { error: error.code === 'revision_conflict' ? '场景已更新，请重新核对本次攻击' : error.message });
      return;
    }
    if (closed) return;
    close();
    showAttackReceipt(api, {
      documentNode: doc, mode: quick ? 'quick' : 'custom', action: next.weapon.action,
      temporaryCost: next.temporaryCost,
      targetTokenId: next.target.id, casterTokenId: next.ctx.tokenId,
      resolutionId: result.resolutionId, status: result.status, rollSummary: result.rollSummary,
    });
  }

  function pick(quick, following = false) {
    if (invalid()) return;
    const prior = model;
    const next = read();
    if (!next.weapon || quick && next.blocked) return paint(next);
    const resume = (id) => {
      picking = false;
      if (closed) return;
      try {
        if (id && following) {
          if (!next.follow || !next.target || draft.followTargets.length + 1 >= next.follow.max ||
              next.target.id === id || draft.followTargets.includes(id)) {
            paint(read(), { error: '请按攻击顺序选择不同的目标' });
            return;
          }
          draft.followTargets.push(id);
        } else if (id) {
          draft.targetId = id;
          draft.followTargets = [];
        }
        if (id && quick) void submit(true, prior, true).catch(fail);
        else paint(read(), { focus:following ? '.ba-follow button' : '[data-attack="target"]' });
      } catch (err) { fail(err); }
    };
    picking = true;
    dialog.close();
    if (!api.actions.beginCast({
      action: next.weapon.action, casterTokenId: next.ctx.tokenId, casterActorId: next.ctx.actor.id,
      attackPick: { quick, select: resume, cancel: () => resume() },
    })) resume();
  }

  function handleButton(btn) {
    const { attack: action, attackWeapon: ref, attackCard: key } = btn.dataset;
    if (action === 'cancel') return close();
    if (action === 'target') return pick(false);
    if (action === 'follow') return pick(false, true);
    if (action === 'unfollow') {
      draft.followTargets.splice(Number(btn.dataset.index), 1);
      return paint(read(), { focus:'.ba-follow button' });
    }
    if (action === 'mobile-preview') {
      if (invalid()) return status();
      draft.mobilePreview = !draft.mobilePreview;
      paint(read(), { reset:true, focus:'[data-attack="mobile-preview"]' });
      return;
    }
    if (action === 'quick' || action === 'confirm') {
      const quick = action === 'quick';
      if (!model.target) return pick(quick);
      if (model.follow && !draft.followTargets.length) return pick(false, true);
      void submit(quick).catch(fail);
      return;
    }
    const options = {};
    if (action === 'custom' || action === 'back') {
      Object.assign(draft, initialAttack(api, live()), { targetId: draft.targetId, page: action === 'custom' ? 'custom' : 'choose' });
      if (action === 'custom') draft.weaponRef = model.weapon?.ref || model.weapons[0]?.ref || '';
      options.reset = true;
      if (action === 'back') options.focus = '[data-attack="custom"]';
    } else if (ref) {
      const row = model.weapons.find(r => r.ref === ref);
      if (!row || row === model.weapon) return;
      chooseWeapon(draft, ref, row.action.check.kind === 'ruleset_check');
      draft.expandWeapons = false;
    } else if (key) {
      const card = model.cards.find(c => c.key === key);
      if (!card?.enabled) return;
      // Auto-applied feats use an opt-out. Restoring the default must not
      // activate the legacy explicit-toggle handling of a typed −1 / +2.
      const auto = ['powerAttack', 'deadlyAim'].includes(card.key);
      setOption(draft, card.key, !card.checked && auto ? null : !card.checked);
    } else if (action === 'weapons') {
      draft.expandWeapons = !draft.expandWeapons;
      options.focus = '[data-attack="weapons"]';
    } else if (action === 'more') {
      if (draft.advanced && invalid()) return status();
      draft.advanced = !draft.advanced;
      options.focus = '[data-attack="more"]';
    } else if (action === 'add') {
      draft.temporary = true;
      options.focus = '[data-attack-input="label"]';
    } else if (action === 'remove') {
      clearCorrection(draft);
      if (!model.cost) draft.override = {};
      options.focus = '[data-attack="add"]';
    } else return;
    paint(read(), options);
  }

  dialog.addEventListener('click', e => {
    if (submitting || picking || closed) return;
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    try { handleButton(btn); } catch (err) { fail(err); }
  });
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (!submitting) close();
  });
  dialog.addEventListener('change', e => {
    if (submitting || closed) return;
    const { attackField, attackFeat, attackOverride } = e.target.dataset;
    if (e.target.hasAttribute('data-attack-resource')) {
      const row = model.resourceOptions?.find(r => r.id === e.target.value);
      delete draft.inputs.amount;
      if (row) {
        draft.modifiers.resourceCost = { resourceId: row.id, scope: row.scope, amount: 1 };
      } else {
        delete draft.modifiers.resourceCost;
        if (!model.cost) draft.override = {};
      }
      try {
        paint(read(), { focus: row ? '[data-attack-input="amount"]' : '[data-attack-resource]' });
        shell.querySelector('[data-attack-input="amount"]')?.select();
      } catch (err) { fail(err); }
      return;
    }
    if (attackOverride && model.ctx.gm) {
      const checked = e.target.checked;
      if (attackOverride === 'noCost') draft.override.consumeResource = !checked;
      else if (['forceConsume','forceInfiniteAmmo'].includes(attackOverride)) draft.override[attackOverride] = checked;
    } else if (attackField) setOption(draft, attackField, e.target.value);
    else if (attackFeat) {
      const chosen = [...shell.querySelectorAll('[data-attack-feat]:checked')].map(input => input.dataset.attackFeat);
      if (chosen.length > model.criticalFeats.max) {
        e.target.checked = false;
        return status(`最多选择 ${model.criticalFeats.max} 项重击专长`);
      }
      setOption(draft, 'criticalFeats', chosen);
    } else return;
    try { paint(read()); } catch (err) { fail(err); }
  });
  dialog.addEventListener('toggle', e => {
    if (e.target.classList.contains('ba-gm-cost')) draft.costOpen = e.target.open;
  }, true);
  dialog.addEventListener('input', e => {
    const key = e.target.dataset.attackInput;
    if (!key || closed || submitting || e.isComposing) return;
    draft.inputs[key] = e.target.value;
    const value = key === 'label' ? e.target.value.trim() : e.target.valueAsNumber;
    if (key === 'amount') {
      if (draft.modifiers.resourceCost) draft.modifiers.resourceCost.amount = e.target.validity.valid ? value : null;
    } else if (key === 'perShotOverride') {
      if (model.ctx.gm && e.target.validity.valid && value) draft.override.perShotOverride = value;
      else delete draft.override.perShotOverride;
    } else setOption(draft, key, e.target.validity.valid && value ? value : null);
    try {
      model = read();
      status('', true);
    } catch (err) { fail(err); }
  });

  doc.body.appendChild(dialog);
  try { paint(model, { reset: true }); } catch (e) { close(); throw e; }
  for (const event of ['world:change', 'state:import', 'token:change', 'actor:change', 'scene:content-change', 'multiplayer:capabilities',
    'document:update', 'status:change', 'combat:change']) off.push(api.on?.(event, refresh));
  for (const event of ['scene:activate', 'floor:change', 'app:destroy']) off.push(api.on?.(event, close));
  return { dialog, close };
}
