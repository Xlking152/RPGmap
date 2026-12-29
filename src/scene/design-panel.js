import {openConfirmDialog} from '../ui/input-dialog.js';

// No map edits are applied locally. The host presents the authoritative
// dependency groups, rechecks the input and keeps the undo receipt.
export function designPanel({api,world,scene,doc,node,action,row,check,option,close,paint,valid}) {
  const root=node('div','section design-review');
  const top=node('div','environment-heading');
  top.append(node('h2','','同步地图修正'),action('返回',close));
  const base=node('p','environment-floor'),hint=node('p','environment-floor');
  const summary=node('div','preview-summary'), items=node('div','environment-items');
  summary.setAttribute('role','status');
  const select=title=>{
    const s=node('select');s.setAttribute('aria-label',title);
    s.onchange=()=>reset();
    return s;
  };
  const source=select('修正来源'),scope=select('同步范围');
  scope.append(option('stairs','仅楼梯及关联结构'),option('structure','建筑结构及关联物件'),option('all','所有物件差异'));
  const choose=title=>{
    const input=node('input');
    input.type='file';input.accept='.json';input.hidden=true;
    input.onchange=()=>reset();
    const button=action(title,()=>input.click());
    root.append(input);
    return {input,button};
  };
  const revised=choose('选修正工程'),original=choose('选开场原工程');
  const read=async input=>{
    const file=input.files?.[0];
    if (!file||file.size>33554432) throw Error('请选择 32 MiB 以内的地图工程。');
    try { return JSON.parse(await file.text()); }
    catch { throw Error('无法读取地图工程，请检查文件。'); }
  };
  const key={worldId:world.id,sceneId:scene.id};
  const request=async body=>{
    if (!valid()) throw Error('场景已变化。');
    const response=await api.multiplayer.fetchManagement('/api/manage/worlds/design',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...key,...body})});
    return response.json();
  };
  let catalog,plan,query,busy=false;
  const marked=new Set();
  const preview=action('预览修正',()=>run(async()=>{
    const body={kind:'preview',current:catalog.current,scope:scope.value};
    const value=source.value;
    if (value==='file') body.project=await read(revised.input);
    else if (value.startsWith('undo:')) body.undo=value.slice(5);
    else body.source=catalog.sources[+value];
    if (catalog.legacy) body.original=await read(original.input);
    // A fresh preview rechecks blocked groups even if they had no enabled
    // checkbox. Never silently add them to a deliberate, limited selection.
    if (plan && marked.size!==plan.groups.filter(g=>!g.problems.length).length) body.groups=[...marked];
    const result=await request(body);
    if (!valid())return;
    query=body;plan=result;
    marked.clear();
    items.replaceChildren();
    const lots=new Map();
    for (const g of plan.groups) {
      if (!g.building) continue;
      if (!lots.has(g.building))lots.set(g.building,[]);
      lots.get(g.building).push(g);
    }
    for (const g of plan.groups) {
      const lot=lots.get(g.building);
      const shared=lot?.length>1;
      if(shared&&g===lot[0]){
        const whole=action('整栋选择',()=>{
          const boxes=lot.map(k=>items.querySelector('input[value="'+k.id+'"]')).filter(b=>!b.disabled);
          const next=boxes.some(b=>!b.checked);
          for (const b of boxes) {b.checked=next;if(next)marked.add(b.value);else marked.delete(b.value)}
          review(true);
        });
        whole.disabled=lot.every(k=>k.problems.length);
        items.append(row(node('strong','',g.name),whole));
      }
      if (g.included) marked.add(g.id);
      const problem=g.problems.join(' ');
      const entry=check((shared?'':g.name+' · ')+g.label+(problem?' · 暂缓，'+problem:''),g.included);
      if(problem)entry.classList.add('design-conflict');
      const box=entry.firstChild;
      box.value=g.id;box.disabled=!!problem;
      box.onchange=()=>{if(box.checked)marked.add(g.id);else marked.delete(g.id);review(true)};
      entry.title=[g.name,g.level,...g.ids,...g.related].join('、');
      const focus=action('定位',()=>paint(plan,marked,g));
      focus.title='定位'+g.name+'的'+g.label;
      const line=row(entry,focus);
      items.append(line);
    }
    review(false);
  }));
  const apply=action('确认同步',()=>run(async()=>{
    if (!plan?.confirm)return;
    const title=plan.undo?'撤回地图修正':'同步地图修正';
    if (!await openConfirmDialog(doc,{title,confirmLabel:apply.textContent,
      message:'仅更新「'+scene.name+'」的 '+plan.objects+' 个物件。先保存恢复点，保留最新破坏和战斗进度。确认后将重新载入当前地图。'}))return;
    const receipt=await request({...query,confirm:plan.confirm});
    if (valid()) {reset();summary.textContent='已保存修正 #'+receipt.number+'，正在载入地图。'}
  }),true);
  const toggle=action('全不选',()=>{
    const all=marked.size===0;
    marked.clear();
    for(const box of items.querySelectorAll('input:not(:disabled)')) {
      box.checked=all;if(all)marked.add(box.value);
    }
    review(true);
  });
  function review(dirty) {
    const {count,buildings,blocked,flights,kept,skipped}=plan;
    if(dirty)delete plan.confirm;
    toggle.hidden=!plan.groups.length;
    toggle.textContent=marked.size?'全不选':'全选';
    preview.textContent=dirty?'重新预览':'刷新预览';
    apply.textContent=plan.undo?'确认撤回':'确认同步';
    summary.textContent=dirty?'已选 '+marked.size+' 组，重新预览后可确认。':
      (plan.groups.length?'将更新 '+buildings+' 栋 · '+count+' 组，暂缓 '+blocked+' 组。保留 '+kept.length+' 处损伤，其中移位断梯 '+flights+' 段。':'此范围没有待同步的差异。')+
      (skipped?' 范围外 '+skipped+' 项不变。':'');
    paint(plan,marked);
    update();
  }
  function reset(){
    query=plan=null;
    marked.clear();items.replaceChildren();paint();
    const undo=source.value.startsWith('undo:');
    revised.button.hidden=source.value!=='file';
    original.button.hidden=!catalog?.legacy;
    scope.hidden=undo;toggle.hidden=true;
    preview.textContent=undo?'预览撤回':'预览修正';
    apply.textContent=undo?'确认撤回':'确认同步';
    hint.textContent=[catalog?.legacy?'旧包需先用开场原工程逐项核对。':'',undo?'只撤回所选设计，保留之后的战斗与破坏。':
      source.value==='file'?'请选择同一工程另存的更高版本。':'只同步勾选的物件，其他场景保持原样。'].join('');
    summary.textContent=[catalog?.legacy&&original.input.files?.[0]?.name,source.value==='file'&&revised.input.files?.[0]?.name]
      .filter(Boolean).join(' · ')||'橙色虚线为旧址，绿色为新址，红色为冲突，蓝色为破口。';
    update();
  }
  function update(){
    preview.disabled=!catalog||busy;
    apply.disabled=busy||!plan?.confirm;
    for (const e of [source,scope,original.button,revised.button,toggle])e.disabled=busy;
    items.inert=busy;
  }
  async function run(fn){
    if (busy||!valid())return;
    busy=true;update();
    try {await fn()}
    catch(e){if(valid()){reset();summary.textContent=e.message}}
    finally{busy=false;update()}
  }
  root.append(top,base,source,hint,row(original.button,revised.button),scope,summary,
    row(preview,toggle),items,row(apply));
  run(async()=>{
    base.textContent='核对当前版本…';
    catalog=await request({kind:'list'});
    if (!valid()) return;
    const {number,current,sources,history}=catalog;
    base.textContent=scene.name+' · '+catalog.baseVersion+' · 修正 '+number+' · '+current.fingerprint.slice(0,10);
    source.append(...sources.map((s,i)=>option(i,s.name+' · '+s.version)),option('file','从地图工程读取…'),
      ...history.map(h=>option('undo:'+h.id,'撤回 #'+h.number+' · '+h.names.slice(0,2).join('、')+' · '+h.objects+' 项')));
    reset();
  });
  return root;
}
