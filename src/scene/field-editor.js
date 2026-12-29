import { fieldKinds, fieldTimings, isWall } from './field-space.js';

const lifetimes={manual:'手动结束',permanent:'永久',rounds:'按轮',source:'来源结束',concentration:'专注结束'};
const purposes={create:'新增',update:'修改',redraw:'重画',remove:'移除',advance:'推进一轮',endSource:'结束同来源效果',decide:'处理裁定',undo:'撤销区域操作'};
export function fieldTitle(edit){
  return purposes[edit.action]+(edit.config?' · '+(edit.config.name||fieldKinds[edit.config.kind]):'');
}

// Both map authoring and live GM edits use the same explicit rule switches.
// Changing the artwork never silently turns on a damage roll.
export function fieldForm({node,option,check,disclosure,tokens}) {
  const root=node('div'),main=node('div','environment-fields'),more=disclosure('外观与通行');
  const rules=disclosure('接触与持续时间'),lights=disclosure('附带光源');
  const part=d=>{const g=node('div','environment-fields');d.append(g);return g};
  const appear=part(more),effect=part(rules),lamp=part(lights);
  const boxes=node('div','environment-checks'),times=node('div','environment-checks');
  more.append(boxes);rules.append(times);root.append(main,more,rules,lights);
  const controls={},labels={},defaults={},read=k=>{
    const e=controls[k];
    return e.type==='number'?e.valueAsNumber:e.type==='checkbox'?e.checked:e.value;
  };
  function add(parent,k,title,def,options,step='any'){
    const tick=typeof def==='boolean',select=options&&typeof options==='object'&&!Array.isArray(options);
    const label=labels[k]=tick?check(title,def):node('label','field');
    const e=controls[k]=tick?label.firstChild:node(select?'select':'input');
    defaults[k]=def;e.dataset.fieldKey=k;
    if(select)for(const [id,name] of Object.entries(options))e.append(option(id,name));
    if(!tick){
      if(Array.isArray(options)){e.type='number';e.min=options[0];e.max=options[1];e.step=step;e.required=true}
      else if(!select){e.type=options||'text';e.maxLength=k==='source'?96:48}
      label.append(node('span','',title),e);
    }
    parent.append(label);
    return e;
  }
  add(main,'kind','地形与墙','fire',fieldKinds);
  add(main,'name','名称','').placeholder='使用种类名';
  add(appear,'height','作用高度（米）',1.5,[.01,120]);
  add(appear,'opacity','不透明度',.85,[.1,1]);
  add(appear,'thickness','墙厚（米）',.4,[.05,20]);
  add(appear,'heatLeft','左侧延伸（米）',0,[0,100]);
  add(appear,'heatRight','右侧延伸（米）',0,[0,100]);
  add(boxes,'blocksVision','遮挡视线',false);
  add(boxes,'blocksMovement','阻挡移动',false);
  add(boxes,'difficult','作为困难地形',false);
  add(boxes,'clearRubble','取消原废墟代价',false);
  add(boxes,'breakable','允许破坏',true);
  const durations=tokens?{...lifetimes,start:'指定回合开始',end:'指定回合结束'}:lifetimes;
  add(effect,'source','来源',tokens?'GM':'地图');
  add(effect,'duration','结束条件',tokens?'manual':'permanent',durations);
  add(effect,'rounds','持续轮数',1,[1,999],1);
  if(tokens)add(effect,'untilTokenId','指定棋子','',{});
  add(effect,'consequence','后果','none',{none:'仅环境',damage:'固定伤害',slip:'滑倒检定',gm:'停步待裁定'});
  add(effect,'frequency','各时点频率','move',{move:'每次移动',event:'每次接触',round:'每轮一次',once:'每人一次'});
  add(effect,'amount','伤害值',1,[1,1000000],1);
  add(effect,'damageType','伤害类型','final',{final:'裁定后数值',fire:'火焰',cold:'寒冷',acid:'强酸',electricity:'电击',physical:'物理'});
  add(effect,'dc','难度',10,[1,100],1);
  add(effect,'save','豁免名称','反射');
  add(effect,'stop','失败停步',true);
  for(const [k,v] of Object.entries(fieldTimings))add(times,k,v,k==='enter');
  add(lamp,'preset','发光','',{'':'无光源',weak:'弱光',normal:'普通',strong:'强光',custom:'自定义'});
  add(lamp,'lit','点亮',true);
  add(lamp,'bright','明亮半径（米）',3,[0,300]);
  add(lamp,'dim','昏暗半径（米）',6,[.1,600]);
  add(lamp,'color','光色','#ff9a43','color');
  add(lamp,'lightHeight','灯高（米）',1,[0,99]);
  add(lamp,'pin','指定灯位',false);
  add(lamp,'px','图上 X',0,[0,1e7]);
  add(lamp,'py','图上 Y',0,[0,1e7]);
  function show(){
    const kind=read('kind'),wall=isWall(kind),c=read('consequence'),d=read('duration'),l=read('preset');
    const display=(flag,...keys)=>keys.forEach(k=>{if(labels[k])labels[k].hidden=!flag});
    display(wall,'blocksVision','blocksMovement','thickness');
    display(kind==='fireWall','heatLeft','heatRight');
    display(kind==='rubble','clearRubble');
    display(d==='rounds','rounds');display(d==='start'||d==='end','untilTokenId');
    display(c==='damage','amount','damageType');display(c==='slip','dc','save','stop');
    display(c!=='none','frequency');times.hidden=c==='none';
    display(l,'lightHeight','color','lit','pin');display(l==='custom','bright','dim');
    display(l&&read('pin'),'px','py');
  }
  function set(k,v){
    const e=controls[k];
    if(e.type==='checkbox')e.checked=!!v;
    else e.value=v;
  }
  function styleDefaults(kind){
    const stone=kind==='stoneWall';
    set('blocksVision',stone);set('blocksMovement',stone);
    set('difficult',kind==='difficult'||kind==='rubble');set('clearRubble',false);
    set('height',isWall(kind)?3:kind==='fire'?1.5:.1);
    set('opacity',kind==='waterWall'?.55:.85);
  }
  function refreshTokens(id=controls.untilTokenId?.value){
    if(!tokens)return;
    const list=controls.untilTokenId;
    list.replaceChildren(option('','选择棋子'),...tokens().map(t=>option(t.id,t.name||t.id)));
    list.value=id||'';
  }
  function reset(v={}){
    refreshTokens(v.untilTokenId);
    const l=v.light||{},point=l.point||(l.pinned&&l.points?.[0]);
    const values={...defaults,...v,...l,lightHeight:l.height??1,height:v.height??defaults.height,
      pin:!!point,px:point?.[0]||0,py:point?.[1]||0};
    for(const k in controls)set(k,values[k]);
    if(v.when?.length)for(const k in fieldTimings)set(k,v.when.includes(k));
    show();
  }
  function config(){
    const c={};
    for(const [k,e] of Object.entries(controls)){
      if(labels[k].hidden||lamp.contains(e)||times.contains(e))continue;
      if(!e.checkValidity()){e.reportValidity();return}
      c[k]=read(k);
    }
    if(!c.name.trim())delete c.name;
    if(c.consequence!=='none')c.when=Object.keys(fieldTimings).filter(read);
    if(read('preset'))c.light={preset:read('preset'),color:read('color'),height:read('lightHeight'),lit:read('lit'),
      ...(read('preset')==='custom'&&{bright:read('bright'),dim:read('dim')}),
      ...(read('pin')&&{point:[read('px'),read('py')]})};
    return c;
  }
  root.addEventListener('change',e=>{
    if(e.target===controls.kind)styleDefaults(read('kind'));
    show();
  });
  reset();
  return {root,config,reset,refreshTokens,kind:()=>read('kind')};
}

export function mountFields({node,option,check,disclosure,scene,name,action,row,clear,choose,setFloor,setShape,onChange}){
  const controls=fieldForm({node,option,check,disclosure,tokens:()=>scene()?.tokens||[]});
  const root=node('div'),manager=node('div'),pending=node('div'),status=node('p','environment-floor');
  const list=node('select'),label=node('label','field');
  label.append(node('span','','编辑对象'),list);
  const current=()=>scene()?.fields?.find(f=>f.id===list.value);
  const pick=()=>({version:5,mode:'field'});
  let redraw=false,cache;
  const command=(action,extra={})=>{clear();choose({...pick(),action,...extra})};
  const remove=action('移除',()=>command('remove',{fieldId:list.value}));
  const source=action('结束来源',()=>command('endSource',{source:current().source}));
  const move=action('重画轮廓',()=>{redraw=true;clear('请在图上重画，确认后替换原位置。')});
  const apply=action('预览修改',()=>{const v=collect();if(v)choose(v)});
  const advance=action('推进一轮',()=>command('advance'));
  const previous=action('撤销区域操作',()=>command('undo',{undoId:scene().fieldJournal.undo.at(-1).id}));
  const actions=row(apply,move,remove,source);
  manager.append(status,actions);
  root.append(label,manager,controls.root,pending,row(advance,previous));
  function present(){
    const f=current();
    actions.hidden=!f;
    controls.root.hidden=!!f?.spell;
    source.hidden=!['source','concentration'].includes(f?.duration);
    status.textContent=f?[name(f.floorId),f.source,f.remaining?'剩 '+f.remaining+' 轮':lifetimes[f.duration]||'指定回合',
      f.spell?.held?'坑洞到期，须处理占位后移除':'',f.light?.lit?'已点亮':'',redraw?'重画中':''].filter(Boolean).join(' · '):'在地图上绘制新区域';
    apply.hidden=move.hidden=redraw||!!f?.spell;
  }
  function select(){
    redraw=false;
    const f=current();
    controls.reset(f);
    if(f)setFloor(f.floorId);
    setShape(isWall(controls.kind()));present();clear();
  }
  list.addEventListener('change',select);
  controls.root.addEventListener('change',e=>{
    if(e.target.dataset.fieldKey==='kind')setShape(isWall(controls.kind()));
    if(current()&&!redraw){const v=collect();if(v)choose(v);else clear();return}
    onChange(e);
  });
  function refresh(force=false){
    const s=scene();
    if(!s)return;
    const key=[s.id,s.fieldJournal?.seq,s.fields?.length,s.tokens?.length].join('/');
    if(!force&&cache===key)return;
    const selected=cache?.startsWith(s.id+'/')?list.value:'';
    cache=key;
    list.replaceChildren(option('','＋ 新建区域或墙'),...(s.fields||[]).map((f,i)=>option(f.id,(i+1)+' · '+f.name+' · '+name(f.floorId)+(f.spell?.held?' · 待处理':''))));
    list.value=s.fields?.some(f=>f.id===selected)?selected:'';
    controls.refreshTokens();
    const undo=s.fieldJournal?.undo.at(-1);
    advance.hidden=!s.fields?.length;previous.hidden=!undo||undo.linked;
    pending.replaceChildren();
    for(const task of s.fieldTasks||[]){
      const t=s.tokens.find(t=>t.id===task.tokenId);
      const amount=node('input');amount.type='number';amount.min='1';amount.max='1000000';amount.value='1';amount.required=true;
      const value=node('label','field');
      value.append(node('span','','最终伤害'),amount);
      const decide=(kind,title)=>action(title,()=>{
        if(kind==='damage'&&!amount.reportValidity())return;
        command('decide',{taskId:task.id,decision:{kind,...(kind==='damage'&&{amount:amount.valueAsNumber})}});
      });
      pending.append(node('b','',(t?.name||task.tokenId)+' · '+task.name),node('p','',task.reason),value,
        row(decide('pass','通过'),decide('prone','倒地'),decide('damage','扣血'),decide('dismiss','驳回')));
    }
    if(selected!==list.value||force){
      controls.reset(current());redraw=false;
    }
    present();
  }
  function collect(v,origin){
    if(current()?.spell)return;
    const config=controls.config();
    if(!config)return;
    const f=current();
    const base={...pick(),config,...(f&&{fieldId:f.id})};
    if(f&&!redraw)return {...base,action:'update'};
    if(!v)return;
    const {floorId,shape,distance,width,angle,heading}=v;
    return {...base,action:f?'redraw':'create',origin,floorId,shape,distance,width,angle,heading};
  }
  function restore(edit){
    if(!edit.config)return;
    list.value=edit.fieldId||'';redraw=edit.action==='redraw';
    controls.reset(edit.config);present();
  }
  return {root,refresh,collect,restore,wall:()=>isWall(controls.kind()),drawing:()=>!current()||redraw,
    setBusy(busy){for(const el of root.querySelectorAll('button,input,select'))el.disabled=busy;present()}};
}
