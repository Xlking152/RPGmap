import assert from 'node:assert/strict';

// Runs inside the signed-in battle-deck room. Each world has its own actor
// and is reopened by the caller before checking the persisted action.
export async function editHealthAction(infinite) {
  const query = selector => document.querySelector(selector);
  const api = query('#app').rpgMapApp;
  const system = () => api.world.get().actors.find(a=>a.id==='hero').system;
  const health = JSON.stringify(system().runtime.health);
  const check = (ok, message) => { if (!ok) throw Error('Health editor: '+message); };
  const wait = async (read, name) => {
    const until = performance.now()+6000;
    do {
      const result = read();
      if (result) return result;
      await new Promise(resolve=>setTimeout(resolve,30));
    } while (performance.now()<until);
    const error = query('[data-editor-error]:not([hidden])') || query('dialog[open] [role=alert]');
    const invalid = query('[data-action-editor-form] :invalid');
    throw Error('Health editor timeout: '+name+' '+(error?.textContent ||
      (invalid && invalid.name+' '+invalid.validationMessage) || 'pending '+api.multiplayer.getStatus().pendingOperationCount));
  };
  const click = async selector => (await wait(()=>query(selector+':not(:disabled)'),selector)).click();
  const fill = (selector, value) => {
    const el=query(selector);
    el.value=value;
    check(el.value===value, selector+' does not support '+value);
    for (const event of ['input','change']) el.dispatchEvent(new Event(event,{bubbles:true}));
  };
  const sheet = '.entity-sheet[data-token-id="tok-hero"] ';
  await api.entities.openToken('tok-hero','overview');
  const panel = await wait(()=>query(sheet+'[data-health-panel]'),'health panel');
  check(Boolean(panel.querySelector('[data-health-mode]'))===infinite,'wrong health mode choices');
  check((infinite ? /冲击 B/ : /非致命伤害/).test(panel.textContent),'native damage missing');
  check(!(infinite ? /非致命|临时 HP/ : /伤势槽|冲击 B|严重 L|恶性 A|B\/L\/A/).test(panel.textContent),'foreign labels');
  const id='health-probe', get=()=>system().actions?.find(a=>a.id===id);
  check(!query(sheet+'[data-hero-hp-mode]') && !query(sheet+'[data-sheet-hp-set]'),'duplicated HP controls');
  await click(sheet+'[data-sheet-tab=actions]');
  await click(sheet+'.jr-menu summary');
  await click(sheet+'[data-sheet-show-health]');
  await wait(()=>query(sheet+'[data-health-panel]:focus'),'health shortcut');
  check(!query(sheet+'.jr-menu[open]') && document.querySelectorAll(sheet+'[data-health-panel]').length===1,'duplicate health panel');
  await click(sheet+'[data-sheet-tab=actions]');
  await click(sheet+'[data-actor-action-btn=import-json]');
  await wait(()=>query('dialog[open] [data-action-json]'),'JSON input');
  fill('[data-action-json]','{');
  await click('dialog[open] [data-act=save]');
  await wait(()=>query('dialog[open] [role=alert]')?.textContent,'retry');
  check(!get(),'failed import changed actor');
  fill('[data-action-json]', JSON.stringify({id,name:'震荡打击',category:'attack',targeting:{mode:'single'},
    check:{kind:'attack',attackType:'melee'},effects:{
      damage:[{formula:'1d6',woundType:'B',damageType:'钝击'}],healing:{formula:'1',woundType:'L'},
      conditionalEffects:[{label:'冲锋',whenTargetHasStatus:['charge'],extraDamage:[{formula:'1d4',woundType:'L'}]}],
    }}));
  await click('dialog[open] [data-act=save]');
  await wait(()=>!query('[data-action-json]') && get(),'actor import');
  const original=JSON.stringify(get());
  const editor='[data-action-editor-form] ';
  const fields=['[data-damage-kind]','[data-conditional-kind]','[name=healingKind]'].map(s=>editor+s);
  for (const commit of [false,true]) {
    await click(sheet+'[data-actor-action-btn=edit][data-action-id="'+id+'"]');
    const form=await wait(()=>query(editor),'edit action');
    check(!form.querySelector('[data-editor-preset-select]'),'retired picker');
    check(fields.map(s=>query(s).value).join()===(infinite?'B,L,L':'nonlethal,lethal,hp'),'native selections');
    if (!infinite) check(!/冲击 B|严重 L|恶性 A|B\/L\/A/.test(form.textContent),'foreign damage options');
    fields.forEach((s,i)=>fill(s,(infinite?['A','B','A']:['lethal','nonlethal','nonlethal'])[i]));
    await click(editor+(commit?'button[type=submit]':'[data-action-modal-close]'));
    await wait(()=>!query(editor),commit?'save and close':'cancel and close');
    if (!commit) check(JSON.stringify(get())===original,'cancel changed the actor');
  }
  await wait(()=>get()?.effects?.damage[0].woundType===(infinite?'A':'L'),'save');
  check(JSON.stringify(system().runtime.health)===health,'editing an action applied its effects');
  if (!infinite) {
    // Leave a draft open across an edit from another signed-in socket.
    await click(sheet+'[data-actor-action-btn=edit][data-action-id="'+id+'"]');
    await wait(()=>query(editor),'second edit');
    fill(editor+'[name=name]','本地草稿');
    window.checkStaleActionDraft = async () => {
      await wait(()=>get()?.name==='主持人修订','remote action');
      await click(editor+'button[type=submit]');
      await wait(()=>query(editor+'[data-editor-error]:not([hidden])')?.textContent.includes('已变化') ||
        !query(editor),'changed action warning');
      check(query(editor+'[name=name]')?.value==='本地草稿','lost draft after concurrent edit');
      check(get().name==='主持人修订','overwrote the GM action');
      await click(editor+'[data-action-modal-close]');
      await click(sheet+'[data-sheet-action=close]');
      return true;
    };
  } else await click(sheet+'[data-sheet-action=close]');
  return true;
}

export function checkSavedHealthAction(system,infinite) {
  const matches=system.actions.filter(a=>a.id==='health-probe');
  assert.equal(matches.length,1);
  const {damage,conditionalEffects,healing}=matches[0].effects;
  assert.deepEqual([damage[0].woundType,conditionalEffects[0].extraDamage[0].woundType,healing.woundType],
    infinite?['A','B','A']:['L','B','B']);
}
