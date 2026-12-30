// On a disposable GM world only. Drive the same file picker, all-object
// review and single confirmation that a GM sees after an editor revision.
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {waitFor} from './p8-chrome.mjs';

const history=b=>b.invoke(a=>{
  const s=a.world.getActiveScene();
  return {map:s.mapPackage,revision:a.multiplayer.getStatus().revision,
    entries:s.mapDesign?.history.map(({id,number,ids,undo,receipt})=>({id,number,ids,undo,receipt})) || []};
});

export async function syncCityLoft(b,{projectFile,out,beds,stair,undo,prefix=''}) {
  const label=undo?'撤回':'同步';
  const before=await history(b);
  const dir=prefix+(undo?'undo':'adopt');
  // In an unedited P8 world the stone stair and its bed are two changes
  // in the same building. The review must list them independently.
  const ids=stair?[...beds,stair]:beds;
  const count=ids.length;
  assert.ok(count && new Set(ids).size===count);
  try {
    await b.hit('[data-scene-create-menu] summary');
    await b.hit('[data-scene-design]');
    await waitFor(()=>b.evaluate('document.querySelector(\'.design-review [aria-label="修正来源"]\')?.options.length'),'load design choices');
    await b.invoke((_,undo)=>{
      const select=(label,value)=>{
        const el=document.querySelector('.design-review select[aria-label="'+label+'"]');
        el.value=value;
        if (el.value!==value) throw Error('Unknown option '+value);
        el.dispatchEvent(new Event('change',{bubbles:true}));
      };
      select('修正来源',undo?'undo:'+undo:'file');
      if(!undo)select('同步范围','all');
    },undo);
    if (!undo) {
      await b.send('DOM.enable');
      const {root}=await b.send('DOM.getDocument');
      const {nodeId}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:'.design-review input[type=file]'});
      await b.send('DOM.setFileInputFiles',{nodeId,files:[resolve(projectFile)]});
    }
    await b.button(undo?'预览撤回':'预览修正');
    const preview=await waitFor(()=>b.invoke(()=>{
      const root=document.querySelector('.design-review');
      const status=root?.querySelector('.preview-summary').textContent;
      if(!status?.includes('将更新'))return;
      const boxes=[...root.querySelectorAll('.environment-items input[type=checkbox]')];
      return {status,ids:boxes.map(x=>x.value).sort(),all:boxes.every(x=>x.checked&&!x.disabled)};
    }),'review '+dir,60000);
    assert.ok(preview.all);
    assert.ok(preview.status.startsWith('将更新 '+beds.length+' 栋 · '+count+' 组，暂缓 0 组。'),preview.status);
    assert.deepEqual(preview.ids,[...ids].sort());
    // A shared building starts with a separate "整栋选择" toggle.
    await b.hit('.design-review .environment-items button[title^="定位"]');
    assert.equal(await b.evaluate('document.querySelector(".design-review .preview-summary").textContent'),preview.status);
    await b.screen(join(out,dir+'-preview.png'));
    await b.button('确认'+label);
    await waitFor(()=>b.invoke((_,n)=>document.querySelector('.rpg-dialog-msg')?.textContent.includes(' '+n+' 个物件'),count),'confirm object count');
    await b.hit('[data-dialog-confirm]');
    await waitFor(()=>b.invoke((a,v)=>a?.mapPackage?.version && a.mapPackage.version!==v,before.map.version),'reload design',60000);
    await b.restartHost();
    const after=await history(b);
    const last=after.entries.at(-1);
    assert.deepEqual(after.entries.slice(0,-1),before.entries);
    assert.equal(after.entries.length,before.entries.length+1);
    assert.deepEqual([...last.ids].sort(),preview.ids);
    assert.equal(last.undo,undo);
    assert.equal(after.revision,before.revision+1);
    assert.equal(last.receipt?.after.version,after.map.version);
    assert.equal(last.receipt?.revision,after.revision);
    assert.deepEqual([last.receipt.objects,last.receipt.buildings],[count,beds.length]);
    assert.ok(last.receipt.backupId);
    assert.deepEqual(b.issues,[]);
    return {preview,...last.receipt,...(undo&&{undo})};
  } catch(error) {
    await b.screen(join(out,dir+'-failed.png'));
    console.error(b.issues,await b.evaluate('document.querySelector(".design-review")?.innerText.slice(0,280)'));
    throw error;
  }
}
