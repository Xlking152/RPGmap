// Runs on the actual self-contained file, with its network-blocking CSP.
export async function practiceCheck() {
  const q = selector=>document.querySelector(selector);
  function check(ok, label) {
    if (!ok) throw Error(label+' · '+q('#helper').textContent+' · '+q('[data-error]')?.textContent);
  }
  const click = selector=>{
    check(q(selector) && !q(selector).disabled, selector);
    q(selector).click();
  };
  const settle = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const qi = amount => q('#slot').textContent.includes('气 '+amount+'/6');
  const pick = name=>{
    const row = [...document.querySelectorAll('#pile button')].find(b=>b.textContent.includes(name));
    check(row,'Missing '+name);
    row.click();
  };
  const original = q('#count').textContent;
  async function review() {
    click('#martial');
    check(q('.rc-studio [data-view]').textContent.includes('消耗两点气'),'First draft');
    click('.rc-studio [data-rc=preview]');
    await settle();
    return q('.rc-review [data-summary]').textContent;
  }
  check((await review()).includes('新增 6') && qi(6) && q('#count').textContent===original,'Preview mutated practice');
  click('.rc-review [data-rc=confirm]');
  await settle();
  pick('燕子抄水');
  check(!q('#use') && q('#choose').textContent.includes('落点') && qi(6),'Reference card');
  pick('破风斩');
  check(q('#use').textContent==='出招' && q('#choose').textContent.includes('每次 2') && qi(6),'Resource detail');
  click('#use');
  await settle();
  check(qi(4),'Execution failed to charge once');
  check((await review()).includes('跳过 6') && q('.rc-review [data-rc=confirm]').disabled && qi(4),'Repeated batch');
  click('.rc-review [data-rc=back]');
  await settle();
  check(q('.rc-studio[open] [data-index="5"]') && qi(4),'Returning to the draft lost the pack');
  click('.rc-studio [data-rc-close]');
  await settle();
  click('#reset');
  check(qi(6) && original===q('#count').textContent,'Reset');
  const shaken = '[data-owner="dummy"][data-remove="pf1e-shaken"]';
  pick('震慑打击');
  const random = Math.random;
  try {
    Math.random = () => .85;
    for (let i=0; i<24 && !q(shaken); i++) {
      if (i) { click('#reset'); pick('震慑打击'); }
      click('#use');
      await settle();
    }
  } finally { Math.random = random; }
  check(q(shaken),'Failed to inflict enemy debuff');
  click(shaken);
  await settle();
  check(!q(shaken) && q('#history').textContent.includes('GM 已解除 训练假人') && q('#undo').disabled,'GM could not remove enemy debuff');
  click('#reset');
  pick('加速术');
  click('#use');
  await settle();
  const haste = '[data-owner="hero"][data-remove]';
  click(haste);
  await settle();
  check(!q(haste) && q('#history').textContent.includes('GM 已解除 岚'),'Linked character effect');
  click('#reset');
  click('#martial');
  click('.rc-studio [data-rc=apply]');
  await settle();
  check(q('#use').textContent==='出招' && qi(6),'Single card learning');
  window.scrollTo(0,0);
  return {offline:true,batch:6,charged:2,reset:true,single:true,enemyRemoval:true,heroRemoval:true};
}
