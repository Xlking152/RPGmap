import {openingIssues} from '../engine/opening-support.js';
import L from 'leaflet';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { playableFloors, isRoof } from '../engine/support.js';
import { readRuntimeState } from '../engine/state-access.js';
import { mayEditEnvironment, modes, bridgeOptions } from './environment.js';
import { mountFields, fieldTitle } from './field-editor.js';
import { mountPresets } from './environment-library.js';
import { designPanel } from './design-panel.js';

export function installEnvironmentEditor(api) {
  const panel=api.uiPanels?.get?.('environment');
  if (panel?.dataset?.panel!=='environment'||!api.map?.on) return;
  const doc=panel.ownerDocument,host=api.map.getContainer(),map=api.mapPackage;
  const floors=playableFloors(map);
  const floorName=f=>f.label||f.name||f.id;
  const name=id=>floorName(map.floors?.find(f=>f.id===id)||{id});
  const state=()=>readRuntimeState(api)?.preferences;
  const world=()=>state()?.worldV2;
  const scene=()=>world()?.scenes?.find(s=>s.id===world().activeSceneId);
  const level=()=>floors.find(f=>f.id===api.floors?.getActiveFloorId?.())||floors.at(-1);
  const available=()=>mayEditEnvironment(api)&&!api.world?.isSceneTransitionPending?.();
  const lastEdit=()=>state()?.chatSystem?.messages?.findLast(m=>
    m.data?.status==='applied'&&m.data.undoSnapshot?.areaSceneId===openedScene&&
    String(m.data.resolutionId||'').startsWith('env-')&&m.data.terrain?.eventId===scene()?.sceneEvents?.at(-1)?.id)?.data
    ||world()?.resolutionBook?.findLast(r=>r.undo?.environmentReport&&r.sceneId===openedScene&&
      r.undo.terrain?.eventId===scene()?.sceneEvents?.at(-1)?.id)?.undo;
  let active=false,pending=false,viewing=false,plan=null,openedScene,priorPanel,priorFocus,discarded=false;
  let draft=null, drawing='',vertices=[],overlays=[],serial=0,loading=false;
  const past=[],future=[],undoneVertices=[];
  const node=(tag,cls,text)=>{
    const e=doc.createElement(tag);
    if(cls)e.className=cls;
    if(text!=null)e.textContent=text;
    return e;
  };
  const action=(text,fn,primary=false)=>{
    const button=node('button','small-button'+(primary?' primary':''),text);
    button.type='button';button.addEventListener('click',fn);
    return button;
  };
  const row=(...children)=>{const r=node('div','button-row');r.append(...children);return r};
  const option=(id,title)=>{const o=node('option','',title);o.value=id;return o};
  const disclosure=title=>{const d=node('details');d.append(node('summary','',title));return d};
  const check=(label,checked=false)=>{
    const e=node('label','environment-check'),box=node('input');
    box.type='checkbox';box.checked=checked;e.append(box,node('span','',label));return e;
  };
  const inputs={},fields={},values=()=>Object.fromEntries(Object.entries(inputs).map(([k,v])=>
    [k,v.type==='number'?v.valueAsNumber:v.type==='checkbox'?v.checked:v.value]));
  const form=node('div','environment-fields'),extra=node('div','environment-fields');
  function field(parent,key,title,options,value,min,max){
    const label=node('label','field');
    const el=options?node('select'):node('input');
    if(options)for(const [k,v] of Object.entries(options))el.append(option(k,v));
    else {el.type='number';el.step=key==='layers'?'1':'any';el.min=min;el.max=max;el.defaultValue=value}
    el.name=key;el.value=value;
    label.append(node('span','',title),el);
    fields[key]=label;inputs[key]=el;parent.append(label);
  }
  function toggle(parent,key,title,initial=false){
    const label=check(title,initial);inputs[key]=label.firstChild;inputs[key].name=key;
    fields[key]=label;parent.append(label);
  }
  const floorOptions=Object.fromEntries(floors.map(f=>[f.id,floorName(f)]));
  field(form,'mode','操作',{...modes,field:'持续区域与墙'},'breach');
  field(form,'scope','目标',{current:'当前层范围',one:'点选构件',down:'从本层向下',up:'从本层向上',custom:'逐层选择',building:'整栋范围'},'current');
  field(form,'shape','轮廓',{circle:'圆形',sector:'锥形',rectangle:'矩形',polygon:'自画多边形',line:'开放折线'},'circle');
  field(form,'distance','半径（米）',null,1.5,.05,1000);
  field(form,'width','宽度（米）',null,3,.05,1000);
  field(form,'heading','朝向（度）',null,0,-360,360);
  field(form,'angle','夹角（度）',null,60,1,359);
  field(form,'layers','层数（含起始层）',null,1,1,floors.length);
  field(form,'depth','坑深（米）',null,0,0,1000);
  field(form,'baseline','修复至',{original:'完好状态',opening:'开场状态'},'original');
  toggle(form,'entire','修复整个构件');
  const multiple=node('div','environment-checks');
  const storeys=floors.map(f=>{const l=check(floorName(f));l.firstChild.value=f.id;multiple.append(l);return l.firstChild});
  const options=disclosure('楼层与保护');
  field(extra,'floorId','起始层',floorOptions,floors[0].id);
  toggle(extra,'lock','锁定起始层');
  if(map.features?.some(f=>f.bridgeOverWater))field(extra,'bridge','桥岸处理',
    {include:'桥岸一起破坏',only:bridgeOptions.only,protect:'保留桥水'},'include');
  field(extra,'residue','残渣',{'':'默认',fire:'火焰',bludgeoning:'钝击',force:'力场',acid:'酸蚀',cold:'寒冰',lightning:'闪电'},'');
  const flags=node('div','environment-checks');
  toggle(flags,'slabs','含楼板');
  if(map.floors?.some(isRoof))toggle(flags,'roof','含屋顶');
  toggle(flags,'ground','修复地表');
  toggle(flags,'collapse','连带坍塌整列');
  const floor=node('p','environment-floor');
  const candidates=node('div','environment-candidates');
  const hint=node('div','preview-summary');hint.setAttribute('role','status');
  const confirm=action('确认修改',()=>perform(false),true),cancel=action('取消预览',()=>clear());
  const undo=action('撤销上次环境修改',()=>perform(true));
  const repairs=node('div','environment-repair');
  const heading=node('div','environment-heading');
  heading.append(node('h2','','环境编辑'),action('退出',()=>exit()));
  const shot=node('div','section');
  const finish=action('闭合轮廓',finishShape,true);
  const subtract=action('扣除选区',()=>{drawing='subtract';vertices=[];drawDraft()});
  const rewind=action('撤一步',()=>{
    if(drawing){undoneVertices.push(vertices.pop());drawDraft()}
    else navigate(past,future);
  });
  const replay=action('重做',()=>{
    if(drawing){vertices.push(undoneVertices.pop());drawDraft()}
    else navigate(future,past);
  });
  options.append(extra);
  const live=()=>inputs.mode.value==='field';
  const editor=mountFields({node,option,check,disclosure,scene,name,action,row,clear,choose,
    setFloor(id){inputs.floorId.value=id;inputs.lock.checked=true},
    setShape(wall){if(wall)inputs.shape.value='line';else if(inputs.shape.value==='line')inputs.shape.value='polygon'},
    onChange:fieldChanged});
  shot.append(heading,floor,form,multiple,flags,options,editor.root,row(finish,subtract,rewind,replay),hint,candidates,row(confirm,cancel),undo);
  const inspect=action('检查地物',()=>{exit(false);api.setTool('inspect');api.setActivePanel('inspect')});
  const occlusion=action('编辑遮挡轮廓',async()=>{
    exit();
    try{await api.occlusionEditor.open()}catch(error){api.showToast?.(error.message,'error')}
  });
  const tools=node('div','section');
  tools.append(node('h3','','地物与修复'),row(inspect,occlusion));
  const library=mountPresets({api,world,scene,node,action,check,disclosure,row,option,doc,clear,
    enabled:()=>active&&!pending&&!loading&&available()&&scene()?.id===openedScene,
    showPreset(p){
      clear('开场预览 · '+p.name+'。蓝色为已有破损和地表变化。');
      const c=p.changes;
      if(c)ink([...c.items.flatMap(i=>[...i.rings,...(i.marks||[]).map(m=>m.polygon)]),
        ...c.levels.flatMap(l=>l.parts.map(h=>h.polygon)),...(c.ground||[]).map(h=>h.polygon)],'#247fa7',.24);
      viewing=true;updateFields();
    }});
  const sections=[shot,library.root,tools,repairs];
  panel.append(...sections);
  let design=null;
  function closeDesign(){
    if(!design)return;
    const mode=design.roof;
    design.root.remove();design=null;
    if (mode && api.floors?.getRoofMode?.()==='reveal-interior')api.floors.setRoofMode(mode);
    for(const e of sections)e.hidden=false;
    clear();
  }
  function syncDesign(){
    if (!active) open();
    if (!active||!available()||pending||design) return;
    clear();
    const session=design={roof:api.floors?.getRoofMode?.()};
    const valid=()=>active&&design===session&&available()&&scene()?.id===openedScene;
    function paint(report,marked,focus){
      session.redraw=null;
      removeInk();
      if(!report)return;
      if (!session.revealed) {session.revealed=true;api.floors?.setRoofMode?.('reveal-interior')}
      const groups=focus?[focus]:report.groups;
      if(focus) {
        api.floors?.setActiveFloor?.(focus.level,true);
        const points=focus.old.concat(focus.next).flat();
        if(points.length)api.map.fitBounds(points.map(toMap),{padding:[80,80],maxZoom:6,animate:false});
      }
      const clean=groups.filter(g=>marked.has(g.id)||focus&&!g.problems.length);
      session.redraw=()=>{
        removeInk();
        const at=api.floors?.getActiveFloorId?.()||level().id;
        const on=(g,k)=>g[k].filter((_,i)=>g[k+'Floors'][i].includes(at));
        ink(clean.flatMap(g=>on(g,'old')),'#ce7519',.1,'5 4');
        ink(clean.flatMap(g=>on(g,'next')),'#19805d',.27);
        ink(groups.filter(g=>g.problems.length).flatMap(g=>on(g,g.next.length?'next':'old')),'#c43837',.3);
        ink(report.kept.filter(g=>g.floorId===at).flatMap(g=>g.rings),'#1a71c0',.4);
      };
      session.redraw();
    }
    for(const e of sections)e.hidden=true;
    session.root=designPanel({api,world:world(),scene:scene(),doc,node,action,row,check,option,close:closeDesign,paint,valid});
    panel.append(session.root);
    session.root.querySelector('select')?.focus();
  }

  function updateFields() {
    const field=live();
    editor.root.hidden=!field;
    if(field){editor.refresh();editor.setBusy(pending)}
    const canLine=field&&editor.wall();
    inputs.shape.lastElementChild.hidden=!canLine;
    if(!canLine&&inputs.shape.value==='line')inputs.shape.value='polygon';
    const v=values(),one=v.scope==='one',building=v.scope==='building';
    const full=['to_rubble','obliterate'].includes(v.mode),pit=['pit','deepen'].includes(v.mode);
    const decorative=['minor','severe'].includes(v.mode);
    const repair=v.mode==='repair';
    const hide=(key,flag)=>{if(fields[key])fields[key].hidden=flag};
    hide('scope',field||pit||full||v.mode==='remove');
    hide('shape',building||field&&!editor.drawing());
    hide('distance',fields.shape.hidden||['polygon','line'].includes(v.shape));
    fields.distance.firstChild.textContent=v.shape==='rectangle'?'长度（米）':'半径（米）';
    hide('width',fields.shape.hidden||v.shape!=='rectangle');
    hide('angle',fields.shape.hidden||v.shape!=='sector');
    hide('heading',fields.shape.hidden||!['rectangle','sector'].includes(v.shape));
    hide('layers',!['up','down'].includes(v.scope));
    hide('depth',!pit&&v.mode!=='obliterate');
    fields.depth.firstChild.textContent=v.mode==='deepen'?'加深量（米）':'坑深（米）';
    hide('baseline',!repair);hide('entire',!repair||!one);
    hide('residue',field||decorative||repair);
    hide('bridge',field||pit||one||building);
    hide('collapse',field||pit||full||decorative||one||building||repair||floors.length<2);
    hide('slabs',field||full||pit||one||building||v.collapse||decorative);
    hide('roof',field||full||pit||one||building||v.collapse||decorative);
    hide('ground',!repair||one);
    multiple.hidden=v.scope!=='custom';
    floor.textContent=name(v.floorId)+' · '+(field?'持续区域与墙':full||v.collapse?'整列，含楼板与屋顶':building?'按楼栋轮廓选择所有层':pit?'仅修改地表':'只改环境，不结算伤害');
    confirm.disabled=pending||loading||!!drawing||!plan?.preview.event||!!plan.preview.conflicts.length;
    confirm.textContent=field&&draft?'确认'+fieldTitle(draft.environment).split(' · ')[0]:repair?'确认修复':'确认修改';
    cancel.disabled=pending||!draft&&!drawing&&!loading&&!viewing;
    finish.hidden=!drawing;finish.disabled=vertices.length<(drawing==='line'?2:3);
    finish.textContent=drawing==='line'?'完成墙线':'闭合轮廓';
    subtract.hidden=!draft||!!drawing||v.mode==='remove'||field&&!draft.environment.origin;subtract.disabled=pending||loading;
    rewind.disabled=pending||!(drawing?vertices:past).length;
    replay.disabled=pending||!(drawing?undoneVertices:future).length;
    undo.hidden=field||!active||!lastEdit();undo.disabled=pending||!!draft||!!drawing||viewing;
    for(const control of [inspect,occlusion,...Object.values(inputs),...storeys])control.disabled=pending;
    occlusion.hidden=!api.occlusionEditor?.open;
  }

  let review;
  function refreshRepairs() {
    repairs.replaceChildren();
    if(!active||!available())return;
    review??=openingIssues(map);
    if(review.length)repairs.append(node('p','','请核对独立框或缺失、异层及贴边宿主，未重绑：'+review.join('、')));
    const list=api.interaction?.damagedObjectsPanel?.();
    if(list){
      const select=list.querySelector('[data-damaged-feature-select]');
      if(select)list.append(action('预览整件修复',()=>previewRepair(select.value)));
      repairs.append(list);
    }
    library.refresh();
  }
  function removeInk(){
    for(const o of overlays)o.remove();
    overlays=[];viewing=false;
    // The renderer reads getPreview() synchronously during the event.
    const hadPreview = !!plan;
    plan=null;
    if(hadPreview&&!discarded)api.emit?.('scene:preview',null);
    candidates.replaceChildren();
  }
  function clear(text){
    serial++;loading=false;draft=null;drawing='';vertices=[];undoneVertices.length=past.length=future.length=0;
    removeInk();
    hint.textContent=!active?'':text||(live()?(!editor.drawing()?'修改下方参数后确认，或选择重画。':
      inputs.shape.value==='line'?'沿墙线依次点击，至少放置两个点。':'选择形状后点击地图预览。'):inputs.scope.value==='building'?'点击建筑内部预览整栋范围。':inputs.shape.value==='polygon'?'点击地图放置顶点，完成后闭合轮廓。':'点击地图预览。橙色为破坏，绿色为修复，蓝色为保护。');
    updateFields();
  }
  const toMap=p=>worldToLatLng({x:p[0],y:p[1]},map.height);
  function ink(rings,color,fillOpacity=.14,dashArray){
    if(rings.length)overlays.push(L.polygon(rings.map(r=>[r.map(toMap)]),{pane:'aoePane',interactive:false,
      color,weight:1.8,fillOpacity,dashArray}).addTo(api.map));
  }
  function drawDraft(){
    serial++;loading=false;removeInk();
    if(draft)ink(draft.outline||[],'#b36a32',.07,'5 4');
    const points=vertices.map(toMap);
    const color=drawing==='subtract'?'#3586b7':'#ac6230';
    if(points.length)overlays.push(L.polyline(points,{pane:'aoePane',color,interactive:false}).addTo(api.map));
    for(const ll of points)overlays.push(L.circleMarker(ll,{pane:'aoePane',radius:3,color,interactive:false}).addTo(api.map));
    hint.textContent=(drawing==='subtract'?'勾画要保留的部分':'勾画操作范围')+' · 已放置 '+points.length+' 个顶点。';
    updateFields();
  }
  function showChoices(p){
    const e=draft.environment,one=e.scope==='one';
    const rows=p.candidates;
    if(!rows.length)return;
    const title=o=>name(o.floorId)+' · '+o.name;
    const desc=disclosure(one?'切换构件':'排除与保护 · '+rows.length+' 项');
    if(one){
      const field=node('select');
      field.setAttribute('aria-label','目标构件');
      field.append(...rows.map(o=>option(o.id,title(o))));
      field.value=p.picked;
      field.onchange=()=>choose({...e,featureId:field.value});
      const next=action('下一件',()=>{field.selectedIndex=(field.selectedIndex+1)%rows.length;field.onchange()});
      candidates.append(row(field,next));
      return;
    }
    const search=node('input');
    search.type='search';search.placeholder='名称、分类或材质';search.setAttribute('aria-label','查找构件');
    const list=node('div','environment-items');
    const filters=(key,entries)=>{
      for(const [id,label] of entries){
        const l=check(label,e[key]?.includes(id));
        l.firstChild.onchange=()=>{
          const ids=new Set(e[key]);
          if(l.firstChild.checked)ids.add(id);else ids.delete(id);
          choose({...e,[key]:[...ids]});
        };
        list.append(l);
      }
    };
    const render=()=>{
      const term=search.value.toLowerCase(),match=s=>s.toLowerCase().includes(term);
      const found=rows.filter(o=>match(title(o)+' '+o.kind+' '+o.material));
      list.replaceChildren();
      filters('categories',new Map(found.map(o=>[o.kind,'类别 · '+label(o.kind)])));
      filters('materials',new Map(found.filter(o=>o.material).map(o=>[o.material,'材质 · '+label(o.material)])));
      filters('exclude',found.slice(0,120).map(o=>[o.id,title(o)]));
      if(found.length>120)list.append(node('small','','请搜索以缩小选择范围。'));
    };
    desc.open=!!(e.exclude?.length||e.categories?.length||e.materials?.length);
    search.oninput=render;
    desc.append(node('p','','勾选后保护对应内容'),search,list);render();candidates.append(desc);
  }
  function label(s){
    return ({wall:'墙体',door:'门',window:'窗',terrain:'地块',slab:'楼板',stair:'楼梯',prop:'摆件',wood:'木材',
      default:'默认',stone:'石材',building:'建筑',tree:'树木',bridge:'桥面',brick:'砖',light:'光源',roof:'屋顶'})[s]||s;
  }
  function report(p){
    const d=p.changed;
    hint.replaceChildren(node('b','',p.event?'预览 · '+(live()?fieldTitle(draft.environment):modes[draft.environment.mode]):'这里没有可修改的内容。'));
    const line=s=>hint.append(node('div','',s));
    if(d.length||!live())line(p.floorIds.map(name).join('、')+' · '+d.length+' 项 · '+Number(p.areaMeters.toFixed(3))+' 平方米');
    if(p.depths.length)line('坑深 '+p.depths.join(' / ')+' 米');
    if(p.lights.length)line('灯光 · '+p.lights.join('、'));
    for(const f of p.landings)line(f.name+' · '+name(f.fromFloorId)+' → '+name(f.toFloorId)+'，下落 '+f.fallHeightMeters+' 米');
    for(const w of p.warnings)line(w);
    for(const c of p.conflicts)line(c.message);
    if(d.length||p.skipped.length){
      const details=disclosure('命中 '+d.length+' 项 · 跳过 '+p.skipped.length+' 项');
      const list=node('div','environment-items');
      for(const o of [...d,...p.skipped])list.append(node('div','',name(o.floorId)+' · '+o.name+' · '+
        (o.reason||Number(o.area.toFixed(3))+' ㎡')+(o.material?' · '+label(o.material):'')));
      details.append(list);hint.append(details);
    }
    showChoices(p);
  }
  async function choose(environment,record=true){
    if(!active||pending||!available()||scene()?.id!==openedScene)return;
    if(record&&draft){past.push(draft.environment);if(past.length>50)past.shift();future.length=0}
    removeInk();drawing='';vertices=[];undoneVertices.length=0;loading=true;
    const nonce=++serial;
    const payload={sceneId:openedScene,environment,resolutionId:'env-'+crypto.randomUUID()};
    draft={environment};
    hint.textContent='正在检查范围与落点…';updateFields();
    try{
      const preview=await api.world.previewEnvironment(payload);
      if(nonce!==serial||!active||scene()?.id!==openedScene||!available())return;
      draft.outline=preview.outline;
      if(preview.heatRings)ink(preview.heatRings,'#d96c15',.18,'4 3');
      ink(preview.outline,'#94653c',.04,'6 4');
      ink(preview.changed.flatMap(c=>c.rings),environment.mode==='repair'?'#248b72':live()?'#117e93':'#ca591b');
      ink([...preview.skipped.flatMap(c=>c.rings),...preview.protectedRings],'#388bb7',.22);
      plan={preview,payload:{...payload,guard:preview.guard}};
      report(preview);
      api.emit?.('scene:preview',preview);
    }catch(error){
      if(nonce===serial){removeInk();hint.textContent=error.message}
    }finally{
      if(nonce===serial){loading=false;updateFields()}
    }
  }
  function navigate(from,to){
    if(!from.length)return;
    if(draft)to.push(draft.environment);
    const next=from.pop();
    for(const [k,input] of Object.entries(inputs)) {
      if(input.type==='checkbox')input.checked=!!next[k];
      else if(next[k]!==undefined)input.value=next[k];
    }
    storeys.forEach(l=>l.checked=next.floors?.includes(l.value));
    if(live())editor.restore(next);
    choose(next,false);
  }
  function collect(origin){
    const v=values();
    for(const [k,input] of Object.entries(inputs)){
      if(fields[k].hidden) {
        if(input.type==='number')v[k]=Number(input.defaultValue);
        if(input.type==='checkbox')v[k]=false;
        if(k==='bridge')delete v.bridge;
        if(k==='shape')v.shape='circle';
      }else if(!input.checkValidity()){input.reportValidity();return}
    }
    if(live())return editor.collect(v,origin);
    if(v.scope==='custom')v.floors=storeys.filter(l=>l.checked).map(l=>l.value);
    return {...v,origin,version:4};
  }
  function finishShape(){
    if(vertices.length<(drawing==='line'?2:3)||pending)return;
    if(drawing==='subtract'&&draft) {
      const e=draft.environment;
      choose({...e,subtract:[...(e.subtract||[]),vertices]});
    }else{
      const [x,y]=vertices[0],v=collect({x,y});
      if(v)choose({...v,points:vertices});
    }
  }
  function pick(event){
    if(!active||pending||design||api.getTool()!=='environment')return;
    if(!available()||scene()?.id!==openedScene){exit();return}
    if(event.originalEvent?.target?.closest?.('button,.leaflet-control,.rpgmap-portal-icon-host'))return;
    const origin=latLngToWorld(event.latlng,map.height);
    if(!drawing&&live()&&!editor.drawing()){hint.textContent='先选择重画轮廓，或新建区域。';return}
    if(drawing||['polygon','line'].includes(inputs.shape.value)&&inputs.scope.value!=='building'){
      drawing||=inputs.shape.value;
      undoneVertices.length=0;
      vertices.push([origin.x,origin.y]);
      drawDraft();return;
    }
    const v=collect(origin);
    if(v)choose(v);
  }
  function fieldChanged(event){
    if(!active||pending)return;
    const el=event.target;
    if(el===inputs.floorId)inputs.lock.checked=true;
    if(el===inputs.lock&&!el.checked)inputs.floorId.value=level().id;
    if(el===inputs.mode){
      if(live())inputs.scope.value='current';
      if(el.value==='remove')inputs.scope.value='one';
      if(['to_rubble','obliterate','pit','deepen'].includes(el.value))inputs.scope.value='current';
      if(el.value==='deepen'&&!inputs.depth.valueAsNumber)inputs.depth.value=1;
    }
    if(el===inputs.scope||el===inputs.mode){
      inputs.slabs.checked=['up','down'].includes(inputs.scope.value);
      inputs.collapse.checked=false;
    }
    const old=draft?.environment;
    if(el===inputs.mode&&(old?.mode==='field'||live())){clear();return}
    if(live()&&drawing&&el.dataset.fieldKey&&el.dataset.fieldKey!=='kind'){updateFields();return}
    if(live()&&old&&(!old.origin||old.shape!==inputs.shape.value)){clear();return}
    if(!old||drawing||el===inputs.shape||el===inputs.floorId||el===inputs.lock||
       el===inputs.scope&&inputs.shape.value==='polygon'){clear();return}
    updateFields();
    const v=collect(old.origin);
    if(!v){clear();return}
    for(const key of ['points','subtract','exclude','categories','materials'])if(old[key])v[key]=old[key];
    if(v.mode==='remove')delete v.subtract;
    if(v.scope==='one'&&old.featureId)v.featureId=old.featureId;
    choose(v);
  }
  for(const section of [form,multiple,extra,flags])section.addEventListener('change',fieldChanged);
  async function perform(revert) {
    if (!active || pending || loading || drawing || (!revert && !plan) || plan?.preview.conflicts.length) return;
    if (!available() || scene()?.id !== openedScene) { exit(); return; }
    const previous = lastEdit(), selected = plan, original = openedScene;
    if (revert ? (!previous || selected) : !selected?.preview.event) return;
    pending = true;
    updateFields();
    try {
      const op = revert ? { type: 'scene.area.undo', payload: { sceneId: original, resolutionId: previous.resolutionId } }
        : { type: live()?'scene.field':'scene.area.resolve', payload: selected.payload };
      await api.world.performOperations([op], { source: revert ? 'environment:undo' : 'environment:edit', render: true });
      if (scene()?.id !== original || discarded) return;
      if (revert) api.emit?.('scene:undo', null);
      else if(live())editor.refresh(true);
      else api.emit?.('scene:damage', structuredClone({ ...selected.preview.event, fallenTokens: selected.preview.fallenTokens }));
      if (active) clear(revert ? '已撤销上次环境修改。' : '环境已更新。点击其他位置可继续预览。');
    } catch (error) {
      if (active) clear(error.message);
    } finally {
      pending = false;
      if (active && !discarded) { updateFields(); refreshRepairs(); }
    }
  }

  function exit(restore = true) {
    if (!active) return;
    active = false;
    closeDesign();
    api.map.off('click', pick);
    if(live())editor.refresh(true);
    clear(); refreshRepairs();
    openedScene = null;
    if (api.getTool() === 'environment') api.setTool('pan');
    if (restore && api.getActivePanel?.() === 'environment') api.setActivePanel(priorPanel || 'current');
    if (restore && !priorFocus?.hidden) priorFocus?.focus?.({ preventScroll: true });
  }

  function open() {
    if (active) { exit(); return; }
    if (!available() || !scene() || pending) return;
    if (api.occlusionEditor?.active) { api.showToast?.('请先完成或取消遮挡编辑。', 'info'); return; }
    priorPanel = api.getActivePanel?.();
    if (host.closest('.app-shell')?.classList.contains('is-inspector-collapsed') || priorPanel === 'environment') priorPanel = 'current';
    priorFocus = doc.activeElement;
    openedScene = scene().id; active = true;
    inputs.lock.checked=false;inputs.floorId.value=level().id;
    storeys.forEach(l=>l.checked=l.value===level().id);
    api.map.on('click', pick);
    api.setTool('environment'); api.setActivePanel('environment');
    clear(); refreshRepairs();
    inputs.mode.focus({ preventScroll: true });
  }

  function escape(event) {
    if (!active || event.key !== 'Escape' || event.defaultPrevented || doc.querySelector('dialog[open]')) return;
    event.preventDefault(); event.stopPropagation();
    if (design) closeDesign();
    else if (draft || drawing || viewing) clear(); else exit();
  }
  doc.addEventListener('keydown', escape, true);
  const off = [];
  const listen = (name, fn) => off.push(api.on(name, fn));
  listen('tool:change', () => { if (active && api.getTool() !== 'environment') exit(); });
  listen('ui:panel-change', e => { if (active && e.detail.panel !== 'environment') exit(false); });
  listen('ui:inspector-visibility', e => { if (!e.detail?.visible) exit(false); });
  listen('floor:change', () => {
    if (active && !inputs.lock.checked) { inputs.floorId.value=level().id;if(!design)clear(); }
    design?.redraw?.();
  });
  for (const event of ['multiplayer:capabilities', 'multiplayer:status']) {
    listen(event, () => { if (active && !available()) exit(); });
  }
  for (const event of ['scene:switch-starting', 'scene:reset-starting', 'scene:activate', 'state:import']) listen(event, () => exit());
  for(const event of ['state:patch','state:commit'])listen(event,()=>{
    if(active&&!pending&&live()&&scene()?.id===openedScene)editor.refresh();
  });
  listen('scene:content-change', e => {
    if (!active || pending || !e.detail?.types?.includes('SceneEvent')) return;
    closeDesign();clear('场景已变化，请重新选择位置。'); refreshRepairs();
  });
  listen('app:destroy', () => {
    discarded = true; active = false; clear();
    api.map.off('click', pick);
    doc.removeEventListener('keydown', escape, true);
    off.forEach(dispose => dispose?.());
  });
  function previewRepair(id){
    const target=map.features.find(f=>f.id===id);
    const point=target?.center||target?.geometry?.points?.[0]||target?.polygon?.[0];
    if(!point||pending||!available())return false;
    if(!active)open();
    if(!active)return false;
    clear();
    inputs.floorId.value=target.floorId||floors[0].id;
    inputs.lock.checked=true;
    if(inputs.floorId.value!==level().id)api.floors?.setActiveFloor?.(inputs.floorId.value,true);
    inputs.mode.value='repair';inputs.scope.value='one';inputs.shape.value='circle';
    inputs.entire.checked=true;inputs.baseline.value='original';inputs.collapse.checked=false;
    inputs.distance.value=1.5;
    updateFields();
    const e=collect({x:point[0],y:point[1]});
    choose({...e,featureId:id});
    api.focusFeature?.(id);
    panel.scrollTop=0;
    return true;
  }
  api.environmentEditor = Object.freeze({ open, syncDesign, close: exit, previewRepair, getPreview: () => plan?.preview || null });
}
