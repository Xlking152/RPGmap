import { escapeHtml as esc } from '../html.js';
import { renderIconBadge } from '../icon-badge.js';
import { download } from './download.js';
import { createTemplateIndex, restoreTemplateValue, visibleFields } from '../../rule-cards/templates.js';
import { importTemplates, templateFile, validateWorkspace } from '../../rule-cards/authoring.js';
import { categoryIndex } from '../../rule-cards/directories.js';
import { CARD_FILE_BYTES, checkCard, checkId, createCardInstanceId, sameData } from '../../rule-cards/data.js';
import { modal, renderCardFace } from './detail.js';
import { button, field, select } from './fields.js';

const modules = { active: '主动', passive: '被动', check: '检定', spell: '法术' };
const types = { text: '文本', number: '数字', select: '选择', boolean: '开关' };
const blockNames = { description: '完整描述', fields: '自定义字段', mechanics: '条件与结算', rules: '原文与说明', source: '来源' };
const labels = { use: '使用按钮', learn: '学习按钮', description: '描述', requirements: '使用条件',
  resource: '消耗', range: '范围', target: '目标', effect: '效果', source: '来源' };
const icons = ['sword','swords','shield','bow-arrow','wand','flame','scroll','book-open','footprints','feather','heart','eye','wind','star','gem','zap'];
const control = (label, key, value) => `<label class="rc-toggle"><input data-field="${key}" type="checkbox"${value ? ' checked' : ''}>${esc(label)}</label>`;
const simpleId = kind => kind + '-' + createCardInstanceId().slice(5,13);
const asValue = (type, input) => type === 'boolean' ? input.value === 'true' : type === 'number' ? input.valueAsNumber : input.value;
const firstValue = f => f.default ?? (f.type === 'select' ? f.options[0] : f.type === 'number' ? 0 : f.type === 'boolean' ? false : '');
function valueField(label, key, f, value, optional) {
  const choices = f.type === 'boolean' ? [['true','是'],['false','否']] : f.type === 'select' ? f.options.map(o => [o,o]) : null;
  return choices ? select(label,key,optional ? [['','沿用父级'],...choices] : choices,value)
    : field(label,key,value,f.type);
}

export function availableTemplates(index, library) {
  return index.list().filter(template=>template.modules.every(key=>library.modules.includes(key)));
}

export function categoriesFor(pack) {
  const index = categoryIndex(pack.categories);
  return [['','未指定分类'], ...(pack.categories || []).map(c => [c.id, index.label(c.id)])];
}

function moveRow(group, id, html, i, length) {
  return `<div class="rc-order" data-group="${group}" data-key="${esc(id)}" draggable="true">
    <div class="rc-grip"><span title="拖动排序">⠿</span>
      <button type="button" data-rc="up" aria-label="上移" ${i ? '' : 'disabled'}>↑</button>
      <button type="button" data-rc="down" aria-label="下移" ${i < length-1 ? '' : 'disabled'}>↓</button>
    </div><div>${html}</div></div>`;
}

function renderFields(template, parent, raw) {
  return template.fields.map((f,i,all) => {
    const inherited = parent?.fields.find(p => p.id === f.id);
    const local = raw.fields?.find(item => item.id === f.id);
    const when = f.visibleWhen;
    const controller = when && all.find(item => item.id === when.field);
    const other = all.filter(item => item !== f).map(item => [item.id,item.label]);
    return moveRow('order', f.id, `<details data-fid="${esc(f.id)}">
      <summary>${esc(f.label)} · ${types[f.type]}<small> ${inherited ? local ? '已覆盖' : '继承' : '自定义'}${f.hidden ? ' · 隐藏' : ''}</small></summary>
      <div class="rc-stack"><small>编号 ${esc(f.id)}</small>
        ${field('字段名称','label',f.label)}
        ${f.type === 'select' ? field('可选项（顿号分隔）','options',f.options.join('、')) : ''}
        ${valueField('默认值','default',f,f.default,true)}
        <div class="rc-actions">${control('必填','required',f.required)}${control('隐藏','hidden',f.hidden)}</div>
        ${select('显示条件','condition',[['','始终显示'],...other],when?.field)}
        ${controller ? valueField('等于','equals',controller,when.equals,false) : ''}
        ${inherited ? button('restore-field','还原父级字段') : button('remove-field','移除字段')}
      </div></details>`, i, all.length);
  }).join('');
}

function preview(template, ancestry, ruleset) {
  const fields = visibleFields(template).map(f => {
    const v = f.default;
    return [f.label, v === undefined ? (f.required ? '制卡时必填' : '制卡时填写') :
      typeof v === 'boolean' ? (v ? '是' : '否') : String(v)];
  });
  const active = template.modules.some(k => k === 'active' || k === 'spell');
  return renderCardFace({
    template, type:template.name, name:'技能名称', icon:template.icon, mode:template.modules.length ? 'assisted' : 'manual',
    tags:template.modules.map(k => modules[k]), fields, source:ancestry,
    available:'模板示意，实际结算方式由所选效果决定', description:'这里显示完整描述。',
    resource:active && '制卡时选择资源和用量' || undefined, effect:template.modules.length ? '由技能配置决定' : undefined,
    instructions:'使用说明与裁定提示',
  },ruleset) + `<div class="rc-actions rc-demo"><button disabled>${esc(template.labels.learn)}</button>
    ${active ? `<button disabled>${esc(template.labels.use)}</button>` : ''}</div>`;
}

function editCategories(doc, pack, apply, api) {
  let work = structuredClone(pack);
  work.categories ||= [];
  const node = modal(doc,'管理分类',`<div class="rc-body"><div data-list class="rc-stack"></div>
    <div data-form class="rc-stack"></div><div role="alert" data-error></div>
    <div class="rc-row">${button('new','＋ 分类') + button('remove','删除') + button('save','保存分类','primary')}</div>
    </div>`,'rc-reader',api);
  const find = k => node.querySelector('[data-' + k + ']');
  let current = -1;
  function render(i = -1) {
    current = i;
    const row = work.categories[i] || {id:simpleId('group')};
    const choices = categoriesFor(work);
    find('list').innerHTML = choices.slice(1).map(([,label],j) =>
      `<button data-index="${j}" aria-pressed="${i === j}">${esc(label)}</button>`).join('');
    find('form').innerHTML = field('分类名称','name',row.name) + field('分类编号','id',row.id) +
      field('图标编号','icon',row.icon) +
      select('上级分类','parent',choices.filter(([id]) => id !== row.id),row.parent);
    find('form').querySelector('[data-field=id]').readOnly = i >= 0;
    node.querySelector('[data-rc=remove]').disabled = i < 0;
    find('error').textContent = '';
  }
  node.onclick = e => {
    if (e.target.dataset.index !== undefined) return render(Number(e.target.dataset.index));
    const cmd = e.target.dataset.rc;
    if (cmd === 'new') return render();
    if (cmd !== 'save' && cmd !== 'remove') return;
    try {
      const next = structuredClone(work);
      if (cmd === 'remove') next.categories.splice(current,1);
      else {
        const get = k => find('form').querySelector('[data-field=' + k + ']').value.trim();
        const row = { ...next.categories[current], name:get('name'), id:get('id'), parent:get('parent') };
        if (!row.parent) delete row.parent;
        if (get('icon')) row.icon = get('icon');
        else delete row.icon;
        next.categories[current < 0 ? next.categories.length : current] = row;
      }
      categoryIndex(next.categories,next.templates,next.cards);
      apply(next);
      work = next;
      render(cmd === 'remove' ? -1 : current < 0 ? next.categories.length - 1 : current);
    } catch (err) { find('error').textContent = err.message; }
  };
  render();
  return node;
}

export function openTemplateEditor({ api, ruleset, documentNode:doc, pack, library, actor, selected, onCommit, onCreate, localKey }) {
  let work = structuredClone(pack);
  const byPath = new Map();
  for (const [id,path] of Object.entries(ruleset?.metadata?.resources || {})) {
    if (/\.(png|webp|jpe?g|gif|svg)$/i.test(path) && !byPath.has(path)) byPath.set(path,id);
    if (byPath.size===48) break;
  }
  const images = [...byPath.values()];
  let source, original, raw, parent, resolved, editable, drag;
  const node = modal(doc,'模板与分类',`<div class="rc-layout">
    <nav class="rc-stack">
      ${button('new','＋ 新建模板') + button('categories','管理分类')}
      <div class="rc-stack" data-tree></div>
      <input type="file" data-upload accept=".json,application/json" hidden>
      ${button('import','导入模板') + button('export','导出当前模板及依赖') + button('all','导出全部模板和分类')}
      ${localKey ? button('store','另存本机模板') + button('restore','读取本机模板') : ''}
    </nav>
    <section class="rc-stack">
      <div class="rc-actions">${button('derive','派生子模板') + button('copy','复制为独立模板') + button('remove','删除模板')}</div>
      <div data-path class="rc-tip"></div>
      <fieldset data-edit class="rc-stack"></fieldset>
    </section>
    <aside class="rc-stack">
      <div data-view></div><div data-error role="alert" hidden></div>
      <div data-status role="status"></div><div class="rc-actions">
        ${button('save','保存模板','primary') + button('create','用此模板制卡') + button('reset','撤销本次修改')}
      </div>
    </aside>
  </div>`,'rc-studio rc-templates',api);
  const find = key => node.querySelector('[data-' + key + ']');
  const btn = key => node.querySelector('[data-rc="' + key + '"]');
  const config = find('edit');
  const status = text => { find('status').textContent = text || ''; };
  const error = text => { find('error').textContent = text || ''; find('error').hidden = !text; };
  const lookup = () => createTemplateIndex(work.templates);
  const context = () => {
    const list = [...work.templates];
    if (editable) {
      const i = source ? list.findIndex(t => t.id === source) : list.length;
      list[i] = raw;
    }
    const all = createTemplateIndex(list);
    const tpl = all.resolve(raw.id);
    const path = [];
    for (let id = raw.id; id; id = list.find(t => t.id === id)?.extends || (id === 'base' ? '' : id === 'spell' ? 'active' : 'base')) {
      path.unshift(all.resolve(id).name);
    }
    return { tpl, list, path:path.join(' → '), parent:raw.id === 'base' ? null : all.resolve(raw.extends || 'base') };
  };
  function refresh() {
    error(''); status('');
    try {
      const result = context();
      resolved = result.tpl;
      parent = result.parent;
      find('view').innerHTML = preview(resolved,result.path,ruleset);
      find('path').textContent = result.path + (editable ? '' : ' · 内置模板只读');
      btn('save').disabled = !editable;
      btn('create').disabled = false;
      return true;
    } catch (err) {
      error(err.message);
      btn('save').disabled = btn('create').disabled = true;
      find('view').innerHTML = '<p class="rc-tip">请先修正模板设置。</p>';
      return false;
    }
  }
  function render(openField, openSection) {
    if (!refresh()) return;
    const ids = availableTemplates(lookup(),library);
    find('tree').innerHTML = ids.map(item => `<button type="button" data-pick="${esc(item.id)}" aria-pressed="${item.id === source}">${esc(item.name)}</button>`).join('');
    const parents = ids.filter(item => item.id !== raw.id).map(item => [item.id,item.name]);
    const reset = (key, text = '还原父级') => `<button type="button" data-inherit="${key}">${text}</button>`;
    btn('remove').disabled = !editable || !source;
    config.disabled = !editable;
    config.innerHTML = `<div class="rc-pair">${field('模板名称','name',resolved.name)}${field('版本','revision',resolved.revision)}</div>
      ${field('模板编号','id',raw.id)}
      ${parent ? select('父模板','extends',parents,raw.extends || 'base') : ''}
      ${select('默认分类','category',categoriesFor(work),resolved.category)}
      <div class="rc-actions">${reset('name','还原名称') + reset('category','还原分类')}</div>
      <section class="rc-panel rc-stack"><div class="rc-row"><b>功能模块</b>${reset('modules')}</div>
        <div class="rc-actions">${library.modules.map(k => control(modules[k],'module:' + k,resolved.modules.includes(k))).join('')}</div>
      </section>
      <details class="rc-panel" data-section="appearance"><summary>图标与按钮文字</summary>
        <div class="rc-stack">
          ${field('图标编号','icon',resolved.icon)}
          <div class="rc-actions">${[...new Set([...images,...icons])].map(id => `<button type="button" title="${esc(id)}" data-icon="${esc(id)}">${renderIconBadge({ icon:id },{ size:24,ruleset })}</button>`).join('')}${reset('icon')}</div>
          ${Object.entries(labels).map(([k,text]) => `<div class="rc-label">${field(text,'label:' + k,resolved.labels[k]) + reset('labels:' + k)}</div>`).join('')}
        </div>
      </details>
      <div class="rc-row"><b>字段</b>${reset('order','还原顺序')}</div>
      <div data-order class="rc-stack">${renderFields(resolved,parent,raw)}</div>
      <div class="rc-panel rc-stack">
        <div class="rc-pair">${field('新字段名称','newName','') + select('类型','newType',Object.entries(types),'text')}</div>
        ${field('新字段编号','newId',simpleId('field'))}
        ${button('add','＋ 添加字段')}
      </div>
      <details class="rc-panel" data-section="blocks"><summary>区块顺序</summary>
        <div class="rc-stack">${resolved.blocks.map((k,i,a) => moveRow('blocks',k,blockNames[k],i,a.length)).join('')}
        ${reset('blocks','还原区块顺序')}</div>
      </details>`;
    config.querySelector('[data-field=id]').readOnly = Boolean(source);
    for (const d of config.querySelectorAll('details')) {
      if ((openField && d.dataset.fid === openField) || (openSection && d.dataset.section === openSection)) d.open = true;
    }
  }
  function load(id, draft) {
    const stored = work.templates.find(t => t.id === id);
    editable = Boolean(draft || stored);
    source = id;
    original = structuredClone(draft || stored || { id, ...(id === 'spell' && {extends:'active'}) });
    raw = structuredClone(original);
    render();
  }
  function commit(next) {
    const accepted = validateWorkspace(next,library,actor);
    onCommit(accepted);
    work = accepted;
  }
  function save() {
    if (!editable) return;
    const { list } = context();
    commit({ ...work, templates:list });
    load(raw.id);
    status('模板已保存到当前包');
  }
  const dirty = () => editable && (!source || !sameData(raw,original));
  const switchOk = () => !dirty() || doc.defaultView.confirm('当前模板的未保存修改将丢失。继续？');
  node.querySelector('[data-rc-close]').onclick = () => { if (switchOk()) node.close(); };
  node.oncancel = e => { if (!switchOk()) e.preventDefault(); };
  function reorder(group, id, before) {
    const keys = group === 'blocks' ? [...resolved.blocks] : resolved.fields.map(f => f.id);
    const index = keys.indexOf(id);
    if (index < 0 || before < 0 || before >= keys.length) return;
    keys.splice(index,1);
    keys.splice(before,0,id);
    raw[group] = keys;
    render('',group);
  }
  config.ondragstart = event => {
    const row = event.target.closest('[data-group]');
    if (editable && row) {
      drag = { ...row.dataset };
      event.dataTransfer?.setData('text/plain',drag.key);
    } else event.preventDefault();
  };
  config.ondragend = () => { drag = null; };
  config.ondragover = event => { if (drag && event.target.closest('[data-group]')?.dataset.group === drag.group) event.preventDefault(); };
  config.ondrop = event => {
    event.preventDefault();
    const row = event.target.closest('[data-group]');
    if (drag && row?.dataset.group === drag.group) reorder(drag.group,drag.key,[...row.parentElement.children].indexOf(row));
    drag = null;
  };
  function updateField(id, key, input) {
    const f = resolved.fields.find(field => field.id === id);
    raw.fields ||= [];
    let patch = raw.fields.find(field => field.id === id);
    if (!patch) raw.fields.push(patch = {id});
    const value = input.value;
    if (key === 'condition') {
      const controller = resolved.fields.find(item => item.id === value);
      patch.visibleWhen = controller ? { field:value, equals:firstValue(controller) } : null;
      return render(id);
    }
    if (key === 'equals') {
      const when = structuredClone(f.visibleWhen);
      when.equals = asValue(resolved.fields.find(item => item.id === when.field).type,input);
      patch.visibleWhen = when;
    } else if (key === 'options') patch.options = value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    else if (key === 'default') {
      if (value === '') delete patch.default;
      else patch.default = asValue(f.type,input);
    } else patch[key] = input.type === 'checkbox' ? input.checked : value;
    refresh();
  }
  config.oninput = event => {
    const node = event.target, key = node.dataset.field;
    if (!key || !editable || key.startsWith('new')) return;
    const fid = node.closest('[data-fid]')?.dataset.fid;
    if (fid) return updateField(fid,key,node);
    if (key.startsWith('label:')) {
      const k = key.slice(6);
      raw.labels ||= {};
      if (node.value) raw.labels[k] = node.value;
      else delete raw.labels[k];
    } else if (key.startsWith('module:')) {
      const k = key.slice(7);
      if (node.checked && ['active','spell'].includes(k)) {
        const other = config.querySelector('[data-field="module:' + (k === 'active' ? 'spell' : 'active') + '"]');
        if (other) other.checked = false;
      }
      raw.modules = [...config.querySelectorAll('[data-field^="module:"]:checked')].map(el => el.dataset.field.slice(7));
    } else if (key === 'extends') {
      raw.extends = node.value;
      render();
      return;
    } else if (!node.value && ['category','icon'].includes(key)) delete raw[key];
    else raw[key] = node.value;
    refresh();
  };
  config.onchange = event => {
    const { field:key } = event.target.dataset;
    const id = event.target.closest('[data-fid]')?.dataset.fid;
    if (id && ['options','label'].includes(key) && !btn('save').disabled) render(id);
  };
  function acceptImport(input) {
    const next = importTemplates(input,work,library,actor);
    commit(next);
    load(work.templates.at(-1)?.id || 'base');
    status('已导入模板和分类，重复项保持原状');
  }
  find('upload').onchange = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      checkCard(file.size <= CARD_FILE_BYTES,'模板文件超过 1 MiB');
      const text = await file.text();
      if (node.open) acceptImport(text);
    } catch (err) { error(err.message); }
  };
  node.onclick = e => {
    const el = e.target.closest('button');
    if (!el || el.disabled) return;
    const {rc:cmd, pick, inherit, icon} = el.dataset;
    const fid = el.closest('[data-fid]')?.dataset.fid;
    try {
      if (pick && switchOk()) load(pick);
      if (inherit) {
        const [section,key] = inherit.split(':');
        raw = restoreTemplateValue(raw,section,key);
        render('',section === 'labels' || section === 'icon' ? 'appearance' : section);
      }
      if (icon) { raw.icon = icon; render('', 'appearance'); }
      if (cmd === 'save') save();
      else if (cmd === 'create') {
        if (dirty()) save();
        onCreate(raw.id);
        node.close();
      } else if (cmd === 'reset') { raw = structuredClone(original); render(); }
      else if (cmd === 'new' && switchOk()) load(null,{ id:simpleId('tpl'), extends:'base', name:'新模板' });
      else if (cmd === 'derive' || cmd === 'copy') {
        if (dirty()) save();
        const copy = cmd === 'copy' ? structuredClone(resolved) : {extends:raw.id};
        load(null,{ ...copy, id:simpleId('tpl'), revision:'1', name:resolved.name + (cmd === 'copy' ? '副本' : '派生') });
      } else if (cmd === 'remove' && editable && source && doc.defaultView.confirm('删除当前包内的模板「' + resolved.name + '」？')) {
        commit({ ...work, templates:work.templates.filter(t => t.id !== source) });
        load('base');
      } else if (cmd === 'categories') {
        editCategories(doc,work,next => { commit(next); render(); },api);
      } else if (cmd === 'import' && switchOk()) find('upload').click();
      else if (cmd === 'export' || cmd === 'all' || cmd === 'store') {
        if (dirty()) save();
        const data = templateFile(work,cmd === 'export' ? [raw.id] : undefined);
        if (cmd === 'store') {
          doc.defaultView.localStorage.setItem(localKey,JSON.stringify(data));
          status('模板和分类已另存至本机当前浏览器');
        } else {
          checkCard(data.templates.length || data.categories?.length,'内置模板已随软件提供，请先派生新模板');
          download(doc,'rule-card-templates.json',data);
        }
      } else if (cmd === 'restore' && switchOk()) {
        const saved = doc.defaultView.localStorage.getItem(localKey);
        checkCard(saved,'尚无本机模板记录');
        acceptImport(saved);
      } else if (cmd === 'add') {
        const get = k => config.querySelector('[data-field="' + k + '"]').value.trim();
        const id = get('newId'), type = get('newType'), label = get('newName');
        checkId(id,'字段编号');
        checkCard(label && !resolved.fields.some(f => f.id === id),'请填写名称并使用不重复的字段编号');
        checkCard(resolved.fields.length < 64 && label.length <= 120,'最多 64 个字段，名称最长 120 字');
        (raw.fields ||= []).push({ id, label, type, ...(type === 'select' && {options:['选项一','选项二']}) });
        render(id);
      } else if (cmd === 'restore-field' || cmd === 'remove-field') {
        if (cmd === 'remove-field') checkCard(!resolved.fields.some(f => f.visibleWhen?.field === fid),'其他字段仍引用此显示条件');
        raw = restoreTemplateValue(raw,'fields',fid);
        if (cmd === 'remove-field' && raw.order) raw.order = raw.order.filter(id => id !== fid);
        render(fid);
      } else if (cmd === 'up' || cmd === 'down') {
        const row = el.closest('[data-group]');
        reorder(row.dataset.group,row.dataset.key,[...row.parentElement.children].indexOf(row) + (cmd === 'up' ? -1 : 1));
      }
    } catch (err) { error(err.message); }
  };
  load(selected || 'base');
  return node;
}
