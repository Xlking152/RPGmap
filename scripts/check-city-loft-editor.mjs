// Reproduce the data-only blueprint edit with one real mouse drag and
// one review in the local editor. Save and export through the normal UI.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {waitFor,withLocalGM} from './p8-chrome.mjs';
import {openProject,selectStair,download} from './check-city-stair-editor.mjs';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import loft from '../素材库/百户夹楼.json' with {type:'json'};
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};

const selected=city.instances.find(i=>i.lot===loft.override.lot);
const setValue=(b,label,v)=>b.invoke((_,name,value)=>{
  const field=document.querySelector('.map-editor [aria-label="'+name+'"]');
  field.value=value;
  if (field.value!==value) throw Error('Cannot set '+name);
  field.dispatchEvent(new Event('change',{bubbles:true}));
},label,v);

async function zoomIn(b,locate) {
  for (let i=0;i<18;i++) {
    const position=await locate();
    if (position.scale>=48) return position;
    await b.mouse('mouseWheel',position.x,position.y,{deltaX:0,deltaY:-100});
  }
  throw Error('Could not zoom into bed');
}

async function dragBed(b,out,prefix,id,move) {
  await setValue(b,'吸附','4');
  const getBed=()=>b.invoke((_,id)=>{
    const svg=document.querySelector('svg.map-drawing');
    const hit=svg.querySelector('[data-id="'+id+'"]:not([data-handle])');
    const rect=hit.getBoundingClientRect();
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    return {x,y,scale:svg.getScreenCTM().a,hit:document.elementFromPoint(x,y)?.dataset.id};
  },id);
  const {x,y,scale,hit}=await zoomIn(b,getBed);
  assert.equal(hit,id);
  await b.screen(resolve(out,prefix+'-before.png'));
  const [dx,dy]=move.map(d=>d*scale);
  const held={button:'left',buttons:1};
  await b.mouse('mouseMoved',x,y);
  await b.mouse('mousePressed',x,y,{...held,clickCount:1});
  for(let i=1;i<=12;i++)await b.mouse('mouseMoved',x+dx*i/12,y+dy*i/12,held);
  await b.mouse('mouseReleased',x+dx,y+dy,{button:'left',buttons:0,clickCount:1});
  const end=await getBed();
  assert.ok(Math.hypot(end.x-x-dx,end.y-y-dy)<.1,'Unexpected snapped movement');
  await b.screen(resolve(out,prefix+'-after.png'));
}

export async function editCityLoft({resources,projectFile,out,expected}) {
  const project=JSON.parse(await readFile(projectFile,'utf8'));
  assert.equal(project.id,loft.mapId);
  const result=resolve(out,'city100-loft.rpgmap-project.json');
  const output=resolve(out,'city100-loft.rpgmap');
  return withLocalGM({resources,width:1680,height:1080,headless:true},async b=>{
    const has=text=>b.invoke((_,t)=>document.querySelector('.map-editor').textContent.includes(t),text);
    await b.send('DOM.enable');
    await b.button('地图');
    await openProject(b,resolve(projectFile),project);
    await setValue(b,'地图版本',loft.projectVersion);
    await selectStair(b,selected.objectId);
    await b.button('蓝图');
    await b.button('编辑原蓝图');
    await waitFor(()=>has('正在编辑蓝图副本'),'blueprint checkout');
    await b.button('2F');
    await dragBed(b,out,'blueprint',loft.sourceId,loft.move);
    await b.button('保存并更新关联建筑');
    const summary='可更新 18 份，保留手改 1 份，待处理 0 份，已固定 0 份。';
    try {
      await waitFor(()=>has(summary),'linked review',150000);
    } catch (error) {
      await b.screen(resolve(out,'review-failed.png'));
      console.error(b.issues,await b.evaluate('document.querySelector(".map-editor").innerText.slice(-650)'));
      throw error;
    }
    await b.screen(resolve(out,'blueprint-review.png'));
    await b.button('确认应用');
    await waitFor(()=>has('已应用，整批变更可以一次撤销'),'apply',90000);
    const p=JSON.parse(await download(b,'保存工程','.rpgmap-project.json',result));
    assert.ok(isDeepStrictEqual(p,expected),'Canvas and CLI projects differ');
    await waitFor(()=>has('已保留最近保存的工程'),'save');
    const map=inspectMapArchive(await download(b,'导出游玩包','.rpgmap',output));
    assert.deepEqual(b.issues,[]);
    return {chrome:b.version,blueprint:loft.blueprintId,version:loft.version,move:loft.move,summary,
      fingerprint:map.fingerprint,verifiedProject:true};
  });
}

// Use a fresh Chrome profile for the second pass. Its only input is the
// single-house download, so neither the draft nor autosave can mask lost edits.
export async function editLoftOverride({resources,projectFile,out,local,expected}) {
  const project=JSON.parse(await readFile(projectFile,'utf8'));
  const {lot,localVersion,projectVersion,version,localMove,masterMove}=loft.override;
  assert.equal(project.id,loft.mapId);
  assert.equal(project.version,loft.projectVersion);
  const owner=project.instances.find(i=>i.id===selected.ownerId);
  const bedId=owner.mapping[loft.sourceId];
  assert.equal(project.objects.find(o=>o.id===bedId).buildingId,selected.buildingId);
  const localFile=resolve(out,'city100-local.rpgmap-project.json');
  const result=resolve(out,'city100-override.rpgmap-project.json');
  const output=resolve(out,'city100-override.rpgmap');
  const run=(file,input,action)=>withLocalGM({resources,width:1680,height:1080,headless:true},async b=>{
    const has=text=>b.invoke((_,t)=>document.querySelector('.map-editor').textContent.includes(t),text);
    try {
      await b.send('DOM.enable');
      await b.button('地图');
      await openProject(b,resolve(file),input);
      const evidence=await action(b,has);
      assert.deepEqual(b.issues,[]);
      return evidence;
    } catch (error) {
      await b.screen(resolve(out,'override-failed.png'));
      console.error(b.issues,await b.evaluate('document.querySelector(".map-editor")?.innerText.slice(-750)'));
      throw error;
    }
  });
  const saved=await run(projectFile,project,async (b,has)=>{
    await setValue(b,'地图版本',localVersion);
    await b.button('2F');
    await selectStair(b,bedId);
    await b.button('蓝图');
    assert.equal(await b.evaluate('document.querySelector(\'.map-editor select[aria-label="关联实例"]\').value'),owner.id);
    await b.button('只改这栋');
    assert.equal(await b.invoke((_,id)=>document.querySelector('.map-editor button[title="'+id+'"]')?.textContent,
      selected.buildingId),'退出单改');
    await dragBed(b,out,'local',bedId,localMove);
    const p=JSON.parse(await download(b,'保存工程','.rpgmap-project.json',localFile));
    assert.ok(isDeepStrictEqual(p,local),'Single-house download differs from the expected project');
    await waitFor(()=>has('已保留最近保存的工程'),'save single house');
    return p;
  });
  return run(localFile,saved,async (b,has)=>{
    await setValue(b,'地图版本',projectVersion);
    await selectStair(b,selected.objectId);
    await b.button('蓝图');
    await b.button('编辑原蓝图');
    await waitFor(()=>has('正在编辑蓝图副本'),'blueprint checkout');
    await b.button('2F');
    await dragBed(b,out,'master',loft.sourceId,masterMove);
    await b.button('保存并更新关联建筑');
    const pending='可更新 17 份，保留手改 0 份，待处理 1 份，已固定 0 份。';
    await waitFor(()=>has(pending),'single-house conflict',150000);
    const button='.map-editor button[title="'+bedId+'"]';
    const conflict=await b.invoke((_,selector)=>{
      const choices=document.querySelectorAll('.map-editor select[aria-label="冲突处理"]');
      if(choices.length!==1) throw Error('Expected one conflict');
      return document.querySelector(selector)?.textContent;
    },button);
    assert.ok(conflict?.includes(loft.originalBed.label),'Missing conflict for '+bedId);
    assert.ok(conflict.startsWith('第 '+lot+' 户 · '),'Incorrect house for '+bedId+': '+conflict);
    await b.hit(button);
    // Preview overlays have no hit handles. Center the wheel on the saved
    // bed so all three outlines can be compared at the same scale as the drag.
    await zoomIn(b,()=>b.invoke((_,[a,,c])=>{
      const m=document.querySelector('svg.map-drawing').getScreenCTM();
      const {x,y}=new DOMPoint((a[0]+c[0])/2,(a[1]+c[1])/2).matrixTransform(m);
      return {x,y,scale:m.a};
    },saved.objects.find(o=>o.id===bedId).points));
    await b.screen(resolve(out,'override-conflict.png'));
    await setValue(b,'冲突处理','local');
    assert.equal(await b.evaluate('document.querySelector(\'.map-editor select[aria-label="冲突处理"]\').selectedOptions[0].textContent'),'保留本栋');
    assert.ok(await b.evaluate('[...document.querySelectorAll(".map-editor button")].find(b=>b.textContent==="确认应用").disabled'));
    await b.screen(resolve(out,'override-keep.png'));
    await b.button('重新核对');
    const summary='可更新 18 份，保留手改 1 份，待处理 0 份，已固定 0 份。';
    await waitFor(()=>has(summary),'resolved linked review',150000);
    assert.equal(await b.evaluate('document.querySelectorAll(\'.map-editor select[aria-label="冲突处理"]\').length'),0);
    await b.screen(resolve(out,'override-review.png'));
    await b.button('确认应用');
    await waitFor(()=>has('已应用，整批变更可以一次撤销'),'apply',90000);
    const p=JSON.parse(await download(b,'保存工程','.rpgmap-project.json',result));
    assert.ok(isDeepStrictEqual(p,expected),'Resolved download differs from the expected project');
    await waitFor(()=>has('已保留最近保存的工程'),'save resolved project');
    const map=inspectMapArchive(await download(b,'导出游玩包','.rpgmap',output));
    assert.equal(map.manifest.id,loft.mapId);
    assert.equal(map.manifest.version,projectVersion);
    assert.ok(isDeepStrictEqual(map.manifest.composition.layout.objects,p.objects),'Exported map differs from resolved objects');
    return {chrome:b.version,lot,bedId,blueprint:loft.blueprintId,version,localMove,masterMove,pending,conflict,
      resolution:'保留本栋',summary,fingerprint:map.fingerprint,verifiedLocal:true,reopened:true,verifiedProject:true};
  });
}
