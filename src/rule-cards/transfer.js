import { checkCard, checkCollectionSize } from './data.js';
import { checkTransferDependencies } from './dependencies.js';
import { mergeDefinitions } from './library.js';
import { selectDefinitions } from './format.js';
import { definitionDiff, expectation, publication } from './revisions.js';
export { expectation };

export const choiceKey = (pack,card) => JSON.stringify([pack.packId,card.id]);

function dependencies(pack) {
  return {packId:pack.packId,revision:pack.revision,title:pack.title,count:pack.cards.length,
    templates:pack.templates?.length || 0, categories:pack.categories?.length || 0};
}

// A preview has no transport, disk or world writes. Its operations must be
// submitted as ONE document transaction or ONE edit request, never in a loop.
export function previewTransfer({library,ruleset,world,packs,target,records = [],actor,visibility = 'gm',options = new Map()}) {
  checkCard(['actor','world','compendium'].includes(target),'请选择有效的导入目标');
  checkCard(target !== 'actor' || actor?.system,'请先选择可编辑的角色');
  const draft = target === 'actor' && structuredClone(actor);
  const operations = [], changes = [], rows = [], sources = [], conflicts = [], missing = [], choices = [];
  // The catalogue may have split a large selection into portable files.
  // Compare each source once, so a replacement never drops later volumes.
  const groups = new Map(), submitted = [];
  for (const input of packs) {
    try {
      const part = library.collection(input);
      checkCard(part.packId,'请选择通用规则卡包');
      const old = groups.get(part.packId);
      groups.set(part.packId,old ? library.collection(mergeDefinitions(old,part)) : part);
    } catch (err) { conflicts.push((input?.packId || '卡包') + ' · ' + err.message); }
  }
  const push = (plan,advance) => {
    if (!plan.changed) return;
    // preview() already simulated the whole operation on a private copy.
    // Only replay when another selection needs that copy's effects.
    if (advance) {
      const result = library.apply(draft,plan.operation);
      checkCard(result.changed,result.message || '角色已变化，请刷新');
    }
    operations.push(plan.operation);
  };
  for (const [position,pack] of [...groups.values()].entries()) {
    const more = position + 1 < groups.size;
    const mark = rows.length;
    try {
      const id = pack.packId;
      const source = dependencies(pack);
      sources.push(source);
      if (!draft) {
        const record = records.find(r => r.source === target && r.pack.packId === id);
        checkCard(!id.startsWith('builtin.') && (target !== 'compendium' ||
          !records.some(r => r.source === 'ruleset' && r.pack.packId === id)),'规则自带的卡包请另存为新编号');
        source.from = record?.pack.revision;
        if (record && target === 'compendium' && visibility !== record.visibility) source.fromVisibility = record.visibility;
        const request = {pack,...(record && {expected:expectation(record)}),...(target === 'compendium' && {visibility})};
        const result = publication(library,record,request,target);
        submitted.push({pack:result.pack,visibility:result.visibility});
        source.retained = result.retained;
        rows.push(...definitionDiff(record?.pack,pack).filter(r=>!result.retained || r.disposition !== 'remove'));
        if (result.changed) changes.push(request);
        continue;
      }
      submitted.push({pack,visibility:'players'});
      const group = draft.system.cardLibrary?.find(g => g.pack.packId === id);
      const previous = group?.pack;
      let incoming = pack;
      if (previous && previous.revision !== pack.revision) {
        source.from = previous.revision;
        const diff = definitionDiff(previous,pack);
        const absent = diff.filter(r => r.disposition === 'remove');
        if (absent.length) {
          missing.push(id + ' · 版本更新需同时选择已持有的 ' + absent.map(r=>r.card.name).join('、'));
          continue;
        }
        const added = diff.filter(r=>!r.previous).map(r=>r.card.id);
        const update = library.update(draft,pack);
        push(update,more || added.length);
        for (const row of diff.filter(r=>r.previous)) {
          const held = update.rows.filter(r=>r.cardId===row.card.id);
          rows.push({...row,disposition:'update',detail:held.map(r=>r.detail).join('\n')});
        }
        if (!added.length) continue;
        incoming = selectDefinitions(pack,added);
      }
      const selections = [];
      let incomplete = false;
      for (const card of incoming.cards) {
        const key = choiceKey(pack,card);
        const chosen = options.get(key) || {};
        const bindings = {};
        const existing = group?.instances.filter(r=>r.cardId===card.id) || [];
        if (card.access) {
          missing.push(card.name + ' · 随职业成长获得，请取消勾选');
          incomplete = true;
        }
        for (const choice of library.bindingFields(draft,card)) {
          const current = chosen[choice.key] ?? (existing.length===1 && existing[0].bindings[choice.key] || choice.default);
          const value = choice.options.some(([v])=>v===current) ? current : '';
          choices.push({...choice,key,field:choice.key,name:card.name,value});
          if (!value) incomplete = true;
          if (!choice.options.length) missing.push(card.name + ' · 缺少可用的' + choice.label);
          if (value) bindings[choice.key] = value;
        }
        selections.push({bindings});
      }
      if (incomplete) continue;
      const plan = library.preview(draft,incoming,{selections});
      for (const [i,row] of plan.rows.entries()) {
        rows.push({...row,card:incoming.cards[i]});
      }
      push(plan,more);
    } catch (error) {
      const messages = /缺少|请选择|找不到/.test(error.message) ? missing : conflicts;
      messages.push(pack.packId + ' · ' + error.message);
      if (target === 'actor') rows.length = mark;
    } finally {
      for (let i = mark; i < rows.length; i++) rows[i].packId = pack.packId;
    }
  }
  try {
    checkTransferDependencies({ruleset,records,target,submitted,world});
  } catch (error) {
    (/缺少/.test(error.message) ? missing : conflicts).push(error.message);
  }
  if (operations.length > 64 || changes.length > 64) conflicts.push('本次超过 64 项操作，请减少来源');
  try { checkCollectionSize({operations,changes}); } catch (error) { conflicts.push(error.message); }
  const ready = !conflicts.length && !missing.length && choices.every(c=>c.value) && Boolean(operations.length || changes.length);
  return {ready,sources,rows,changes:ready ? changes : [],operations:ready ? operations : [],choices,conflicts,missing};
}
