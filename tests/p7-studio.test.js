import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintPanel, placementOutline } from '../src/map-editor/blueprint-ui.js';
import { drawingWidth } from '../src/map-editor/canvas.js';
import { editHistory, rectangle, translate } from '../src/map-editor/project.js';
import { STREET } from '../src/map-editor/storeys.js';
import { blueprintStudioRequest } from '../deployment/local-server/blueprint-studio.mjs';
import { completedSample, streetProject, streetSample } from '../scripts/map-blueprints-sample.mjs';
import { buildPrefabProject } from '../scripts/map-prefabs.mjs';

// Exercise the real panel callbacks and JSON transport with no browser or
// manager session. The top-level Chrome pass uses the same files separately.
function editor(p) {
  let history=editHistory(p),buffer,publish,tool,panel,buttons,controls,ticket,status,download,input;
  const requests=[];
  const studio={
    floor:STREET,review(value){this.preview=value;},
    cancelPlan(){studio.preview=null;refresh();},
    showFloor(id){studio.floor=id;},
    locate(row){if(!studio.preview) tool='select';return row;},
  };
  const control=(label,value,set,choices)=>{controls.set(label,{value,set,choices});return {value,set};};
  const action=(label,run,icon,{disabled}={})=>{
    const b={label,run,disabled};buttons.set(label,b);return b;
  };
  const group=(...nodes)=>({nodes,lastElementChild:nodes.at(-1)});
  function refresh() {
    buttons=new Map();controls=new Map();
    if(tool==='blueprint') panel.panel();
  }
  const ui={project:()=>history.project,read:()=>({tool}),studio,action,refresh,top(){},clear(){},focus(){},trim(){},redraw(){},
    busy:()=>false,dialog:()=>({open:true}),choose:t=>{tool=t;refresh();},
    edit(change){change(history);refresh();return true;},
    field:(name,value)=>value,fields:group,pair:group,note:text=>({text}),check:control,
    selectBox:(label,choices,value,set)=>control(label,value,set,choices),
    number:(label,value,min,max,step,set)=>control(label,value,set),
    el(tag,attrs,children){
      if(attrs.type==='text') return control(attrs['aria-label'],attrs.value,value=>attrs.onchange({target:{value}}));
      if(attrs.type==='file') return (input={click(){}});
      return {tag,attrs,children};
    },
    status(message,error){status={message,error};},
    async checkout(draft,save){buffer=history;history=editHistory(draft);publish=save;tool='select';},
    exitCheckout(){history=buffer;tool='blueprint';refresh();},
    images:{async restore(){}},download(blob){download=blob;},
  };
  panel=blueprintPanel(ui,async (url,options)=>{
    assert.equal(url,'/api/manage/maps/studio');
    assert.equal(options.credentials,'same-origin');
    const data=JSON.parse(options.body);requests.push(data);
    assert.equal(data.kind,'blueprint');
    if(ticket) await ticket;
    const result=await blueprintStudioRequest(data);
    return {ok:true,json:()=>JSON.parse(JSON.stringify(result))};
  });
  return {
    enter:(ids=[],points)=>panel.enter(points,new Set(ids)),panel,studio,requests,refresh,
    get history(){return history;},get status(){return status;},
    get project(){return history.project;},get preview(){return studio.preview;},
    get buttons(){return buttons;},get download(){return download;},
    selection(label){const {choices,value}=controls.get(label);return choices[value];},
    press(label) {
      const b=buttons.get(label);assert.ok(b,label+' · '+[...buttons.keys()].join(','));
      assert.ok(!b.disabled,label+' unexpectedly disabled');return b.run();
    },
    change(label,value) {
      const o=controls.get(label);assert.ok(o,label+' · '+[...controls.keys()].join(','));return o.set(value);
    },
    load(value){input.files=[new Blob([JSON.stringify(value)])];return input.onchange();},
    publish(sync){return publish(history.project,sync);},
    pause(value){ticket=value;},
  };
}

test('P7 适合画布时为楼层条留出东端接点，原本有余量的常规画幅保持居中',()=>{
  assert.equal(drawingWidth(60,60,1170,760,1096),1170);
  assert.equal(drawingWidth(80,60,1170,760,1096),1170);
  for(const [width,height,rail] of [[1170,760,66],[1170,850,112],[390,526,66],[515,355,112]]) {
    for(const w of [12,22,37,48,244]) {
      const available=drawingWidth(w,26,width,height,width-rail-8);
      const span=Math.min(available,height*w/26)/1.055;
      const x=(available-span)/2;
      assert.ok(x>=0 && available<=width);
      assert.ok(x+span<=width-rail-8+1e-7);
    }
  }
});

test('P7 框选并关联原件、成排落点预览、取消和整批撤销重做',async()=>{
  const view=editor(streetProject());
  view.enter();
  assert.equal(view.panel.shape,'rectangle');
  view.panel.stroke(rectangle([2,2],[14,14]));
  view.change('蓝图名称','民宅');
  view.change('原件也跟随蓝图',true);
  await view.press('预览保存蓝图');
  assert.ok(view.preview,JSON.stringify(view.status));
  assert.ok(!view.project.blueprints);
  assert.ok(view.panel.guides().length>2);
  await view.press('确认应用');
  assert.equal(view.project.instances.length,1);
  view.change('放置数量',3);
  view.change('每排列数',3);
  view.panel.click([14,2]);
  const outlines=view.panel.hover([14,2]);
  assert.equal(outlines.length,3);
  await view.press('预览放置');
  assert.deepEqual(view.preview.preview.placements.map(p=>p.points),outlines);
  view.press('取消预览');
  assert.equal(view.project.instances.length,1);
  const past=view.project;
  await view.press('预览放置');
  await view.press('确认应用');
  const applied=view.project;
  assert.equal(applied.instances.length,4);
  view.history.undo();assert.equal(view.project,past);
  view.history.redo();assert.equal(view.project,applied);
});

test('P7 偏心道路按选区中心偏移，手工复制街段与制图清单的四处接缝和两处街口相同',async()=>{
  const {project,request}=await streetSample({replace:false});
  const {preview,check}=await blueprintStudioRequest({project,request});
  const e=editor(project);
  e.enter([],rectangle([2,2],[14,14]));
  e.change('原件也跟随蓝图',true);
  await e.press('预览保存蓝图');
  await e.press('确认应用');
  async function place(count,x) {
    e.change('放置数量',count);e.change('每排列数',count);e.panel.click([x,2]);
    await e.press('预览放置');await e.press('确认应用');
  }
  await place(3,14);
  e.enter([],rectangle([2,2],[50,23]));
  e.change('道路接点','y');
  e.change('偏移（米，向右为正）',-2);
  await e.press('预览保存蓝图');
  assert.deepEqual(e.preview.request.connectors.map(c=>c.at),[[24,2],[24,23]]);
  e.press('取消预览');
  e.change('道路接点','x');
  e.change('道路净宽（米）',6);
  await e.press('预览保存蓝图');
  assert.deepEqual(e.preview.request.connectors.map(c=>c.at),[[2,12.5],[50,12.5]]);
  e.press('取消预览');
  e.change('偏移（米，向下为正）',11);
  await e.press('预览保存蓝图');
  assert.match(e.status.message,/超出选区/);
  e.change('偏移（米，向下为正）',6.5);
  await e.press('预览保存蓝图');
  assert.deepEqual(e.preview.request.connectors,request.requests[2].connectors);
  await e.press('确认应用');
  await place(4,50);
  const after=await blueprintStudioRequest({project:e.project,request:{action:'inspect'}});
  assert.deepEqual(after.check.counts,check.counts);
  assert.deepEqual(after.preview.seams.map(s=>s.at),preview.seams.map(s=>s.at));
});

test('P7 载入声明清单只做预览，与脚本共享确认令牌并拒绝迟到响应',async()=>{
  const {project,request}=await streetSample();
  const e=editor(project);e.enter();
  e.press('载入清单');await e.load(request);
  assert.ok(e.preview,JSON.stringify(e.status));
  e.press('保存放置清单');
  assert.deepEqual(JSON.parse(await e.download.text()),request);
  const {preview,check}=await blueprintStudioRequest({project,request});
  assert.equal(e.preview.preview.token,preview.token);
  assert.deepEqual(e.preview.check.counts,check.counts);
  await e.press('确认应用');
  assert.equal(e.requests.at(-1).request.confirm,preview.token);
  assert.equal(e.project.instances.filter(i=>i.parentId).length,20);
  let release;
  e.pause(new Promise(done=>{release=done;}));
  e.press('载入清单');const late=e.load(request);
  await new Promise(resolve=>setImmediate(resolve));
  e.history.apply({name:'手动编辑'});
  release();await late;
  assert.equal(e.project.name,'手动编辑');
  assert.ok(!e.preview);
});

test('P7 A26 局部编辑蓝图后 19 栋更新、1 栋待处理，预览修改选择后须重核，撤销保留新版',async()=>{
  const base=await completedSample({replace:false});
  // Published maps may list instances in a different order from their seats.
  base.instances.reverse();
  const lots=base.instances.filter(i=>i.parentId).sort((a,b)=>a.anchor[0]-b.anchor[0]);
  const custom=base.objects.find(o=>o.id===lots[6].mapping.stairs);
  custom.label='保留木梯名';
  const conflict=base.objects.findIndex(o=>o.id===lots[13].mapping.stairs);
  base.objects[conflict]=translate(base.objects[conflict],[-1,0]);
  const e=editor(base);
  e.enter([lots[13].mapping.stairs]);
  assert.match(e.selection('关联实例'),/^第 14 户 · /);
  assert.equal(e.selection('替换位置'),'第 14 户');
  await e.press('编辑原蓝图');
  assert.notEqual(e.project.id,base.id);
  const stairs=e.project.objects.find(o=>o.id==='stairs');
  e.history.replace(translate(stairs,[1,0]));
  await e.publish(true);
  assert.ok(e.preview,JSON.stringify(e.status));
  assert.deepEqual(e.preview.report.summary,{eligible:19,modified:1,conflicts:1,pinned:0});
  assert.equal(e.preview.report.lots[13].instanceId,lots[13].id);
  assert.equal(e.preview.report.lots[13].label,'第 14 户');
  assert.match([...e.buttons.values()].find(b=>b.title===lots[13].mapping.stairs).label,/^第 14 户 · /);
  assert.equal(e.panel.guides().filter(g=>g.color && g.points).length,3);
  const saved=e.project;
  assert.equal(saved.blueprints.at(-1).version,2);
  e.change('冲突处理','local');
  assert.equal(e.buttons.get('确认应用').disabled,true);
  await e.press('重新核对');
  assert.equal(e.preview.report.conflicts.length,0);
  await e.press('确认应用');
  assert.equal(e.project.instances.filter(i=>i.blueprintId==='bp-house' && i.version===2).length,20);
  assert.equal(e.project.objects.find(o=>o.id===custom.id).label,custom.label);
  assert.deepEqual(e.project.objects.find(o=>o.id===base.objects[conflict].id).start,base.objects[conflict].start);
  e.history.undo();assert.equal(e.project,saved);assert.equal(e.project.blueprints.at(-1).version,2);
});

test('P7 删空一户后仍可在末尾选择它，实体住户的预览号与选择框一致',async()=>{
  const base=await completedSample({replace:false});
  const homes=base.instances.filter(i=>i.parentId);
  const vacant=homes[6].buildingIds[0],next=homes[7];
  const e=editor(base);
  e.history.apply({objects:base.objects.filter(o=>o.buildingId!==vacant)});
  e.enter([next.mapping.gate]);
  assert.match(e.selection('关联实例'),/^第 7 户 · /);
  e.press('回到所属街段');
  e.change('替换位置',vacant);
  assert.equal(e.selection('替换位置'),'第 20 户');
  const {report}=await blueprintStudioRequest({project:e.project,request:{action:'inspect'}});
  assert.equal(report.lots.length,20);
  assert.equal(report.lots[6].instanceId,next.id);
  assert.equal(report.lots.at(-1).id,vacant);
  assert.equal(report.lots.at(-1).label,e.selection('替换位置'));
});

test('P7 转角、镜像、格距变化的鼠标轮廓和实际放置相同',async()=>{
  const {project}=await streetSample();
  project.grid.meters=2;
  const b=project.blueprints.find(b=>b.id==='bp-inn');
  const request={action:'place',blueprintId:b.id,version:1,anchor:[80,42],batchId:'test',turn:1,mirror:true,scaleMode:'cells'};
  const result=await blueprintStudioRequest({project,request});
  assert.deepEqual(placementOutline(b,request,request.anchor,project.grid.meters),result.preview.placements[0].points);
});

test('P7 跨户手工操作以当前户为准，换店后还原该户手改，其他住户保持不变',async()=>{
  const original=await completedSample({replace:false});
  const homes=original.instances.filter(i=>i.parentId);
  const seven=homes[6],fourteen=homes[13];
  const guest=original.objects.find(o=>o.id===seven.mapping.stairs);
  guest.label='第七户专用楼梯';
  const e=editor(original);
  e.enter([homes[4].mapping.gate]);
  e.press('回到所属街段');
  e.change('替换位置',seven.buildingIds[0]);
  e.press('只改这栋');
  assert.equal(e.panel.lot,seven.buildingIds[0]);
  e.enter([seven.mapping.gate]);
  e.change('替换蓝图','bp-inn@1');
  e.change('替换方式','full');
  await e.press('预览替换');
  assert.equal(e.preview.report.lots[6].name,'青瓦客栈');
  assert.equal(e.preview.report.lots[13].name,'双层民宅');
  await e.press('确认应用');
  const replaced=e.project;
  assert.equal(replaced.instances.find(i=>i.id===seven.id).blueprintId,'bp-inn');
  const members=(p,i)=>p.objects.filter(o=>o.buildingId===i.buildingIds[0]);
  assert.deepEqual(members(replaced,fourteen),members(original,fourteen));
  await e.press('还原该户');
  await e.press('确认应用');
  assert.deepEqual(members(e.project,seven),members(original,seven));
});

test('P7 重新核对多栋冲突时按同类解决，保留已选的本地改动和另一类冲突',async()=>{
  const original=await completedSample({replace:false});
  const homes=original.instances.filter(i=>i.parentId);
  for(const n of [1,3]) {
    const index=original.objects.findIndex(o=>o.id===homes[n].mapping.stairs);
    original.objects[index]=translate(original.objects[index],[-1,0]);
  }
  const third=original.objects.find(o=>o.id===homes[2].mapping.stairs);
  third.label='第三户专用梯名';
  const e=editor(original);
  e.enter(['stairs']);
  await e.press('编辑原蓝图');
  const draft=e.project.objects.find(o=>o.id==='stairs');
  e.history.replace({...translate(draft,[1,0]),label:'新名称'});
  await e.publish(true);
  assert.equal(e.preview.report.summary.conflicts,3);
  await e.press('同类保留本栋');
  assert.equal(e.preview.report.summary.conflicts,1);
  assert.equal(e.preview.report.conflicts[0].field,'label');
  e.change('冲突处理','master');
  await e.press('重新核对');
  assert.equal(e.preview.report.summary.conflicts,0);
  await e.press('确认应用');
  const item=(p,n)=>p.objects.find(o=>o.id===homes[n].mapping.stairs);
  for(const n of [1,3]) {
    assert.deepEqual(item(e.project,n).start,item(original,n).start);
    assert.equal(item(e.project,n).label,'新名称');
  }
  assert.equal(item(e.project,2).label,'新名称');
  assert.equal(item(e.project,2).start[0],third.start[0]+1);
});

test('P7 等待本机预览时修改输入不会篡改已发请求或保存的清单',async()=>{
  const {project}=await streetSample();
  const e=editor(project);e.enter();
  e.panel.click([20,2]);
  let release;e.pause(new Promise(done=>{release=done;}));
  const pending=e.press('预览放置');
  e.change('锚点 X',40);
  release();await pending;
  e.press('保存放置清单');
  assert.deepEqual(JSON.parse(await e.download.text()).anchor,[20,2]);
  await e.press('确认应用');
  assert.equal(e.project.instances.at(-1).anchor[0],20);
});

test('P7 原蓝图修梯时保留一户成套梯材、柜台与删灯，新增物件随整户替换',async()=>{
  const p=await completedSample({art:true,replace:false});
  const lots=p.instances.filter(i=>i.parentId);
  const seven=lots[6],fourteen=lots[13];
  const oak=await buildPrefabProject({id:'editor-p7-oak',placements:[
    {preset:'kit-stair-oak',id:'oak',start:[3,3],end:[3,8],width:1.6},
  ]});
  p.images.push(...oak.images.filter(a=>!p.images.some(i=>i.id===a.id)));
  const changed=p.objects.find(o=>o.id===seven.mapping.stairs);
  for(const k of ['texture','alternate']) changed[k]=oak.objects[0][k];
  const [x,y]=seven.anchor;
  p.objects=p.objects.filter(o=>o.id!==seven.mapping.sconce).map(o=>o.id===fourteen.mapping.stairs?translate(o,[-1,0]):o);
  p.objects.push({id:'custom-counter',kind:'ground',terrain:'table',buildingId:seven.buildingIds[0],
    points:rectangle([x+2,y+2],[x+3,y+4]),label:'第七户柜台'});
  const e=editor(p);e.enter(['stairs']);
  await e.press('编辑原蓝图');
  e.history.replace(translate(e.project.objects.find(o=>o.id==='stairs'),[1,0]));
  e.history.add({kind:'ground',id:'newdesk',terrain:'table',points:rectangle([4,2],[5,3]),label:'蓝图新桌'});
  await e.publish(true);
  assert.deepEqual(e.preview.report.summary,{eligible:19,modified:1,conflicts:1,pinned:0});
  assert.equal(e.preview.check.counts.checked,20);
  const compact=e.requests.find(r=>r.request.action==='publish').request.checkout.images;
  assert.ok(compact.length && compact.every(a=>Object.keys(a).length===1));
  await e.press('确认应用');
  const stairs=e.project.objects.find(o=>o.id===changed.id);
  assert.equal(stairs.start[0],changed.start[0]+1);
  for(const k of ['texture','alternate']) assert.equal(stairs[k],changed[k]);
  assert.equal(e.project.objects.filter(o=>o.id==='custom-counter').length,1);
  assert.ok(!e.project.objects.some(o=>o.id===seven.mapping.sconce));
  assert.equal(e.project.instances.find(i=>i.id===fourteen.id).version,1);
  assert.equal(e.project.objects.filter(o=>o.label==='蓝图新桌' && o.buildingId).length,19);
  e.enter([seven.mapping.gate]);
  e.change('替换蓝图','bp-inn@1');
  await e.press('预览替换');await e.press('确认应用');
  assert.equal(e.project.objects.filter(o=>o.label==='蓝图新桌').length,18);
  assert.ok(!e.project.objects.some(o=>o.id==='custom-counter'));
});

test('P7 手改隔墙横穿新梯段中部，按实际双向通行复核，仅暂缓受阻的一户',async()=>{
  const p=await completedSample({replace:false});
  const seven=p.instances.filter(i=>i.parentId)[6], [x,y]=seven.anchor;
  p.objects.push({kind:'wall',id:'divider',material:'stone',thickness:.2,buildingId:seven.buildingIds[0],
    start:[x+9.3,y+6],end:[x+9.7,y+6]});
  const e=editor(p);e.enter(['stairs']);
  await e.press('编辑原蓝图');
  e.history.replace(translate(e.project.objects.find(o=>o.id==='stairs'),[1,0]));
  await e.publish(true);
  const candidate=e.preview;
  assert.equal(candidate.preview.ok,true);
  assert.equal(candidate.check.counts.checked,20);
  assert.equal(candidate.report.summary.eligible,19);
  assert.equal(candidate.report.summary.conflicts,1);
  assert.equal(candidate.report.conflicts[0].instanceId,seven.id);
  assert.match(candidate.report.conflicts[0].message,/双向/);
  assert.ok(!e.buttons.has('全部采用新版'));
  const before=e.project;
  await assert.rejects(blueprintStudioRequest({project:{...before,name:'预览之后又动过'},
    request:{...candidate.request,confirm:candidate.preview.token}}),/过期/);
  await e.press('确认应用');
  assert.deepEqual(e.project,candidate.project);
  assert.equal(e.project.instances.find(i=>i.id===seven.id).version,1);
  assert.equal(e.project.instances.filter(i=>i.version===2).length,19);
  e.history.undo();assert.equal(e.project,before);
});
