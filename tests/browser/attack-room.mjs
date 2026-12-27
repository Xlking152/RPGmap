import assert from 'node:assert/strict';
import { createCombat } from '../../src/combat/model.js';

// Serialized into the same Chrome page after the existing reconnect check.
// The two bows share an action and ammo label, but have separate quivers.
export async function attackStep({step,infinite,api,check,wait,query,click,input,system}) {
  const modal = 'dialog.ba-dialog[open] ';
  const button = id=>modal+'[data-attack="'+id+'"]';
  const choose = async ()=>{
    await click('[data-ref="primary"] [data-bd-use]');
    await wait(()=>query(button('quick')) && query(button('custom')),'attack choice');
    check(!api.actions.isAiming(),'attack started before choice');
  };
  const weapon = id=>modal+'[data-attack-weapon="item:'+id+'"]';
  const preview = ()=>query(modal+'.ba-preview').innerText;
  const hit = ()=>query(modal+'.ba-hit strong').textContent;
  const receipt = async (mode,name)=>{
    const card = await wait(()=>query('[data-attack-receipt]'),'attack receipt');
    check(card.innerText.includes(mode) && card.innerText.includes(name) && card.innerText.includes('敌兵') &&
      card.innerText.includes('命中检定'),'wrong attack result '+card.innerText);
    check(!/生命值|目标防御|AC|伤害/.test(card.innerText) && !card.querySelector('[data-receipt-undo]'),
      'player saw hidden enemy stats or GM controls');
    await click('[data-receipt-close]');
    await wait(()=>!query('[data-attack-receipt]'),'dismiss receipt');
  };
  if (step==='preview') {
    await click('.entity-sheet [data-sheet-action=close]');
    await click('[data-hud-tab=attack]');
    const initial = JSON.stringify(system());
    await choose();
    await click(button('custom'));
    check(preview().includes('未掷骰'),'missing no-roll preview');
    if (infinite) {
      check(!query('[data-attack-card=powerAttack]') && !query('[data-attack-field=hand]') &&
        /d10/i.test(hit()),'wrong rules for unarmed horror attack');
    } else {
      await click(weapon('sword'));
      const power = modal+'[data-attack-card=powerAttack]';
      const before = hit();
      await click(power);
      check(hit()!==before,'power attack did not recalculate');
      await click(button('back'));
      await click(button('custom'));
      check(query(weapon('bow')+'[aria-pressed=true]') && !query(power),'back retained sword options');
    }
    await click(button('cancel'));
    await choose();
    await click(button('quick'));
    await click('[data-aim-cancel]');
    await wait(()=>query(button('cancel')),'return from targeting');
    await click(button('cancel'));
    check(JSON.stringify(system())===initial && !api.actions.isAiming(),'cancel modified actor or left aim active');
    return;
  }
  if (step==='cost' || step==='cancel-cost') {
    // Both sheets created a custom pool through the bar editor before reconnect.
    const resource=()=>system().runtime.customResources.find(r=>r.name==='内力');
    const {id,current}=resource();
    check(current===4,'temporary modifier initial balance');
    const setResource=value=>{
      const select=query(modal+'[data-attack-resource]');
      select.value=value;
      check(select.value===value,'missing attack resource '+value);
      select.dispatchEvent(new Event('change',{bubbles:true}));
    };
    const amount=n=>input('[data-attack-input=amount]',n);
    const cost=()=>query(modal+'.ba-payment-preview')?.innerText;
    const target=infinite?'tok-dummy':'tok-enemy';
    api.selection.replace(['tok-hero',target]);
    await choose();
    await click(button('custom'));
    check(!query('[data-attack-resource]') && !cost(),'previous temporary payment leaked');
    await click(button('add'));
    const select=query('[data-attack-resource]');
    check(!select.value && !select.querySelector('option[value=hp]') &&
      select.querySelector('option[value=focus]'),'initial payment options');
    const original=query('.ba-damage strong').innerText;
    input('[data-attack-input=damageBonus]',2);
    const boosted=query('.ba-damage strong').innerText;
    check(boosted!==original,'damage preview did not change');
    setResource(id);
    amount(current+1);
    check(query(button('confirm')).disabled && cost()?.includes('还差 1'),'overdraft not blocked');
    const waive='[data-attack-override=noCost]';
    if (infinite) {
      await click('.ba-gm-cost summary');
      await click(waive);
      check(cost()?.includes('免扣') && !query(button('confirm')).disabled,'GM free preview');
      await click(waive);
      check(query(button('confirm')).disabled,'restoring GM fee did not recheck balance');
    } else check(!query(waive),'player could waive payment');
    amount(0);
    check(query(button('confirm')).disabled,'zero charge allowed');
    amount(2);
    check(cost()?.includes('内力') && cost().includes('4 → 2') && resource().current===current,
      'missing payment preview or early debit '+cost());
    if (step==='cancel-cost') {
      setResource('');
      check(!cost() && !query('[data-attack-input=amount]') && query('.ba-damage strong').innerText===boosted,
        'unbinding resource removed damage adjustment or kept amount');
      setResource(id);
      await click(button('remove'));
      check(!cost() && !query('[data-attack-resource]') && query('.ba-damage strong').innerText===original,
        'removed temporary modifier still contributes');
      await click(button('add'));
      input('[data-attack-input=damageBonus]',2);
      setResource(id);
      amount(2);
      await click(button('cancel'));
      check(resource().current===current && !api.actions.isAiming(),'charge on cancellation');
      return;
    }
    return id;
  }
  if (step==='changed') {
    await wait(()=>query(button('confirm'))?.disabled && query('.ba-payment-preview')?.innerText.includes('还差 1'),
      'remote pool change while preview open');
    return;
  }
  if (step==='pay') {
    await wait(()=>query('.ba-payment-preview')?.innerText.includes('4 → 2'),'remote balance restored');
    const confirm=query(button('confirm'));
    check(!confirm.disabled && confirm.innerText.includes('确认攻击'),'cost attack blocked '+query(modal+'.bd-error').innerText);
    confirm.click();
    confirm.click();
    const card=await wait(()=>query('[data-attack-receipt]'),'paid attack receipt');
    check(card.innerText.includes('内力 × 2') && card.querySelector('.ar-cost'),'missing temporary cost '+card.innerText);
    check(infinite || !/生命值|目标防御|AC|伤害/.test(card.innerText),'cost exposed enemy details');
    const id=system().runtime.customResources.find(r=>r.name==='内力').id;
    await wait(()=>query('[data-meter-id="resource:'+id+'"]')?.title.includes('2 / 9'),
      'pending or duplicate temporary debit');
    return;
  }
  if (step==='refund') {
    await wait(()=>system().runtime.customResources.find(r=>r.name==='内力').current===4 &&
      query('[data-attack-receipt]')?.innerText.includes('已撤销'),'live refund and reversal');
    await click('[data-receipt-close]');
    api.selection.replace(['tok-hero']);
    return;
  }
  if (step.startsWith('turn-')) {
    const warning='dialog[data-turn-warning][open] ';
    const arrows=()=>system().inventory.find(item=>item.id==='arrows-bow')?.quantity ?? 0;
    const projected=()=>api.getState().preferences.chatSystem.messages.findLast(row=>row.data?.kind==='turn-receipt')?.data;
    const actions=async(standard,quantity)=>{
      await wait(()=>{
        const slots=[...document.querySelectorAll('.bd-economy [data-action-left]')];
        return slots.map(item=>item.textContent).join()===['标准'+standard,'移动1','迅捷1','直觉1'].join() &&
          arrows()===quantity;
      },'turn action counts and arrows '+standard+' / '+quantity);
      const distance=query('.bd-turn .bd-stride');
      check(distance?.getClientRects().length && /余 [\d.]+ (ft|m)/.test(distance.innerText),'remaining travel not shown');
      const strip=query('.bd-initiative:not([hidden])');
      const feedback=query('.map-status');
      const offset=feedback?.parentElement.getBoundingClientRect().top + parseFloat(getComputedStyle(feedback).top);
      check(strip && offset>=strip.getBoundingClientRect().bottom,'initiative covers map feedback');
    };
    if (step==='turn-end') {
      api.selection.replace(['tok-hero']);
      await wait(()=>!query('.bd-economy') && arrows()===2,'ending combat did not restore exploration');
      return;
    }
    if (step==='turn-undo') {
      await actions(0,1);
      await wait(()=>projected()?.status==='reverted' &&
        query('[data-chat-log] [data-resolution-id="'+projected().resolutionId+'"]')?.textContent.includes('已撤回'),
        'forced attack receipt after GM refund');
      return;
    }
    const repeat=step==='turn-cancel' || step==='turn-force';
    await actions(repeat?0:1,step==='turn-first'?2:1);
    api.selection.replace(['tok-hero','tok-enemy']);
    await choose();
    await click(button('quick'));
    if (repeat) {
      const prompt=await wait(()=>query(warning.trim()),'repeat attack warning');
      check(prompt.innerText.includes('标准动作') && prompt.innerText.includes('强制执行') &&
        document.activeElement===query(warning+'footer [data-bd-cancel]'),'turn warning or default focus');
      check(arrows()===1 && !projected(),'warning alone created a receipt or used ammunition');
      if (step==='turn-cancel') {
        await click(warning+'footer [data-bd-cancel]');
        await wait(()=>!query(warning.trim()) && query(modal+'.ba-shell:not([inert])'),'return from turn warning');
        await click(button('cancel'));
        await actions(0,1);
        check(!query('[data-attack-receipt]') && !projected(),'cancel generated an attack');
        return;
      }
      await click(warning+'footer [data-bd-save]');
      await wait(()=>query('[data-attack-receipt] .ar-red')?.innerText.includes('强制执行'),'forced attack warning on receipt');
    }
    await receipt('快速','猎弓');
    await actions(0,step==='turn-first'?1:0);
    if (step==='turn-force') {
      if (!query('[data-chat-log]')?.getClientRects().length) await click('[data-ui-sidebar=chat]');
      const entry=await wait(()=>projected()?.status==='applied' && projected(),'forced attack projection');
      const selector='[data-chat-log] [data-resolution-id="'+entry.resolutionId+'"]';
      const notice=await wait(()=>query(selector+' .chat-action-meta.rc-over'),'forced attack warning in combat log');
      check(notice.innerText.includes('强制执行') && notice.innerText.includes('标准动作') &&
        !/敌兵|生命值|目标防御|AC|伤害/.test(query(selector).innerText),'private target fields or missing warning');
      return entry.resolutionId;
    }
    check(!query(warning.trim()),'unused standard action prompted an override');
    return;
  }
  if (step==='confirm') {
    await wait(()=>query(button('confirm'))?.innerText.includes('确认攻击'),'preview after target pick');
    check(preview().includes('敌兵') && !/生命值|目标防御|AC/.test(preview()),'wrong projected target '+preview());
    await click(weapon('sword'));
    check(query(button('confirm')).disabled,'melee attack at bow range');
    await click(button('weapons'));
    await click(weapon('reserve'));
    const confirm = query(button('confirm'));
    check(!confirm.disabled,'valid attack blocked '+query(modal+'.bd-error').innerText);
    confirm.click();
    confirm.click();
    await receipt('自定义','备用弓');
    return;
  }
  if (step==='receipt') return receipt('快速','猎弓');
  api.selection.replace(['tok-hero']);
  const target = api.tokens.get('tok-enemy');
  api.map.setView([api.mapPackage.height-target.y,target.x],4,{animate:false});
  await choose();
  await click(button(step));
  if (step==='custom') {
    check(!query(weapon('reserve')),'unexpected visible reserve bow');
    await click(button('weapons'));
    await click(weapon('reserve'));
    check(query(weapon('reserve')+'[aria-pressed=true]') && query(button('weapons')+'[aria-expanded=false]'),
      'selected weapon disappeared on collapse');
    await click(button('add'));
    const before = hit();
    input('[data-attack-input=checkBonus]',3);
    check(hit()!==before,'temporary modifier did not recalculate');
    await click(button('target'));
  }
  await wait(()=>api.actions.isAiming(),'map targeting');
  return wait(()=>{
    const el = query('.rpg-token-v2 [data-token-id="tok-enemy"]');
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = rect.x+rect.width/2, y = rect.y+rect.height/2;
    if (el.contains(document.elementFromPoint(x,y))) return {x,y};
  },'uncovered target portrait');
}

export async function checkAttackRoom({gm,send,evaluate,infinite}) {
  const run = step=>evaluate('window.attackStep('+JSON.stringify(step)+')');
  const reports = async ()=>(await gm.snapshot()).state.preferences.chatSystem.messages
    .filter(m=>m.data?.kind==='action-resolution').map(m=>m.data);
  await run('preview');
  assert.equal((await reports()).length,0,'cancel rolled or submitted an attack');
  if (!infinite) {
    for (const mode of ['custom','quick']) {
      const point = await run(mode);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
      }
      await run(mode==='custom'?'confirm':'receipt');
    }
    const rows = await reports();
    assert.deepEqual(rows.map(r=>r.action.name),['备用弓','猎弓']);
    assert.ok(rows.every(r=>r.status==='applied' && r.targets.length===1 && r.targets[0].tokenId==='tok-enemy'));
    assert.equal(rows[0].targets[0].check.modifier,rows[1].targets[0].check.modifier+3);
    const inventory = (await gm.world()).actors.find(a=>a.id==='hero').system.inventory;
    assert.deepEqual(inventory.filter(i=>i.isPrimary).map(i=>i.id),['bow']);
    for (const id of ['arrows-bow','arrows-reserve']) assert.equal(inventory.find(i=>i.id===id).quantity,2);
  }
  const before=(await reports()).length;
  await run('cancel-cost');
  assert.equal((await reports()).length,before,'cancelled payment rolled dice');
  const resourceId=await run('cost');
  const change=amount=>gm.apply({type:'actor.runtime.perform',payload:{actorId:'hero',
    operation:{type:'resource.customDelta',resourceId,amount}}});
  await change(-3);
  await run('changed');
  await change(3);
  await run('pay');
  const original=await evaluate('({width:innerWidth,height:innerHeight,deviceScaleFactor:devicePixelRatio})');
  try {
    for (const [width,height,deviceScaleFactor] of [[1093,614,1.25],[910,512,1.5]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false});
      const visible=await evaluate(`(async()=>{
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const card=document.querySelector('[data-attack-receipt]');
        const hit=target=>{
          if(!target)return false;
          const rect=target.getBoundingClientRect();
          return rect.width>0 && rect.height>0 && rect.top>=0 && rect.bottom<=innerHeight &&
            target.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
        };
        return ['[data-receipt-close]','.ar-cost'].map(s=>hit(card?.querySelector(s)));
      })()`);
      assert.deepEqual(visible,[true,true],'cost or close button clipped at '+width+'px');
    }
  } finally {
    await send('Emulation.setDeviceMetricsOverride',{...original,mobile:false});
  }
  const paid=await reports();
  assert.equal(paid.length,before+1,'charged twice for a double-click');
  const last=paid.at(-1);
  assert.equal(last.status,'applied');
  assert.equal(last.situationalModifiers.damageBonus,2);
  const consumed=last.resourceConsumed;
  const charge=infinite?consumed:consumed.temporaryCost;
  assert.equal(charge.resourceId,resourceId);
  assert.equal(charge.temporary,true);
  assert.deepEqual([charge.deducted,charge.beforeCurrent,charge.afterCurrent],[2,4,2]);
  const hero=async()=>(await gm.world()).actors.find(a=>a.id==='hero').system;
  const arrows=system=>system.inventory.find(i=>i.id==='arrows-bow').quantity;
  if (!infinite) assert.equal(arrows(await hero()),1,'normal arrow cost was replaced');
  const undone=await gm.submit('action.undo',{resolutionId:last.resolutionId,refundResources:true});
  assert.equal(undone.type,'action.undo.ack');
  await run('refund');
  const restored=await hero();
  assert.equal(restored.runtime.customResources.find(r=>r.id===resourceId).current,4);
  if (!infinite) assert.equal(arrows(restored),2,'arrow cost was not refunded with temporary cost');
  console.log(JSON.stringify({attackRoom:infinite?'infinite-horror':'pf1e',cancelled:true,committed:infinite?1:3,refunded:1}));
  if (!infinite) {
    // The GM drives initiative over its own connection. The browser remains
    // the same invited player, with only a limited view of the enemy.
    const sceneId=(await gm.world()).activeSceneId;
    const combat=createCombat([{actorId:'hero',tokenId:'tok-hero'}]);
    const replace=combat=>gm.apply({type:'combat.replace',payload:{combatSystem:{schemaVersion:2,combat}}});
    const undo=async resolutionId=>{
      const ack=await gm.submit('action.undo',{sceneId,resolutionId,refundResources:true});
      assert.equal(ack.type,'action.undo.ack',ack.message);
    };
    await replace({...combat,state:'active',round:2});
    await run('turn-first');
    const first=(await reports()).at(-1);
    assert.deepEqual(first.turnAction.slots,['standard']);
    assert.equal(first.turnAction.forced,false);
    assert.equal(first.targets[0].tokenId,'tok-enemy');
    await run('turn-cancel');
    assert.equal((await reports()).length,paid.length+1,'cancel spent an action');
    assert.equal(arrows(await hero()),1);
    const forcedId=await run('turn-force');
    const forced=(await reports()).at(-1);
    assert.equal(forced.resolutionId,forcedId);
    assert.equal(forced.status,'applied');
    assert.equal(forced.turnAction.forced,true);
    assert.match(forced.turnAction.warning,/标准动作/);
    const host=(await gm.snapshot()).state.preferences;
    assert.equal(host.combatSystem.combat.combatants[0].actionUsage.standard,2);
    assert.match(host.chatSystem.messages.find(row=>row.data?.resolutionId===forcedId).text,/强制执行/);
    await undo(forcedId);
    await run('turn-undo');
    await gm.apply({type:'combat.advance',payload:{sceneId}});
    await run('turn-next');
    const next=(await reports()).at(-1);
    assert.equal(next.turnAction.round,3);
    assert.equal(next.turnAction.forced,false);
    await undo(next.resolutionId);
    await undo(first.resolutionId);
    await replace(null);
    await run('turn-end');
    assert.equal(arrows(await hero()),2);
    console.log(JSON.stringify({turnBudget:'pf1e',role:'player',gmAdvance:true,cancelled:true,forced:true,refunded:3}));
  }
}
