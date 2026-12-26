import { escapeHtml as esc } from '../html.js';
import { button, select, cardRequirements } from './inputs.js';
import { modal, cardView, renderCardFace } from './detail.js';
import { previewTransfer } from '../../rule-cards/transfer.js';

const outcomes = {add:'新增',update:'更新',remove:'移除',skip:'跳过'};
const fields = {modules:'规则效果',template:'模板配置',templateId:'所用模板',name:'名称',description:'描述',
  summary:'简介',icon:'图标',tags:'标签',instructions:'使用说明',source:'来源',access:'获得条件',
  category:'分类',values:'扩展字段',requirements:'使用条件',rules:'原文'};

export function openTransfer(doc,{api,ruleset,world,target,records,packs,actor,visibility,label,approval,stage,commit}) {
  const library = ruleset.actor.cardLibrary;
  const options = new Map();
  const byId = new Map(packs.map(pack => [pack.packId,pack]));
  const dialog = modal(doc,'核对导入 · ' + label,`<div class="rc-body rc-stack">
    <div data-summary class="rc-stack"></div>
    <div data-options class="rc-pair"></div>
    <div data-error role="alert" hidden></div>
    <section class="rc-stack" data-results></section>
    <div class="rc-row rc-confirm">${button('back','返回调整清单') +
      button('confirm',stage ? '加入审批草稿' : approval ? '提交 GM 审批' : '确认导入','primary')}</div>
  </div>`,'rc-review',api);
  const find = key => dialog.querySelector('[data-' + key + ']');
  const confirm = dialog.querySelector('[data-rc=confirm]');
  const error = message => { find('error').textContent = message; find('error').hidden = !message; };
  let plan, busy = false;
  function draw() {
    plan = previewTransfer({library,ruleset,world,packs,target,actor,records,visibility,options});
    const {choices,sources,rows,conflicts,missing} = plan;
    const total = Object.entries(outcomes).map(([key,label])=>label + ' ' + rows.filter(r=>r.disposition===key).length);
    total.push('冲突 ' + conflicts.length,'缺失 ' + missing.length,'待选择 ' + choices.filter(c=>!c.value).length);
    const scope = target === 'world' ? '当前世界的所有玩家可见，不会自动学习。' :
      target === 'actor' ? '保留已花费资源、个人设置及原有选择。' :
        visibility === 'players' ? '所有兼容世界的玩家可见，不会自动学习。' : '仅 GM 可见，角色不会自动学习。';
    find('summary').innerHTML = `<div class="rc-panel rc-stack">${sources.map(s=>
      `<div><b>${esc(s.title || s.packId)}</b> · ${esc(s.packId)} · ${s.from ? esc(s.from) + ' → ' : ''}${esc(s.revision)}
      <br>${s.count} 张 · 自定义模板 ${s.templates} · 分类 ${s.categories}
      ${cardRequirements(byId.get(s.packId))}
      ${s.retained ? '<br>本次未选的原有 ' + s.retained + ' 张将保留' : ''}
      ${s.fromVisibility ? '<br><b>' + (s.fromVisibility === 'gm' ? '从仅 GM 可见改为所有兼容世界的玩家可见' :
        '原本公开，将改为仅 GM 可见。已学习的副本保留。') + '</b>' : ''}</div>`).join('')}</div>
      <strong>${total.join(' · ')}</strong><div>${esc(scope)}</div>`;
    find('options').innerHTML = choices.map((c,i)=>select(c.name + ' · ' + c.label,i,
      [['',c.options.length ? '请选择' : '角色缺少可选项'],...c.options],c.value)).join('');
    find('results').innerHTML = rows.map(({packId,card,disposition,detail,notes,fields:changed,previous},i) =>
      `<div class="rc-item"><strong>${outcomes[disposition]} · ${esc(card.name)}</strong>
        <small>${esc(packId)} · ${esc(card.id)}</small>
        ${(detail || notes?.length) ? '<p>' + esc([detail,...(notes || [])].filter(Boolean).join(' · ')) + '</p>' : ''}
        ${changed?.length ? '<details data-diff="' + i + '"><summary>对照' +
          esc(changed.map(f=>fields[f] || f).join('、')) + '</summary><div class="rc-comparison"></div></details>' : ''}
        ${disposition === 'remove' && previous ? '<p>将从此目标的目录中移除。已学习的副本保留。</p>' : ''}</div>`).join('');
    error([...conflicts,...missing].join('\n'));
    confirm.disabled = !plan.ready;
  }
  find('results').addEventListener('toggle', event => {
    const detail = event.target, host = detail.querySelector('.rc-comparison');
    if (!detail.open || !host || host.childElementCount) return;
    const row = plan.rows[Number(detail.dataset.diff)];
    const view = (title,pack,card) => `<section><b>${title}</b>${renderCardFace(cardView({ruleset,pack,card,actor}),ruleset)}</section>`;
    try {
      host.innerHTML = view('原有',row.beforePack,row.previous) +
        view('导入后',row.afterPack,row.card);
    } catch (err) { host.textContent = err.message; }
  },true);
  find('options').oninput = event => {
    if (busy) return;
    const c = plan.choices[Number(event.target.dataset.field)];
    options.set(c.key,{...options.get(c.key),[c.field]:event.target.value});
    draw();
  };
  dialog.querySelector('[data-rc=back]').onclick = () => { if (!busy) dialog.close(); };
  confirm.onclick = async () => {
    if (!plan.ready || busy) return;
    const removed = plan.rows.filter(row=>row.disposition==='remove').length;
    if (removed && !doc.defaultView.confirm('换版会从此目录移除 ' + removed + ' 张旧卡，已学副本保留。确认替换？')) return;
    busy = true;
    for (const el of dialog.querySelectorAll('button,select')) el.disabled = true;
    try { if (await commit(plan) === false) throw Error('导入未完成，请重新核对'); dialog.close(); }
    catch (err) {
      error(err.message);
      for (const el of dialog.querySelectorAll('button,select')) el.disabled = false;
      busy = false;
    }
  };
  dialog.oncancel = e => { if (busy) e.preventDefault(); };
  draw();
  return dialog;
}
