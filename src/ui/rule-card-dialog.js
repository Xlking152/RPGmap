// The guide and the in-app sample share a single file, bundled only with this editor.
import starterPack from '../../文档/示例/PF1e主动与被动.json' with { type: 'json' };
import { escapeHtml as esc } from './html.js';
import {
  CARD_FILE_BYTES,
  readCardFile,
  stringifyCardFile as pretty,
  splitCardPack,
} from '../actions/rule-card-pack.js';
import { automationLabels, createActiveCardForm } from './active-card-form.js';

const modes = { passive: '被动生效', active: '主动释放', pack: '整包导入' };
const disposition = { add: '新增', skip: '已存在', edit: '修改', learn: '登记法术', remove: '移除' };

const select = (items, value) =>
  items
    .map(([key, label]) => `<option value="${esc(key)}"${key === value ? ' selected' : ''}>${esc(label)}</option>`)
    .join('');
function download(doc, filename, value) {
  const url = URL.createObjectURL(new Blob([pretty(value)], { type: 'application/json' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function downloadCardPack(pack, doc = document) {
  const separate = splitCardPack(pack);
  const base = pack.ruleset + '-rule-cards';
  if (separate.length === 1) {
    download(doc, base + '.json', pack);
    return 1;
  }
  const dialog = doc.createElement('dialog');
  dialog.className = 'pf-card-dialog';
  dialog.setAttribute('aria-label', '分包导出');
  dialog.innerHTML = `<section class="rc-body"><div class="rc-row">
    <h2>导出 ${pack.cards.length} 张规则卡</h2><button data-close>关闭</button></div>
    <p>已分成 ${separate.length} 份，请分别下载。每份都可以单独导入。</p>
    ${separate.map(({ cards }, i) => `<button data-part-index="${i}">下载第 ${i + 1} 份 · ${cards.length} 张</button>`).join('')}
    </section>`;
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  for (const button of dialog.querySelectorAll('[data-part-index]')) {
    const i = Number(button.dataset.partIndex);
    button.onclick = () => {
      download(doc, base + '-' + (i + 1) + '-of-' + separate.length + '.json', separate[i]);
      if (!button.textContent.endsWith(' ✓')) button.textContent += ' ✓';
    };
  }
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  doc.body.append(dialog);
  dialog.showModal();
  return separate.length;
}

export function openRuleCardDialog({
  actor,
  service,
  feature,
  effects,
  documentNode: doc = document,
  requiresApproval,
  onSave,
  onPack,
  activeCard,
  startActive = false,
}) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'pf-card-dialog';
  dialog.setAttribute('aria-label', service.label + ' 规则卡');
  const cardId = feature?.ruleCard ? feature.id : null;
  function fresh(entries = []) {
    const next = service.fresh();
    const base = next.name;
    const used = new Set([...actor.system.features, ...entries].map((row) => row.name));
    for (let i = 2; used.has(next.name); i++) next.name = base + ' ' + i;
    return next;
  }
  const original = feature ? service.export(feature) : fresh();
  let draft = service.parse(original, actor);
  let json = false,
    busy = false;
  const packs = onPack && service.pack;
  const expected = activeCard?.type === 'ability' ? activeCard : undefined;
  const editing = !!(cardId || expected);
  let mode = packs && (startActive || activeCard) ? 'active' : 'passive';
  let batch, collected, otherPassive, skillPassive;
  const canBuild = packs && !editing;
  const sample = canBuild && starterPack.ruleset === packs.ruleset ? starterPack : null;
  let validFile;
  const label = () =>
    requiresApproval ? '加入审批草稿' : editing ? '保存修改' : mode === 'pack' ? '一键导入' : '添加到角色';
  const targets = service.targets(actor);
  dialog.innerHTML = `<section class="rc-body">
    <div class="rc-row">
      <h2>${editing ? '编辑' : '新建'}规则卡</h2>
      <div class="rc-tabs"><button data-act="form" aria-pressed="true">表单</button><button data-act="json" aria-pressed="false">JSON</button></div>
      <button data-act="close" aria-label="关闭规则卡">取消</button>
    </div>
    <div data-part="layer" class="rc-mode rc-layer" hidden>
      <button data-act="catalog">内置动作</button><button data-act="builtin" ${packs?.builtIn ? '' : 'hidden'}>专长与背景</button>
        <button data-act="custom">自定义技能</button><button data-act="rules">其他被动</button>
    </div>
    <div data-part="mode" class="rc-mode" ${!packs || editing ? 'hidden' : ''}>
      <button data-act="active">主动释放</button><button data-act="passive">被动生效</button>
    </div>
    <div data-part="builtin" class="rc-stack" hidden>
      <div class="rc-pair">
        <label>资源类型<select name="group"><option value="feat">专长</option><option value="trait">背景特性与缺陷</option></select></label>
        <label>筛选<input name="findRule" type="search" placeholder="名称或效果" autocomplete="off"></label>
      </div>
      <label>内置被动<select name="ruleRef"></select></label>
      <label hidden><span data-part="choiceLabel"></span><select name="binding"></select></label>
      <label class="rc-row rc-bound-toggle"><input type="checkbox" name="enableRef"> 启用这项规则</label>
    </div>
    <div data-part="active" class="rc-stack" hidden></div>
    <div data-part="form" class="rc-stack">
      <div class="rc-pair">
        <label>卡片名称<input name="name" maxlength="36" autocomplete="off"></label>
        <label>来源<select name="source">${select(Object.entries(service.sources))}</select></label>
      </div>
      <div class="rc-row">
        <label class="rc-trigger">触发条件<select name="when">${select(Object.entries(service.conditions))}</select></label>
        <label class="rc-toggle"><input name="enabled" type="checkbox">启用</label>
      </div>
      <label data-part="equipment" hidden>随装备生效<select name="itemId"></select></label>
    <div class="rc-row"><strong>影响的属性</strong><button data-act="add">＋ 添加一条</button></div>
      <div data-part="changes" class="rc-panel rc-stack"></div>
      <button data-act="grant" hidden>用此被动创建主动技能</button>
    </div>
    <div data-part="code" class="rc-stack" hidden>
      <textarea name="json" maxlength="${CARD_FILE_BYTES}" spellcheck="false" aria-label="规则卡 JSON"></textarea>
      <div class="rc-row"><span class="rc-small">仅接受规则数据。导入后先预览，保存后生效。</span><button data-act="restore">还原有效内容</button></div>
    </div>
    <div data-part="scenario" class="rc-pair" hidden>
      <label>预览情境<select name="scenario"><option value="melee">近战攻击</option><option value="ranged">远程攻击</option><option value="fear">恐惧豁免</option><option value="none">无触发条件</option></select></label>
      <label>距离（尺）<input type="number" name="feet" value="30" min="0" max="9999"></label>
    </div>
    <div class="rc-row rc-build" data-part="builder" hidden>
      <button data-act="collect">＋ 加入清单</button>
      <button data-act="more">＋ 继续选卡</button>
      <button data-act="back"></button>
      <button data-act="sample">载入示例卡包</button>
    </div>
    <div class="rc-preview" data-part="preview" aria-live="polite"></div>
    <div role="alert" hidden></div>
    <div class="rc-small" data-part="hint" role="status"></div>
    <div class="rc-row rc-footer">
      <button data-act="save">${label()}</button>
      <button data-act="copy">复制 JSON</button><button data-act="export">导出</button>
      <button data-act="import">导入</button><input type="file" name="upload" accept=".json,application/json" hidden>
    </div>
  </section>`;
  const el = (selector) => dialog.querySelector(selector);
  const part = (key) => el(`[data-part="${key}"]`);
  const field = (key) => el(`[name="${key}"]`);
  const btn = (key) => el(`[data-act="${key}"]`);
  const hint = (msg) => {
    part('hint').textContent = msg;
  };
  const active =
    packs &&
    createActiveCardForm(part('active'), packs.active, actor, {
      original: expected,
      onChange: (msg) => {
        refresh();
        if (msg) hint(msg);
      },
    });
  let builtIn, bindingKey;
  function showReference(card, reset = true) {
    builtIn ||= packs.builtIn.catalog();
    const row = builtIn.find((r) => r.ref === card?.ref);
    if (row) {
      field('group').value = row.category;
      field('findRule').value = '';
    }
    const ref = field('ruleRef');
    const query = field('findRule').value.trim();
    const group = field('group').value;
    ref.innerHTML = select(
      builtIn.filter((r) => r.category === group && (r.name + r.hint).includes(query)).map((r) => [r.ref, r.name]),
      card?.ref || ref.value
    );
    const current = builtIn.find((r) => r.ref === ref.value);
    const binding = field('binding');
    const choice = current && packs.builtIn.choice(actor, current.ref);
    bindingKey = choice?.key;
    binding.parentElement.hidden = !choice;
    if (choice) {
      part('choiceLabel').textContent = choice.label;
      binding.innerHTML = select(
        [['', '稍后指定，相关效果暂停'], ...choice.options],
        card?.[bindingKey] || (reset ? '' : binding.value)
      );
    }
    if (reset) field('enableRef').checked = card?.enabled ?? current?.enabled ?? false;
  }
  function currentReference() {
    const ref = field('ruleRef').value;
    if (!ref) throw new Error('没有符合条件的资源，请修改筛选词');
    return {
      mode: 'passive',
      ref,
      enabled: field('enableRef').checked,
      ...(bindingKey && field('binding').value && { [bindingKey]: field('binding').value }),
    };
  }
  const bonuses = service.bonuses;
  function rows() {
    part('changes').innerHTML = draft.changes
      .map(
        (m, i) => `<div class="rc-change" data-row="${i}">
      <label>影响属性<select data-k="target">${select(targets, m.target)}</select></label>
      <label>数值<input data-k="value" type="number" step="1" min="${service.isProtectionTarget(m.target) ? 0 : -99}"
        max="99" value="${Number.isFinite(m.value) ? m.value : ''}"></label>
      <label>加值类型<select data-k="bonusType" ${service.isProtectionTarget(m.target) ? 'disabled' : ''}>${select(bonuses(m.target), m.bonusType)}</select></label>
      ${draft.changes.length > 1 ? `<button data-act="delete" aria-label="移除第 ${i + 1} 条">×</button>` : ''}
    </div>`
      )
      .join('');
    btn('add').disabled = draft.changes.length >= 6;
  }
  function equipmentOptions() {
    part('equipment').hidden = draft.source !== 'item';
    if (part('equipment').hidden) return;
    const items = new Map(
      (actor.system.inventory || []).map((x) => [x.id, x.name + (x.equipped ? ' · 已穿戴' : '')])
    );
    if (draft.itemId && !items.has(draft.itemId)) items.set(draft.itemId, '找不到物品 · ' + draft.itemId);
    field('itemId').innerHTML = select([['', '不绑定物品，手动启用'], ...items], draft.itemId || '');
  }
  function showForm() {
    equipmentOptions();
    for (const key of ['source', 'name', 'when']) field(key).value = draft[key];
    field('enabled').checked = draft.enabled;
    rows();
  }
  function setScenario() {
    field('scenario').value = draft.when === 'pointBlank' ? 'ranged' : draft.when === 'always' ? 'none' : draft.when;
    field('feet').value = '30';
  }
  function showError(message) {
    el('[role="alert"]').textContent = message;
    el('[role="alert"]').hidden = !message;
    for (const key of ['save', 'copy', 'export', 'collect', 'more']) btn(key).disabled = !!message || busy;
    part('preview').hidden = !!message;
  }
  function builder() {
    const full = mode === 'pack' && !collected;
    part('builder').hidden = !canBuild || (json && !collected);
    btn('collect').hidden = full;
    btn('collect').textContent = mode === 'pack' ? '合并到清单' : '＋ 加入清单';
    btn('more').hidden = !full;
    btn('back').hidden = !collected;
    btn('back').textContent = '返回清单（' + (collected?.cards.length || 0) + '）';
    btn('sample').hidden = !sample || !!collected || full;
    btn('save').hidden = !!collected;
  }
  function showBatch(file) {
    batch = file;
    collected = undefined;
    mode = 'pack';
    view(false);
    dialog.scrollTop = 0;
  }
  function addNext(file) {
    collected = file;
    batch = undefined;
    mode = 'active';
    active.startNext();
    draft = service.parse(fresh(file.cards), actor);
    setScenario();
    view(false);
    dialog.scrollTop = 0;
  }
  function adopt(input) {
    const file = readCardFile(input);
    const data = packs && file?.version !== 1 ? packs.parse(file, actor) : null;
    const single = data?.cards.length === 1 && data.cards[0];
    const next = !data
      ? 'passive'
      : single?.mode === 'passive' && single.ref
        ? 'builtin'
        : single
          ? single.mode
          : 'pack';
    if (editing && next !== mode) throw new Error('编辑时不能切换卡片种类，请从新建入口导入另一种规则卡');
    if (next === 'passive') {
      const { mode: ignored, ...body } = single || {};
      const card = service.parse(single ? { version: 1, ruleset: packs.ruleset, ...body } : file, actor);
      const changed = card.when !== draft.when;
      draft = card;
      if (changed) setScenario();
    } else if (next === 'active') active.show(single);
    else if (next === 'builtin') showReference(single);
    else batch = data;
    mode = next;
  }
  function currentFile() {
    if (!packs) return draft;
    if (mode === 'pack') return batch;
    if (mode === 'builtin') return packs.wrap([currentReference()]);
    return packs.wrap([mode === 'active' ? active.get() : packs.asPassive(draft)]);
  }
  function packPreview() {
    const trial = packs.preview(actor, currentFile(), { expected, effects });
    const lines = trial.rows.map(
      (row, i) => `<div class="rc-item">
      <div class="rc-row"><b>${esc(row.name)}</b><span>${esc(disposition[row.disposition])} · ${esc(automationLabels[row.automation] || modes[row.mode])}</span>
        ${mode === 'pack' && !json ? `<button data-act="omit" data-index="${i}" aria-label="移出第 ${i + 1} 张">移出</button>` : ''}</div>
      <span>${esc(row.detail)}</span>
      ${row.notes.map((note) => `<span class="rc-note">${esc(note)}</span>`).join('')}
    </div>`
    );
    part('scenario').hidden = true;
    part('preview').innerHTML =
      `<strong>${esc(actor.name)} · ${trial.changed} 张变更${trial.skipped ? ' · 跳过 ' + trial.skipped + ' 张相同卡片' : ''}</strong>
      <div class="rc-items">${lines.join('')}</div>`;
    hint(
      collected
        ? '加入清单后一起预览和导入。返回清单可放弃当前选择。'
        : !trial.changed
          ? '角色已拥有相同配置，不会重复添加。'
          : mode === 'pack'
            ? '确认后整包写入。主动卡出现在「动作与法术」，被动卡出现在职业与专长。'
            : mode === 'builtin'
              ? '导入后可在「职业与专长」修改选择或开关。请按角色的先决条件选取。'
              : '保存后在「动作与法术」使用。这里只配置卡片，不掷骰，也不扣除资源。'
    );
    showError('');
    btn('save').disabled = !trial.changed || busy;
    validFile = trial.pack;
    return trial;
  }
  function refresh() {
    try {
      if (json) adopt(field('json').value);
      builder();
      btn('save').textContent = label();
      if (mode !== 'passive') return packPreview();
      const card = service.parse(draft, actor);
      part('scenario').hidden = card.when === 'always';
      const situation = part('scenario').hidden ? 'none' : field('scenario').value;
      const feet = field('feet');
      feet.parentElement.hidden = situation !== 'ranged';
      if (situation === 'ranged' && (!feet.value || !feet.checkValidity()))
        throw new Error('预览距离须在 0 至 9999 尺之间');
      const preview = service.preview(actor, card, {
        cardId,
        effects,
        attackType: situation,
        meters: Number(feet.value) * 0.3,
        fear: situation === 'fear',
      });
      const lines = preview.changes.filter((c) => c.target !== 'system.combat.attack');
      part('preview').innerHTML = `<strong>${esc(actor.name)} · ${esc(preview.state)}</strong>
        <div class="rc-totals">${lines.map((c) => `<span>${esc(c.label)}　${esc(c.before)} → <b>${esc(c.after)}</b></span>`).join('')}</div>
        <span class="rc-small">${esc(service.describe(card, actor))}</span>`;
      const notes = [
        ...new Set(
          preview.coverage.map((row) => `${row.label}取「${row.winner}」的 ${row.value}，「${row.ignored}」不叠加。`)
        ),
      ];
      if (card.when !== 'always') notes.push('情境仅影响预览，实际战斗按攻击方式、距离或豁免条件判断。');
      if (card.changes.some((c) => service.isProtectionTarget(c.target))) notes.push('同种抗力或减伤采用最高值。');
      if (card.itemId) notes.push('穿戴且数量大于零时自动生效，卸下、耗尽或移除后暂停。');
      else if (['item', 'skill'].includes(card.source))
        notes.push('来源为分类标签，使用启用开关控制被动。不会消耗物品或技能。');
      if (!notes.length) notes.push('保存到当前角色。相同类型的正加值通常只取最高值。');
      hint(notes.join(' '));
      showError('');
      validFile = packs ? packs.wrap([packs.asPassive(card)]) : card;
      return card;
    } catch (err) {
      showError(err.message);
      hint('');
      // A valid pack may conflict with this actor. Keep the list editable
      // without letting an earlier successful preview be saved.
      if (!json && mode === 'pack') {
        part('preview').hidden = false;
        part('preview').innerHTML =
          `<strong>移出冲突项后重新预览</strong><div class="rc-items">` +
          batch.cards
            .map(
              (c, i) => `<div class="rc-item"><div class="rc-row"><b>${i + 1} · ${esc(c.name || c.ref)}</b>
            <button data-act="omit" data-index="${i}" aria-label="移出第 ${i + 1} 张">移出</button></div></div>`
            )
            .join('') +
          '</div>';
      }
      return null;
    }
  }
  function activatePassive(custom) {
    if (custom === (draft.source === 'skill')) return;
    if (custom) {
      otherPassive = draft;
      draft = skillPassive || { ...service.parse(fresh(collected?.cards), actor), source: 'skill' };
    } else {
      skillPassive = draft;
      draft = otherPassive || service.parse(fresh(collected?.cards), actor);
    }
    setScenario();
  }
  function showLayers() {
    const custom =
      mode === 'passive' ? draft.source === 'skill' : mode === 'active' && active?.get()?.type === 'ability';
    const layer = custom ? 'custom' : mode === 'active' ? 'catalog' : mode === 'builtin' ? 'builtin' : 'rules';
    part('layer').hidden = !packs || editing || json || mode === 'pack';
    part('mode').hidden = part('layer').hidden || !custom;
    btn('grant').hidden = !packs || editing || !custom || mode !== 'passive';
    field('source').parentElement.hidden = !!packs && custom && !editing;
    for (const key of ['catalog', 'builtin', 'custom', 'rules'])
      btn(key).setAttribute('aria-pressed', String(layer === key));
    for (const key of ['active', 'passive']) btn(key).setAttribute('aria-pressed', String(mode === key));
  }
  function view(useJson) {
    json = useJson;
    part('form').hidden = json || mode !== 'passive';
    part('active').hidden = json || mode !== 'active';
    part('builtin').hidden = json || mode !== 'builtin';
    showLayers();
    btn('form').textContent = mode === 'pack' ? '清单' : '表单';
    part('code').hidden = !json;
    btn('form').setAttribute('aria-pressed', String(!json));
    btn('json').setAttribute('aria-pressed', String(json));
    if (json) field('json').value = pretty(validFile || currentFile());
    else if (mode === 'passive') showForm();
    else if (mode === 'active') active.show();
    refresh();
  }
  dialog.addEventListener('input', (event) => {
    const input = event.target;
    if (input.name === 'upload' || input.dataset.ac) return;
    if (mode === 'builtin' && ['ruleRef', 'findRule', 'group'].includes(input.name)) showReference();
    if (['source', 'name', 'when'].includes(input.name)) draft[input.name] = input.value;
    if (input.name === 'source') {
      if (draft.source !== 'item') delete draft.itemId;
      showLayers();
      equipmentOptions();
    }
    if (input.name === 'itemId') {
      if (input.value) draft.itemId = input.value;
      else delete draft.itemId;
    }
    if (input.name === 'when') {
      setScenario();
    }
    if (input.name === 'enabled') draft.enabled = input.checked;
    if (input.dataset.k) {
      const row = draft.changes[Number(input.closest('[data-row]').dataset.row)];
      row[input.dataset.k] = input.dataset.k === 'value' ? input.valueAsNumber : input.value;
      if (input.dataset.k === 'target') {
        if (!bonuses(row.target).some(([k]) => k === row.bonusType)) row.bonusType = 'untyped';
        rows();
      }
    }
    refresh();
  });
  field('upload').onchange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy) return;
    busy = true;
    showError('');
    try {
      if (file.size > CARD_FILE_BYTES) throw new Error('文件超过 1 MB，请拆分卡包');
      const content = await file.text();
      busy = false;
      adopt(content);
      setScenario();
      view(false);
      if (editing && !btn('save').disabled) hint('已载入预览，保存将替换正在编辑的卡片。');
    } catch (err) {
      busy = false;
      showError('导入失败 · ' + err.message);
      hint('没有写入角色。请重新选择文件，或修改当前草稿后重试。');
    }
  };
  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-act]');
    if (!button || busy) return;
    const act = button.dataset.act;
    if (act === 'close') return dialog.close();
    if (act === 'back' && collected) return showBatch(collected);
    if (act === 'sample' && sample && !collected) return showBatch(sample);
    if (act === 'omit' && mode === 'pack' && !json) {
      const keep = batch.cards.filter((_, i) => i !== Number(button.dataset.index));
      if (keep.length) {
        batch = packs.wrap(keep);
        return refresh();
      }
      if (collected) return showBatch(collected);
      batch = undefined;
      mode = 'active';
      active.startNext();
      view(false);
      return hint('已清空清单。角色尚未改动。');
    }
    if (act === 'grant' && canBuild && mode === 'passive') {
      try {
        active.grant(service.parse(draft, actor));
      } catch (error) {
        return showError(error.message);
      }
      mode = 'active';
      return view(false);
    }
    if (act === 'builtin' && canBuild && packs.builtIn) {
      if (mode !== 'builtin') showReference();
      mode = 'builtin';
      return view(false);
    }
    if (['catalog', 'custom', 'rules', 'active', 'passive'].includes(act) && canBuild) {
      if (act === 'custom' && btn('custom').getAttribute('aria-pressed') === 'true') return;
      mode = act === 'rules' || act === 'passive' ? 'passive' : 'active';
      if (mode === 'active') active.selectLayer(act !== 'catalog');
      else activatePassive(act !== 'rules');
      return view(false);
    }
    if (act === 'import') return field('upload').click();
    if (act === 'restore') return view(true);
    if (act === 'add' || act === 'delete') {
      if (act === 'delete') draft.changes.splice(Number(button.closest('[data-row]').dataset.row), 1);
      else draft.changes.push(service.nextChange(draft.when));
      rows();
      return refresh();
    }
    const card = refresh();
    if (!card) {
      if (act === 'json' && !json && mode === 'pack') {
        validFile = batch;
        view(true);
      }
      return;
    }
    if (mode === 'passive') draft = card;
    if (act === 'form' || act === 'json') return view(act === 'json');
    if (act === 'more' && canBuild && mode === 'pack' && !collected) return addNext(validFile);
    if (act === 'collect' && canBuild) {
      try {
        const all = [...(collected?.cards || []), ...validFile.cards];
        const unique = [...new Map(all.map((c) => [JSON.stringify(c), c])).values()];
        const result = packs.preview(actor, packs.wrap(unique), { effects });
        showBatch(result.pack);
        if (unique.length < all.length) hint('重复选择的相同卡片已合并。');
      } catch (error) {
        hint(error.message);
      }
      return;
    }
    if (act === 'save' && !collected) {
      busy = true;
      btn('save').disabled = true;
      try {
        const ok =
          mode === 'passive'
            ? await onSave(card, cardId, original)
            : await onPack(packs.operation(card.pack, { expected }), card);
        if (ok) {
          dialog.close();
          return;
        }
        hint('未能保存，请检查权限和角色是否已发生变化。');
      } catch (error) {
        hint(error.message);
      } finally {
        busy = false;
        btn('save').disabled = false;
      }
    } else if (act === 'copy') {
      try {
        await navigator.clipboard.writeText(pretty(validFile));
        hint('已复制 JSON');
      } catch {
        view(true);
        field('json').select();
        hint('已选中 JSON，请按 Ctrl+C 复制。');
      }
    } else if (act === 'export') {
      download(doc, (packs?.ruleset || draft.ruleset) + '-card.json', validFile);
    }
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  doc.body.append(dialog);
  setScenario();
  if (mode === 'active') active.show(activeCard);
  view(false);
  dialog.showModal();
  if (mode === 'passive') field('name').select();
  return dialog;
}
