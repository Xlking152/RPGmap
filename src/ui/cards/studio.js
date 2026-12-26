import { escapeHtml as esc } from '../html.js';
import { downloadCardPack } from './download.js';
import { openCardJson, readCardVolumes, reviewLegacy } from './exchange.js';
import { passivePreview } from './passive-preview.js';
import { grantedAbility } from '../active-card-form.js';
import { availableTemplates, categoriesFor, openTemplateEditor } from './templates.js';
import { retargetCard } from '../../rule-cards/authoring.js';
import { createTemplateIndex, resolveFieldValues, visibleFields } from '../../rule-cards/templates.js';
import { LIBRARY_KIND, LIBRARY_VERSION, archiveAsText, isLibraryPack, selectDefinitions } from '../../rule-cards/format.js';
import { checkCard, createCardInstanceId, sameData } from '../../rule-cards/data.js';
import { needsCardDependencies } from '../../rule-cards/dependencies.js';
import { cardView, renderCardFace, modal } from './detail.js';
import { button, select, field, moduleFields, setFieldValue, valuesForm } from './fields.js';
import { extensionList } from './inputs.js';

const blankActor = () => ({ system: { features: [], inventory: [], actions: [], skills: [], resources: [] } });
const fresh = templateId => ({ id: createCardInstanceId(), name: '', description: '', templateId });
const tags = value => [...new Set(value.split(/[,，、]/).map(s => s.trim()).filter(Boolean))];
const inputKey = input => input.dataset.field;
const submit = approval => approval ? '加入审批草稿' : '添加到角色';
const fieldKeys = (template, values) => visibleFields(template, values).map(f => f.id).join('|');
function cardFields(card, template, pack) {
  return `${field('名称', 'name', card.name, 'text', '必填')}
    ${field('完整描述', 'description', card.description, 'long', '保留换行，文字卡必填')}
    <div data-values class="rc-pair">${valuesForm(template, card.values)}</div>
    <details class="rc-panel"><summary>来源、分类与补充说明</summary>
      <div class="rc-stack">
        ${field('简介', 'summary', card.summary)}
        <div class="rc-pair">${field('来源', 'source', card.source)}${field('图标编号', 'icon', card.icon)}</div>
        <div class="rc-pair">${field('标签（顿号分隔）', 'tags', card.tags?.join('、'))}${pack.categories?.length ? select('分类', 'category', categoriesFor(pack).map(([id,text]) => [id,id ? text : '沿用模板分类']),card.category) : field('分类编号', 'category', card.category)}</div>
        ${field('使用条件（文字提示）', 'requirements', card.requirements)}
        ${field('规则原文', 'rules', card.rules, 'long')}
        ${field('使用说明', 'instructions', card.instructions, 'long')}
      </div>
    </details>`;
}

export function openPersonalization({ api, documentNode: doc, ruleset, actor, instanceId, onChange }) {
  const library = ruleset.actor.cardLibrary;
  const { definition, instance, template } = library.get(actor, instanceId);
  let draft = structuredClone(instance.overrides);
  const node = modal(doc, '个性化 · 仅此角色', `<div class="rc-body">
    <section class="rc-stack" data-form></section><div data-error role="alert"></div>
    <div class="rc-row">${button('reset','还原原卡') + button('apply','保存个人设置','primary')}</div></div>`, 'rc-reader', api);
  const form = node.querySelector('[data-form]');
  function render() {
    form.innerHTML = field('个人名称', 'name', draft.name ?? definition.name) +
      field('个人描述', 'description', draft.description ?? definition.description, 'long') +
      '<div data-personal class="rc-stack">' + valuesForm(template, draft.values, resolveFieldValues(template, definition.values)) + '</div>';
  }
  render();
  form.oninput = e => {
    const k = inputKey(e.target);
    if (k.startsWith('value:')) {
      const previous = fieldKeys(template, { ...definition.values, ...draft.values });
      setFieldValue(template, draft.values ||= {}, e.target);
      if (previous !== fieldKeys(template, { ...definition.values, ...draft.values })) {
        form.querySelector('[data-personal]').innerHTML = valuesForm(template, draft.values, resolveFieldValues(template, definition.values));
      }
    }
    else draft[k] = e.target.value;
  };
  node.onclick = async e => {
    if (e.target.dataset.rc === 'reset') { draft = {}; render(); return; }
    if (e.target.dataset.rc !== 'apply') return;
    e.target.disabled = true;
    try {
      if (await onChange(library.change(actor, instanceId, 'customize', draft))) node.close();
    } catch (error) { node.querySelector('[data-error]').textContent = error.message; }
    finally { e.target.disabled = false; }
  };
  return node;
}

export function openCardStudio(options) {
  const { api, ruleset, actor, documentNode: doc, onPack, requiresApproval } = options;
  const library = ruleset.actor.cardLibrary;
  const owner = actor || blankActor();
  let pack = { kind: LIBRARY_KIND, version: LIBRARY_VERSION, ruleset: library.ruleset,
    ...(ruleset.ui?.layout && {compatibility:{ rulesetVersion:ruleset.version }}),
    packId: 'pack-' + createCardInstanceId().slice(5), revision: '1', templates: [], cards: [] };
  let draft, template, readModules, editing, pendingFile, valid, choicesKey = '', bindings, busy = false;
  let initial, savedPack = structuredClone(pack), moduleEdited = false;
  const dialog = modal(doc, '制作规则卡', `<div class="rc-layout">
    <nav class="rc-stack">
      <div class="rc-stack" data-tools>${options.isGm ? button('templates','模板与分类','primary') : ''}</div>
      <input data-open-file type="file" multiple accept=".json,application/json" hidden>
      <div class="rc-actions">${button('open','打开卡包') + button('json','JSON')}</div>
      ${button('new','＋ 新建卡片')}
      <div class="rc-stack" data-pack></div>
      <div class="rc-stack" data-list></div>
      ${button('omit','从当前包移出此卡')}
      ${button('export','导出整包')}
      ${options.onPreview ? button('preview','预览导入当前包') : ''}
    </nav>
    <div class="rc-stack" data-config>
      <div data-template></div>
      <div class="rc-stack" data-form></div>
      <section class="rc-stack" data-modules></section>
      ${button('grant','用此被动另建主动技能')}
      <details class="rc-panel" data-identity></details>
    </div>
    <aside class="rc-stack">
      <div data-view aria-live="polite"></div>
      <div data-bindings class="rc-stack"></div>
      <div data-scenario class="rc-stack" hidden></div>
      <div data-error role="alert" hidden></div>
      <div data-status role="status"></div>
      ${button('archive','放弃执行配置，仅作文字说明')}
      <div class="rc-actions">${button('keep','保存到当前包') + button('download','导出此卡') +
        (onPack ? button('apply',submit(requiresApproval),'primary') : '')}</div>
    </aside>
  </div>`, 'rc-studio', api);
  const el = k => dialog.querySelector('[data-' + k + ']');
  const control = k => dialog.querySelector('[data-rc="' + k + '"]');
  const error = text => { el('error').textContent = text || ''; el('error').hidden = !text; };
  const status = text => { el('status').textContent = text || ''; };
  const cardId = () => pack.cards.findIndex(c => c.id === draft.id);
  const scenario = actor && ruleset.actor.ruleCards ? passivePreview(el('scenario'),ruleset.actor.ruleCards,actor,options.effects) : null;

  function list() {
    el('pack').innerHTML = field('卡包名称','title',pack.title) + field('来源包编号', 'packId', pack.packId) + field('版本', 'revision', pack.revision) +
      '<details class="rc-panel"><summary>卡包说明与兼容要求</summary><div class="rc-stack">' +
      field('卡包说明','packDescription',pack.description,'long') +
      field('规则版本（依赖资源或扩展时必填）','rulesetVersion',pack.compatibility?.rulesetVersion,'text',ruleset.version) +
      field('所需模块（顿号分隔）','requiredModules',pack.compatibility?.modules?.join('、'),'text',library.modules.join('、')) +
      field('规则包资源编号（顿号分隔）','requiredResources',pack.compatibility?.resources?.join('、'),'text',
        Object.keys(ruleset.metadata?.resources || {}).slice(0,3).join('、')) +
      field('扩展依赖（包号@版本）','requiredExtensions',extensionList(pack.compatibility?.extensions),'text','base@1、extra@2') +
      '</div></details>';
    el('list').innerHTML = `<b>包内卡片 · ${pack.cards.length}</b>` + pack.cards.map((c, i) =>
      `<button type="button" data-index="${i}" aria-pressed="${editing === i}">${esc(c.name)}</button>`).join('');
    control('export').disabled = !pack.cards.length;
    control('omit').hidden = editing < 0;
    if (options.onPreview) control('preview').disabled = !pack.cards.length;
  }

  function setBindings(single) {
    const key = JSON.stringify([draft.modules?.passive?.ref, draft.modules?.passive?.source, draft.modules?.spell?.ref, draft.modules?.active?.cost?.resourceId, draft.id]);
    if (choicesKey === key) return;
    bindings = {};
    choicesKey = key;
    const choices = actor ? library.choices(actor, single, draft.id) : [];
    el('bindings').innerHTML = choices.map(c => {
      if (c.default) bindings[c.key] = c.default;
      return select(c.label + '（仅此角色）', 'bind:' + c.key,
        [['', c.options.length ? '请选择' : '角色缺少可选项'], ...c.options], c.default);
    }).join('');
  }

  function refresh() {
    error('');
    status('');
    valid = null;
    let canLearn = false;
    control('grant').hidden = true;
    try {
      if (template.modules.length) draft.modules = readModules();
      const one = library.parse(selectDefinitions({ ...pack, cards: [draft] }, [draft.id]), owner);
      setBindings(one);
      const view = cardView({ ...options, pack: one, card: one.cards[0], bindings });
      el('view').innerHTML = renderCardFace(view,ruleset);
      const part = draft.modules?.passive;
      control('grant').hidden = !part?.changes || part.source === 'item';
      scenario?.(part?.changes ? {version:1,ruleset:ruleset.id,...part,name:draft.name,enabled:true,
        ...(bindings.itemId && {itemId:bindings.itemId})} : null);
      valid = one;
      if (onPack) {
        const result = library.preview(actor, one, { selections: [{ bindings }] });
        canLearn = Boolean(result.changed);
        status(canLearn ? result.rows[0].detail : '角色已持有这张卡');
      }
    } catch (err) {
      if (!valid) {
        scenario?.(null);
        el('view').innerHTML = '<p class="rc-tip">填好名称和必要字段后，这里会显示玩家看到的卡面。</p>';
      }
      error(err.message);
    }
    for (const key of ['keep','download']) control(key).disabled = !valid;
    control('export').disabled = !pack.cards.length && !valid;
    if (options.onPreview) control('preview').disabled = control('export').disabled;
    if (onPack) {
      control('apply').textContent = requiresApproval ? submit(true) : (template.labels.learn || '学习') + ' · ' + actor.name;
      control('apply').disabled = !canLearn;
    }
  }

  function configure(reset = false) {
    const index = createTemplateIndex(pack.templates);
    template = index.resolve(draft.templateId);
    el('template').innerHTML = select('卡片模板', 'templateId', availableTemplates(index,library).map(t => [t.id, t.name]), draft.templateId);
    el('form').innerHTML = cardFields(draft, template, pack);
    el('identity').innerHTML = '<summary>卡片编号</summary>' + field('稳定编号', 'id', draft.id) +
      (draft.originalText ? `<details><summary>保留的文字配置</summary><pre>${esc(draft.originalText)}</pre></details>` : '');
    if (editing >= 0 || draft.originalText) el('identity').querySelector('input').readOnly = true;
    if (draft.originalText) el('template').querySelector('select').disabled = true;
    readModules = moduleFields(el('modules'), ruleset, owner, template.modules, draft.modules, refresh);
    if (reset) { choicesKey = ''; el('bindings').replaceChildren(); }
    refresh();
  }
  function start(index = -1, templateId = 'text') {
    editing = index;
    if (index < 0 && !availableTemplates(createTemplateIndex(pack.templates),library).some(t=>t.id===templateId)) templateId='text';
    draft = index < 0 ? fresh(templateId) : structuredClone(pack.cards[index]);
    list();
    configure(true);
    initial = structuredClone(draft);
    moduleEdited = false;
  }
  function saveCard(card) {
    checkCard(editing >= 0 || cardId() === -1, '卡片编号已存在，请从左侧选择原卡修改');
    const next = structuredClone(pack);
    const index = editing >= 0 ? editing : next.cards.length;
    next.cards[index] = structuredClone(card);
    pack = library.collection(next, owner);
    editing = index;
  }
  function collect() {
    checkCard(valid, '请先修正卡片');
    saveCard(draft);
    initial = structuredClone(draft);
    moduleEdited = false;
    list();
    status('已保存至当前包，可继续制卡或导出文件');
  }
  const dirty = () => (moduleEdited && !valid) || !sameData(initial,draft);
  const canSwitch = () => !dirty() || doc.defaultView.confirm('切换会丢弃当前卡片尚未保存的内容。继续？');
  const canLeave = () => !busy && ((!dirty() && sameData(pack,savedPack)) ||
    doc.defaultView.confirm('当前工作区还有未导出的修改。确定放弃并关闭？'));
  dialog.querySelector('[data-rc-close]').onclick = () => { if (canLeave()) dialog.close(); };
  dialog.oncancel = e => { if (!canLeave()) e.preventDefault(); };
  function adopt(input, fromJson = false) {
    const imported = library.collection(input, owner);
    if (!isLibraryPack(imported)) {
      checkCard(onPack, '旧版卡包请从角色卡或合集库导入');
      if (initial && !canLeave()) return false;
      reviewLegacy(doc,{api,library,actor,file:imported,approval:requiresApproval,stage:requiresApproval,commit:async plan=>{
        if (await onPack(plan.operation,plan)) dialog.close();
        else return false;
      }});
      return;
    }
    // The JSON pane displays one card with its dependency closure. Reading
    // its edits back must not replace the other cards, categories or templates.
    if (fromJson && valid && imported.cards.length === 1 && imported.cards[0].id === draft.id &&
        sameData({...valid,cards:[]},{...imported,cards:[]})) {
      saveCard(imported.cards[0]);
      start(editing);
      status('已更新当前卡片，包内其他内容保留');
      return;
    }
    if (initial && (dirty() || !sameData(pack,savedPack) || fromJson && pack.cards.length) &&
        !doc.defaultView.confirm('打开卡包将替换当前工作区，请确认已另行导出。继续？')) return false;
    pack = imported;
    if (!fromJson) savedPack = structuredClone(pack);
    pendingFile = null;
    control('archive').hidden = true;
    start(0);
  }
  dialog.addEventListener('input', e => {
    const input = e.target, k = inputKey(input);
    // Module editors can replace their input subtree before this event bubbles.
    if (e.composedPath().includes(el('modules'))) { moduleEdited = true; return; }
    if (!k) return;
    if (k === 'templateId') {
      const next = createTemplateIndex(pack.templates).resolve(input.value);
      const { card, removed } = retargetCard(draft, template, next);
      if (removed.length && (editing >= 0 || dirty()) &&
          !doc.defaultView.confirm('新模板会移除以下功能或字段，是否继续？\n' + removed.join('、'))) {
        input.value = draft.templateId;
        return;
      }
      draft = card;
      configure(true);
      return;
    }
    if (k.startsWith('bind:')) {
      if (input.value) bindings[k.slice(5)] = input.value;
      else delete bindings[k.slice(5)];
    } else if (k.startsWith('value:')) {
      const previous = fieldKeys(template, draft.values);
      setFieldValue(template, draft.values ||= {}, input);
      if (previous !== fieldKeys(template, draft.values)) el('values').innerHTML = valuesForm(template, draft.values);
    }
    else if (k === 'packId' || k === 'revision') pack[k] = input.value.trim();
    else if (k === 'title' || k === 'packDescription') {
      const key = k === 'title' ? 'title' : 'description';
      if (input.value) pack[key] = input.value;
      else delete pack[key];
    } else if (['rulesetVersion','requiredModules','requiredResources','requiredExtensions'].includes(k)) {
      const key = {requiredModules:'modules',requiredResources:'resources',requiredExtensions:'extensions'}[k] || k;
      const compatibility = pack.compatibility ||= {};
      if (!input.value.trim()) delete compatibility[key];
      else if (key === 'rulesetVersion') compatibility[key] = input.value.trim();
      else if (key === 'extensions') compatibility.extensions = tags(input.value).map(value => {
        const at = value.indexOf('@');
        return at < 0 ? {packId:value,revision:''} :
          {packId:value.slice(0,at).trim(),revision:value.slice(at+1).trim()};
      });
      else compatibility[key] = tags(input.value);
      if (!Object.keys(compatibility).length) delete pack.compatibility;
    }
    else if (k === 'tags') draft.tags = tags(input.value);
    else if (input.value || ['id','name','description'].includes(k)) draft[k] = input.value;
    else delete draft[k];
    refresh();
  });
  el('open-file').onchange = async e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    pendingFile = null;
    control('archive').hidden = true;
    try {
      const text = await readCardVolumes(files,library,owner);
      if (!dialog.open) return;
      try { await adopt(text); }
      catch (err) {
        try {
          pendingFile = library.parse(archiveAsText(text, library.ruleset), owner);
          control('archive').hidden = false;
        } catch { /* The original validation error is more useful. */ }
        throw err;
      }
    } catch (err) { error(err.message); }
  };
  dialog.addEventListener('click', async e => {
    if (busy) return;
    if (e.target.dataset.index !== undefined) { if (canSwitch()) start(Number(e.target.dataset.index)); return; }
    const cmd = e.target.dataset.rc;
    if (!cmd) return;
    try {
      if (cmd === 'templates' && options.isGm) {
        if (draft.name && (editing < 0 || !sameData(draft, pack.cards[editing]))) collect();
        openTemplateEditor({ api, ruleset, documentNode:doc, pack, library, actor:owner, selected:draft.templateId,
          localKey:options.localTemplates ? 'rpgmap.card-templates.v1.' + ruleset.id +
            (ruleset.ui?.layout || ruleset.metadata?.packageFingerprint ? '@' + ruleset.version : '') : null,
          onCommit(next) {
            pack = next;
            if (!createTemplateIndex(pack.templates).list().some(t => t.id === draft.templateId)) start();
            else { list(); configure(true); }
          },
          onCreate:id => { if (canSwitch()) start(-1,id); },
        });
      }
      else if (cmd === 'open') el('open-file').click();
      else if (cmd === 'json') openCardJson(doc,valid || (pack.cards.length ? pack : null),text=>adopt(text,true),api);
      else if (cmd === 'omit' && editing >= 0 && doc.defaultView.confirm('将当前卡移出制作清单？已学习的角色不受影响。')) {
        pack.cards.splice(editing,1);
        start(pack.cards.length ? Math.min(editing,pack.cards.length-1) : -1);
      }
      else if (cmd === 'grant' && valid) {
        const active = grantedAbility(ruleset.actor.ruleCards.pack.active,{...draft.modules.passive,name:draft.name});
        const {name,description} = draft;
        collect();
        editing = -1;
        draft = {...fresh('active'),name,description,modules:{active}};
        initial = fresh('active');
        list();
        configure(true);
      }
      else if (cmd === 'archive' && pendingFile) adopt(pendingFile);
      else if (cmd === 'new' && canSwitch()) start();
      else if (cmd === 'keep') collect();
      else if (cmd === 'download') downloadCardPack(valid, doc, undefined, api);
      else if (cmd === 'export' || cmd === 'preview' && options.onPreview) {
        if (dirty() || editing < 0 && draft.name) collect();
        const output = library.collection(pack, owner);
        if (cmd === 'preview') {
          busy = true;
          if (await options.onPreview(output) !== false) dialog.close();
        } else {
          downloadCardPack(output, doc, () => { savedPack = output; }, api);
        }
      } else if (cmd === 'apply' && onPack) {
        if (pack.cards.some((_,i)=>i !== editing) && !sameData(pack,savedPack) &&
          !doc.defaultView.confirm('只学习当前卡并关闭制卡页，其他未导出的卡片将丢失。继续？')) return;
        busy = true;
        e.target.disabled = true;
        const result = library.preview(actor, valid, { selections: [{ bindings }] });
        if (result.changed && needsCardDependencies(valid)) {
          const draft = valid;
          const { checkLearning } = await import('./browser.js');
          await checkLearning(api,doc,ruleset,[draft]);
          checkCard(dialog.open && valid === draft,'卡片已变化，请重新预览');
        }
        if (result.changed && await onPack(result.operation, result)) dialog.close();
      }
    } catch (err) { error(err.message); }
    finally { if (busy) { busy = false; e.target.disabled = false; } }
  });
  control('archive').hidden = true;
  if (options.pack) adopt(options.pack);
  else start(-1, options.startTemplate || 'text');
  return dialog;
}
