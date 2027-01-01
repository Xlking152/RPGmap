import { newId, PROJECT_BYTES, rectangle, outline, terrainTypes } from './project.js';
import { objectLabel } from './objects.js';
import { views, viewOf, levelOf } from './storeys.js';
import { fieldNames } from './studio.js';
import { buildingAddresses } from './building-addresses.js';

const modes={sample:'框选与复制',place:'蓝图库与铺排',instance:'单户与联动',link:'查找同源副本'};
const types={ground:'地块',wall:'墙',door:'门',window:'窗',stair:'楼梯',light:'灯光'};
const turns={0:'原方向',1:'90°',2:'180°',3:'270°'};
const resolution={skip:'跳过整栋',local:'保留本栋',master:'采用新版'};
const title=b=>b.name+' · v'+b.version;
const key=b=>b.id+'@'+b.version;
const labels=(items,id,label)=>Object.fromEntries(items.map((o,i)=>[id(o),label(o,i)]));
const source=b=>({blueprintId:b.id,version:b.version});
const fieldName=k=>fieldNames[k] || ({delete:'删除',add:'新增',position:'位置',geometry:'轮廓'})[k] || k;
const extent=points=>[0,1].map(k=>points.map(p=>p[k])).map(a=>[Math.min(...a),Math.max(...a)]);
const latest=(project,id)=>project.blueprints.filter(b=>b.id===id).sort((a,b)=>b.version-a.version)[0];
const owns=(i,id)=>Object.values(i.mapping).includes(id);
const batch=requests=>({action:'batch',requests});

export function placementOutline(b,s,anchor,meters) {
  const angle=s.turn*Math.PI/2, c=Math.round(Math.cos(angle)), t=Math.round(Math.sin(angle));
  const scale=s.scaleMode==='cells' ? meters/b.meters : 1;
  return rectangle(b.bounds.slice(0,2),b.bounds.slice(2)).map(([a,y])=>{
    const x=s.mirror?-a:a;
    return [anchor[0]+scale*(x*c-y*t),anchor[1]+scale*(x*t+y*c)];
  });
}

export function blueprintPanel(ui,fetchImpl) {
  const {project,studio,refresh,choose,field,el,note,number,check,action,selectBox,pair,fields,status}=ui;
  let s,lot,pending=false,details,prior,last,addresses;
  function reset() {
    lot=details=prior=last=null;
    s={mode:'sample',shape:'rectangle',boundary:'exclude',scope:'all',tags:'',linked:true,turn:0,mirror:false,
      kinds:{},terrains:{},levels:{},scaleMode:'meters',layout:'row',anchor:[0,0],step:[1,1],spacing:1,
      count:1,columns:1,sites:[],query:'',replace:'full',mapping:{},subset:{},road:'none',width:3,shift:0,entry:[0,0],ids:[]};
  }
  reset();
  const all=()=>project().instances || [];
  const library=()=>project().blueprints || [];
  function owner(id) {
    const lot=project().objects.find(o=>o.id===id)?.buildingId;
    const matches=all().filter(i=>owns(i,id) || lot && i.buildingIds.includes(lot));
    return matches.find(i=>!matches.some(n=>n.parentId===i.id));
  }
  function labelInstance(i) {
    const ordinal=i.buildingIds.length===1 && addresses.get(i.buildingIds[0]);
    const name=ordinal ? '第 '+ordinal+' 户 · '+latest(project(),i.blueprintId).name : i.name;
    return name+' · v'+i.version+(i.pinned?' · 固定':i.linked?'':' · 独立');
  }
  const data=()=>studio.preview;
  const hint=(text,title)=>Object.assign(note(text),{title});
  const titled=(text,title,run)=>Object.assign(action(text,run),{title});
  const file=(name,d)=>ui.download(new Blob([JSON.stringify(d)],{type:'application/json'}),name+'.json');
  const expanded=new Set();
  const fold=(text,...items)=>el('details',{open:expanded.has(text)?'':undefined,ontoggle:e=>{
    if(e.target.isConnected) expanded[e.target.open?'add':'delete'](text);
  }},[el('summary',{text}),fields(...items)]);
  const button=(label,fn,disabled=false)=>action(label,fn,null,{primary:true,disabled});
  const select=(label,choices,k,fn=refresh)=>field(label,selectBox(label,choices,String(s[k]),v=>{
    s[k]=typeof s[k]==='number' ? Number(v) : v;fn?.();
  }));
  const input=(label,k,fn)=>field(label,el('input',{type:'text','aria-label':label,maxlength:64,value:s[k] || '',
    onchange:e=>{s[k]=e.target.value.trim();fn?.();}}));
  const num=(name,o,k,min=0,max=10000,step='any')=>field(name,number(name,o[k],min,max,step,v=>{o[k]=v;ui.redraw();}));
  const xy=(name,array,min=0)=>pair(num(name+' X',array,0,min),num(name+' Y',array,1,min));
  const toggle=(name,k,fn)=>check(name,s[k],v=>{s[k]=v;fn?.();});
  const options=(values,state)=>Object.entries(values).map(([k,v])=>
    check(v.label || v,state[k]!==false,yes=>{state[k]=yes;}));
  function mode(next) {
    ui.clear();s.mode=next;details=null;s.temp=null;expanded.clear();
    refresh();ui.top();
  }
  function enter(points,ids) {
    const selected=[...ids],instance=owner(selected.at(-1));
    lot=details=last=null;expanded.clear();
    s.mode=points || selected.length>1 ? 'sample' : instance ? 'instance' : library().length ? 'place' : 'sample';
    s.instance=instance?.id;s.object=selected.at(-1);s.ids=selected;s.points=points;
    s.temp=null;s.sites=[];s.path=null;s.mapping={};
    choose('blueprint');
  }

  // Tie every response to the exact project, preview and tool which requested
  // it. Undo, closing the dialog or changing tools discards a late response.
  async function work(fn) {
    if(pending || ui.busy() || studio.trial || studio.locked) return status('请先收笔、解锁楼层或等候当前操作。',true);
    const initial=project(),preview=data(),{tool,stage}=ui.read(),mode=s.mode;
    const valid=()=>initial===project() && data()===preview && ui.dialog().open && s.mode===mode &&
      ui.read().tool===tool && ui.read().stage===stage && !studio.trial && !studio.locked;
    pending=true;status('正在本机核对蓝图、道路和楼梯…');
    async function call(request,p=initial) {
      const old=new Map((p.images || []).map(a=>[a.id,a]));
      if(request.checkout?.images) request={...request,checkout:{...request.checkout,
        images:request.checkout.images.map(a=>a===old.get(a.id)?{id:a.id}:a)}};
      const response=await fetchImpl('/api/manage/maps/studio',{method:'POST',credentials:'same-origin',
        headers:{'content-type':'application/json'},body:JSON.stringify({kind:'blueprint',project:p,request})});
      const result=await response.json();
      if(!valid()) throw Error('工程已变化，请重新预览。');
      if(!response.ok) throw Error(result.message || '蓝图操作失败，请检查工程大小。');
      if(result.project) {
        if(result.project.images) {
          const assets=result.project.images.map(a=>old.get(a.id)?.data===a.data?old.get(a.id):a);
          result.project.images=assets.length===p.images?.length && assets.every((a,n)=>p.images[n]===a)?p.images:assets;
        }
        await ui.images.restore(result.project);
      }
      if(!valid()) throw Error('工程已变化，请重新预览。');
      return result;
    }
    try {await fn(call,initial);}
    catch(e) {if(valid()) status(e.message,true);}
    finally {pending=false;ui.trim();}
  }
  function plan(request) {
    // Anchors, spacings and mappings belong to mutable inputs. Only the
    // snapshot that produced the preview may be saved or confirmed.
    request=structuredClone(request);
    return work(async call=>{
      const result=await call(request);
      if(result.bundle) {
        file(result.bundle.blueprintId+'.rpgmap-blueprint',result.bundle);status('已请求下载蓝图和所需素材。');return;
      }
      if(!result.preview || ['inspect','discover','list'].includes(request.action)) {
        details=result;refresh();status('已核对关联关系。');return;
      }
      studio.review({...result,request,conflict:result.report.conflicts[0]});
      refresh();ui.top();status('这是候选结果。可切换楼层核对，按 Esc 取消。');
    });
  }
  async function apply() {
    const {request,preview}=data();
    await work(async call=>{
      const result=await call({...request,confirm:preview.token});
      const b=result.blueprint || result.project.blueprints?.at(-1);
      const place=['sample','import'].includes(request.action);
      studio.review(null);details=null;
      s.temp=null;s.path=null;s.sites=[];s.points=null;s.ids=[];
      if(place && b) {s.mode='place';s.query='';s.linked=true;pick(b);}
      if(ui.edit(h=>h.apply(result.project))) {
        ui.top();status('已应用，整批变更可以一次撤销。');
      }
    });
  }
  function checkout(b) {
    return work(async (call,original)=>{
      const result=await call({action:'checkout',...source(b)});
      ui.checkout(result.project,async (draft,sync)=>{
        let saved=false;
        await work(async send=>{
          const request={action:'publish',...source(b),checkout:draft};
          const review=await send(request,original);
          if(!review.preview.ok) throw Error('蓝图校验未通过，请检查布局。');
          const next=await send({...request,confirm:review.preview.token},original);
          ui.exitCheckout();
          saved=ui.edit(h=>h.apply(next.project));
          if(saved) {
            pick(latest(project(),b.id));refresh();status('已保存新版。关联建筑仍使用各自的旧版。');
          }
        });
        if(saved && sync) return plan({action:'update',blueprintId:b.id});
      });
      status('正在编辑蓝图副本。保存新版前不会改动街区。');
    });
  }
  function load(bundle) {
    const picker=el('input',{type:'file',accept:'application/json,.json'});
    const before=project();
    picker.onchange=async ()=>{
      try {
        const f=picker.files[0];
        if(!f) return;
        if(f.size>PROJECT_BYTES) throw Error('文件超过 32 MiB。');
        const value=JSON.parse((await f.text()).replace(/^\uFEFF/,''));
        if(before!==project() || ui.read().tool!=='blueprint' || !ui.dialog().open) return;
        if(!bundle && (value?.confirm!==undefined || !value?.action || ['checkout','list','discover','export','inspect'].includes(value.action)))
          throw Error('请提供未确认的蓝图操作清单。');
        await plan(bundle ? {action:'import',bundle:value} : value);
      } catch(e) {status('载入失败。'+e.message,true);}
    };
    picker.click();
  }
  function pick(b) {
    s.blueprint=key(b);s.step=[b.width,b.height];s.spacing=Math.max(.05,b.width);s.mapping={};details=null;
    s.sites=[];s.path=null;s.targetFloorId='';
  }
  function selectedBlueprint() {
    return s.temp || library().find(b=>key(b)===s.blueprint);
  }
  function libraryPanel(rows) {
    if(s.temp) {
      rows.push(note(Number(s.temp.width.toFixed(3))+' × '+Number(s.temp.height.toFixed(3))+' 米'),note('复制当前选区 · '+(s.linked?'关联蓝图':'独立副本')),action('返回框选',()=>mode('sample')));
      return s.temp;
    }
    rows.push(input('搜索名称、标签或编号','query',refresh));
    const list=library().filter(b=>[b.name,b.id,...b.tags].join(' ').toLowerCase().includes(s.query.toLowerCase())).reverse();
    if(!list.length) {rows.push(note('没有匹配的蓝图。可从现有地图框选，也可导入文件。'));return;}
    if(!list.some(b=>key(b)===s.blueprint)) pick(list[0]);
    const b=selectedBlueprint();
    rows.push(select('蓝图版本',labels(list,key,title),'blueprint',()=>{pick(selectedBlueprint());refresh();}),
      note(Number(b.width.toFixed(3))+' × '+Number(b.height.toFixed(3))+' 米 · '+b.floors.length+' 层 · '+b.objects.length+' 件 · '+b.dependencies.length+' 张图'),
      fold('蓝图详情',note(b.id+' · 每格 '+b.meters+' 米'),note(b.tags.join(' · ')),
        ...b.connectors.map(c=>note(c.kind+' · '+c.at.join(', ')+' m'+(c.width?' · 宽 '+c.width+' 米':''))),
        action('导出蓝图',()=>plan({action:'export',...source(b)})),
        action('编辑原蓝图',()=>checkout(latest(project(),b.id))),
        action('预览更新至此版',()=>plan({action:'update',...source(b)}))));
    return b;
  }

  function samplePanel() {
    const floors=views(project()).filter(f=>!f.isRoof);
    const selected=s.points ? '已框选 '+s.points.length+' 个顶点' : s.ids.length ? '已选择 '+s.ids.length+' 件' : '在画布框选，或从“选择”工具带入多选。';
    const rows=[select('选区轮廓',{rectangle:'矩形框选',polygon:'多边形',freehand:'手绘闭合'},'shape',()=>{ui.clear();refresh();}),
      note(selected),input('蓝图名称','name'),select('取样范围',{all:'整栋与所有层',current:'当前层',some:'指定楼层'},'scope')];
    if(s.scope==='some') rows.push(...options(labels(floors,f=>f.id,f=>f.label),s.levels));
    rows.push(select('跨界处理',{exclude:'排除不完整建筑',expand:'扩选完整建筑',clip:'裁切并留接点'},'boundary'),
      fold('内容与接点',input('标签（空格分隔）','tags'),...options(types,s.kinds),
        fold('地块类型',...options(terrainTypes,s.terrains)),
        toggle('指定入口','entrance'),xy('入口',s.entry),
        select('道路接点',{none:'不指定',x:'东西两侧',y:'南北两侧'},'road',()=>{s.shift=0;refresh();}),
        ...s.road==='none'?[]:[num('道路净宽（米）',s,'width',.05),
          num(s.road==='x'?'偏移（米，向下为正）':'偏移（米，向右为正）',s,'shift',-10000)]));
    function save(copy,linked) {
      const selected=(obj,filters)=>Object.keys(obj).filter(k=>filters[k]!==false);
      const request={action:'sample',blueprintId:newId('bp'),name:s.name || '区域蓝图 '+(library().length+1),
        tags:s.tags.split(/\s+/).filter(Boolean),boundary:s.boundary,linkOriginal:!!linked,
        ...(s.points?{points:s.points}:{ids:s.ids}),
        kinds:selected(types,s.kinds),terrains:selected(terrainTypes,s.terrains)};
      if(s.scope==='current') {
        if(floors.some(f=>f.id===studio.floor)) request.floorIds=[studio.floor];
        else {request.kinds=['ground'];request.terrains=['roof'];}
      }
      if(s.scope==='some') request.floorIds=floors.filter(f=>s.levels[f.id]!==false).map(f=>f.id);
      if(s.entrance) request.entrance=s.entry;
      const points=s.points || project().objects.filter(o=>s.ids.includes(o.id) && !o.wallId)
        .flatMap(o=>o.points || (o.at?[o.at]:[o.start,o.end]));
      if(!points.length && (copy || s.road!=='none')) return status('请先选中墙或地块。',true);
      const [[x,u],[y,v]]=extent(points);
      if(s.road!=='none') {
        const across=s.road==='x';
        if(Math.abs(s.shift)*2>(across?v-y:u-x)) return status('道路接点超出选区，请调整偏移。',true);
        request.connectors=(across?[x,u].map(a=>[a,(y+v)/2+s.shift]):[y,v].map(a=>[(x+u)/2+s.shift,a]))
          .map(at=>({kind:'road',at,width:s.width}));
      }
      if(!copy) return plan(request);
      const temp={id:request.blueprintId,version:1,width:u-x,height:v-y,meters:project().grid.meters,
        bounds:[0,0,u-x,v-y],request};
      s.linked=linked;s.temp=temp;s.mode='place';s.layout='row';s.count=s.columns=1;pick(temp);
      s.anchor=[u,y];refresh();ui.top();
    }
    const none=!s.points && !s.ids.length;
    rows.push(toggle('原件也跟随蓝图','original'),button('预览保存蓝图',()=>save(false,s.original),none),
      pair(action('独立复制',()=>save(true,false)),action('关联复制',()=>save(true,true))));
    return rows;
  }
  function orientation() {
    return pair(select('旋转',turns,'turn'),toggle('水平镜像','mirror',ui.redraw));
  }
  function placePanel(rows,b) {
    rows.push(select('放置方式',{row:'单次或成排',sites:'连续点放',path:'沿折线重复'},'layout',()=>{ui.clear();refresh();}),
      orientation(),select('格距变化',{meters:'保留实际尺寸',cells:'保留格数（缩放）'},'scaleMode'),
      toggle('关联蓝图','linked'));
    const floors=views(project()).filter(f=>!f.isRoof);
    const single=b.objects && new Set(b.objects.map(levelOf)).size===1 && floors.length>1;
    if(single) rows.push(select('放置楼层',{'':'沿用原层',...labels(floors,f=>f.id,f=>f.label)},'targetFloorId',null));
    if(s.layout==='row') rows.push(note('点击画布选择起点。步距是相邻锚点的距离，单位为米。'),
      xy('锚点',s.anchor),pair(num('放置数量',s,'count',1,500,1),num('每排列数',s,'columns',1,500,1)),xy('步距',s.step,-10000));
    if(s.layout==='sites') rows.push(note('逐次点击落点，已选 '+s.sites.length+' 处。'),
      action('撤回上一个点',()=>{s.sites.pop();refresh();}));
    if(s.layout==='path') rows.push(note('单击绘制折线，按 Enter 完成。'),num('锚点间距（米）',s,'spacing',.05));
    function preview() {
      const spec={action:'place',...source(b),turn:s.turn,mirror:s.mirror,linked:s.linked,scaleMode:s.scaleMode};
      if(single && s.targetFloorId) spec.targetFloorId=s.targetFloorId;
      const requests=s.temp?[s.temp.request]:[];
      if(s.layout==='sites') for (const anchor of s.sites) requests.push({...spec,anchor,batchId:newId('row')});
      else requests.push({...spec,batchId:newId('row'),...(s.layout==='path'?{path:s.path,spacing:s.spacing}:
        {anchor:s.anchor,count:s.count,columns:s.columns,step:s.step})});
      return plan(requests.length===1?requests[0]:batch(requests));
    }
    rows.push(button('预览放置',preview,s.layout==='sites' && !s.sites.length || s.layout==='path' && !s.path));
  }
  function chooseInstance(i) {
    s.mode='instance';s.instance=i.id;s.lot=null;s.object=null;s.subset={};details=null;
  }
  function only(i,id) {
    const item=project().objects.find(o=>o.id===id);
    lot=s.lot || item?.buildingId || i.buildingIds[0];
    const selected=item && (!lot || item.buildingId===lot) ? item : project().objects.find(o=>o.buildingId===lot);
    if(selected) studio.locate({id:selected.id,name:'只改这栋'});
    else choose('select');
  }
  function instancePanel() {
    const instances=all();
    if(!instances.length) return [note('请先放置一份蓝图，或到“查找同源副本”补关联。')];
    const i=instances.find(v=>v.id===s.instance) || instances[0];
    const same=instances.filter(v=>v.blueprintId===i.blueprintId && v.linked);
    const instanceId=s.instance=i.id,b=latest(project(),i.blueprintId);
    const from={instanceId};
    if(!i.buildingIds.includes(s.lot)) s.lot=i.buildingIds[0];
    const items=project().objects.filter(o=>owns(i,o.id) || o.buildingId && o.buildingId===s.lot);
    const item=items.find(o=>o.id===s.object) || items.find(o=>o.buildingId===s.lot) || items[0];
    const rows=[note('点击画布选一户，双击进入单改。'),
      select('关联实例',labels(instances,o=>o.id,labelInstance),'instance',()=>{
        chooseInstance(instances.find(o=>o.id===s.instance));refresh();
      }),
      hint(b.name+' · 最新 v'+b.version+' · '+same.length+' 份关联',i.id),
      pair(action('只改这栋',()=>only(i,item?.id)),action('编辑原蓝图',()=>checkout(b)))];
    if(i.parentId) rows.push(action('回到所属街段',()=>{chooseInstance(instances.find(v=>v.id===i.parentId));refresh();}));
    if(i.linked) {
      rows.push(button('预览联动更新',()=>plan({action:'update',...source(b)})),
        fold('选择更新范围',...same.map(a=>check(labelInstance(a),s.subset[a.id],v=>{s.subset[a.id]=v;})),
          action('仅更新勾选项',()=>{
            const ids=same.filter(v=>s.subset[v.id]).map(v=>v.id);
            if(ids.length) plan({action:'update',...source(b),instanceIds:ids});
            else status('请先勾选楼栋。',true);
          })),
        pair(action(i.pinned?'解除版本固定':'固定当前版本',()=>plan({action:'pin',...from,pinned:!i.pinned})),
          action('转为独立副本',()=>plan({action:'unlink',...from}))),
        action('查看本地改动',()=>plan({action:'inspect',...from})));
      if(details?.report) rows.push(...changes(details.report.changes));
      if(item) {
        s.object=item.id;
        const props=Object.keys(item).filter(k=>!['id','kind','buildingId','wallId','fixtureId','floorId'].includes(k));
        if(!props.includes(s.property)) s.property=props[0];
        const prop=()=>({...from,objectId:s.object,field:s.property});
        rows.push(fold('固定或恢复单项',
          select('对象',labels(items,o=>o.id,objectLabel),'object',refresh),
          select('单项',labels(props,k=>k,fieldName),'property',null),
          pair(action('固定本地值',()=>plan({action:'pin',...prop(),pinned:true})),
            action('恢复跟随',()=>plan({action:'reset',...prop()})))));
      }
    } else rows.push(action('关联到蓝图',()=>plan({action:'link',...from})));
    const parent=instances.find(v=>v.id===i.parentId) || i;
    const choices=library().filter(v=>!v.children.length && v.objects.some(o=>o.terrain==='slab'));
    if(i.buildingIds.length && choices.length) {
      if(!choices.some(v=>key(v)===s.choice)) s.choice=key(choices.at(-1));
      const target=()=>({instanceId:parent.id,buildingId:s.lot});
      rows.push(fold('替换或还原这一户',
        select('替换位置',labels(i.buildingIds,k=>k,k=>'第 '+addresses.get(k)+' 户'),'lot',()=>{
          s.object=null;refresh();
        }),
        select('替换蓝图',labels(choices,key,title),'choice',null),
        select('替换方式',{full:'整栋替换',interior:'保留外墙换内部',facade:'只换外观'},'replace',null),
        button('预览替换',()=>plan({action:'replace',...target(),...source(choices.find(b=>key(b)===s.choice)),mode:s.replace})),
        action('还原该户',()=>plan({action:'restore',...target()}))));
    }
    return rows;
  }
  function changes(changes=[]) {
    if(!changes.length) return [note('没有本地改动。')];
    return changes.map(c=>fold(c.name+' · '+c.label+' · '+c.fields.map(k=>fieldName(k)+(c.pinned?.includes(k)?'（已固定）':'')).join('、'),
      action('定位改动',()=>highlight(c)),...c.fields.map(k=>action('恢复跟随 · '+fieldName(k),
        ()=>append({action:'reset',instanceId:c.instanceId,objectId:c.id,field:k})))));
  }
  function append(step) {
    const first=data()?.request;
    return plan(first?batch([...(first.requests || [first]),step]):step);
  }
  function linkPanel(rows,b) {
    rows.push(button('查找同源副本',()=>plan({action:'discover',...source(b)})));
    const list=details?.candidates;
    if(list) rows.push(note('可确认来源 '+list.length+' 份。关联不会改动现场对象。'),
      ...list.map(c=>titled(c.name+' · v'+c.version,c.id,()=>plan(c.request))));
    if(list?.length>1) rows.push(button('预览全部关联',()=>plan(batch(list.map(c=>c.request)))));
    const items=b.objects;
    if(!items.some(o=>o.id===s.source)) s.source=items[0]?.id;
    rows.push(fold('手动对应旧副本',
      note('指定原版和锚点，逐件选择对应对象。无法确认时请保留独立。'),
      xy('原锚点',s.anchor),orientation(),
      select('蓝图对象',labels(items,o=>o.id,o=>objectLabel(o)+(s.mapping[o.id]?' ✓':'')),'source',refresh),
      field('工程对象',selectBox('工程对象',{'':'待指定',...labels(project().objects.filter(o=>
        o.kind===items.find(a=>a.id===s.source)?.kind),o=>o.id,o=>objectLabel(o)+' · '+o.id)},
        s.mapping[s.source] || '',id=>{if(id) s.mapping[s.source]=id;else delete s.mapping[s.source];})),
      action('预览补关联',()=>plan({action:'relink',...source(b),anchor:s.anchor,mirror:s.mirror,turn:s.turn,mapping:s.mapping}))));
  }
  function locate(row) {
    if(row.at || row.anchor) ui.focus(row.at || row.anchor);
    else studio.locate(row);
  }
  function highlight(row) {
    const active=data() || details;
    active.conflict=row;
    const o=row.local || row.before || row.next;
    if(o) studio.showFloor(viewOf(o));
    refresh();
    if(o?.at || o?.start || o?.points) ui.focus(o.at || o.start || o.points[0]);
    else if(o?.wallId) locate({id:o.wallId});
    else locate({anchor:all().find(i=>i.id===row.instanceId)?.anchor});
  }
  function previewPanel(p) {
    const {preview,report:r,check:result,request}=p;
    const {conflicts=[],summary,capacity:c,lots:lotList=[]}=r;
    const lots=new Map(lotList.map(l=>[l.id,l.label]));
    const instances=new Map(lotList.filter(l=>l.direct).map(l=>[l.instanceId,l.label+' · '+l.name]));
    const human=text=>text.replace(/[a-z][a-z0-9-]+/g,k=>lots.get(k) || instances.get(k) || k);
    const {checked,stairs,objects,lights,slots}=result.counts;
    const rows=[
      note('当前候选 · '+objects+' 件 · '+lights+' 盏灯 · 梯段双向 '+(checked||0)+' / '+(stairs||0)+' · 出生位 '+(slots||0)),
      pair(action('取消预览',studio.cancelPlan),button('确认应用',apply,!preview.ok || !!p.pending)),
      action('保存放置清单',()=>file('blueprint-plan',request))];
    if(summary && Object.values(summary).some(Boolean)) rows.push(note('可更新 '+summary.eligible+' 份，保留手改 '+summary.modified+' 份，待处理 '+summary.conflicts+
      ' 份，已固定 '+summary.pinned+' 份。'));
    if(r.skipped?.length) rows.push(note('暂缓 '+r.skipped.map(a=>a.name || a.id || a).join('、')));
    if(conflicts.length) {
      rows.push(note('虚线标记 · 灰色原位，橙色本栋，青色新版。定位后可选择处理方式。'));
      const resolutions=p.pending || {};
      function review(choices={}) {
        const patch=r=>r.action!=='update'?r:{...r,resolutions:{...r.resolutions,...resolutions,...choices}};
        return plan(request.requests ? {...request,requests:request.requests.map(patch)} : patch(request));
      }
      const dirty=()=>{
        p.pending=resolutions;
        rows[1].lastElementChild.disabled=true;
        status('冲突处理已改变，请重新核对。');
      };
      const resolve=(k,v)=>{resolutions[k]=v;dirty();};
      const groups=new Map();
      for(const c of conflicts) if(c.field!=='结构') {
        const kind=types[(c.local || c.next || c.before)?.kind] || '物件';
        const name=kind+(['start','end','points','at','offset'].includes(c.field)?'位置':fieldName(c.field));
        if(!groups.has(name)) groups.set(name,[]);
        groups.get(name).push(c.key);
      }
      for(const [name,keys] of groups) if(keys.length>1) {
        const group=(text,value)=>action(text,()=>review(Object.fromEntries(keys.map(k=>[k,value]))));
        rows.push(note(name+' · '+keys.length+' 处同类冲突'),
          pair(group('同类保留本栋','local'),group('同类采用新版','master')));
      }
      for(const c of conflicts) {
        const instance=all().find(i=>i.id===c.instanceId);
        const label=instance ? labelInstance(instance)+' · '+c.message.replace(instance.name+' · ','') : human(c.message);
        rows.push(titled(label,c.id,()=>highlight(c)));
        if(c.field==='结构') rows.push(note('本次暂缓这栋。请先手动调整结构，再重新预览。'));
        else rows.push(field('冲突处理',selectBox('冲突处理',resolution,resolutions[c.key] || 'skip',v=>resolve(c.key,v))));
        if(instance) rows.push(action('手动调整',()=>{studio.cancelPlan();chooseInstance(instance);only(instance,c.id);}));
      }
      if(groups.size) rows.push(button('重新核对',()=>review()));
    }
    for(const seam of preview.seams || []) {
      rows.push(action(seam.message,()=>locate(seam)));
      if(seam.otherId && seam.id && /共墙重复|灯光位置重复/.test(seam.message)) {
        const fix=(keepId,removeId)=>append({action:'seam',keepId,removeId});
        rows.push(pair(action('保留前者',()=>fix(seam.id,seam.otherId)),action('保留后者',()=>fix(seam.otherId,seam.id))));
      }
    }
    if(result.issues.length) rows.push(...result.issues.map(i=>action((i.path?.join(' · ') || '')+' '+i.name+' · '+i.message,()=>locate(i))));
    rows.push(...r.notes.map(t=>hint(human(t),t)));
    if(r.changes?.length) rows.push(fold('保留的手改 · '+r.changes.length,...changes(r.changes)));
    if(r.updates?.length) rows.push(fold('查看新旧位置 · '+r.updates.length,
        ...r.updates.map(u=>titled(human(u.instanceId)+' · '+((u.local || u.next || u.before)?.label || '物件'),u.id,()=>highlight(u)))));
    if(preview.placements?.length) rows.push(fold('放置与入口 · '+preview.placements.length,
      ...preview.placements.map(a=>titled((instances.get(a.id) || a.name)+' · v'+a.version+' · '+a.anchor.join(', ')+' · '+(a.turn*90+(a.angle || 0))+'°'+(a.mirror?' 镜像':''),a.id,()=>locate(a)))));
    if(c) rows.push(fold('全图与分层用量',note('单场景 '+c.objects+' / '+c.limits.objects+' 件 · '+c.lights+' / '+c.limits.lights+' 盏灯'),
      note(c.images+' / '+c.limits.images+' 张图片 · '+(c.imageBytes/1048576).toFixed(2)+' MiB'),
      ...c.floors.map(f=>note((f.name || f.id)+' · '+f.objects+' 件 · '+f.lights+' 灯'))));
    return rows;
  }
  function panel() {
    if(prior!==project()) {details=null;prior=project();addresses=buildingAddresses(prior);}
    if(data()) return previewPanel(data());
    const rows=[select('蓝图操作',modes,'mode',()=>mode(s.mode))];
    if(s.mode==='sample') rows.push(...samplePanel());
    else if(s.mode==='instance') rows.push(...instancePanel());
    else {
      const b=libraryPanel(rows);
      if(b) (s.mode==='place'?placePanel:linkPanel)(rows,b);
    }
    rows.push(pair(action('导入蓝图',()=>load(true)),action('载入清单',()=>load(false))));
    return rows;
  }
  function hover(anchor) {
    const b=selectedBlueprint();
    if(!b || s.mode!=='place' || s.layout==='path') return [];
    return Array.from({length:s.layout==='sites'?1:s.count},(_,n)=>placementOutline(b,s,
      [anchor[0]+n%s.columns*s.step[0],anchor[1]+Math.floor(n/s.columns)*s.step[1]],project().grid.meters));
  }
  function guides() {
    const p=data() || (s.mode==='instance' && details?.conflict ? details:null);
    if(!p) {
      if(s.mode==='sample') return s.points?[{points:s.points}]:project().objects.filter(o=>s.ids.includes(o.id) && viewOf(o)===studio.floor)
        .map(o=>({at:o.at,points:!o.at && outline(o,project().objects.find(w=>w.id===o.wallId),project().grid)}));
      if(s.mode!=='place') return [];
      if(s.layout==='path') return s.path?[{line:true,points:s.path}]:[];
      return (s.layout==='sites'?s.sites:[s.anchor]).flatMap(at=>hover(at).map(points=>({points})));
    }
    const marks=(p.preview.placements || []).map(i=>({points:i.points,at:i.entrance || i.anchor}));
    if(p.request?.action==='sample') {
      const b=p.blueprint;
      if(b) {
        const objectIds=new Set(b.objects.map(o=>o.id));
        for(const o of project().objects) if(objectIds.has(o.id) && viewOf(o)===studio.floor)
          marks.push({at:o.at,points:!o.at && outline(o,project().objects.find(w=>w.id===o.wallId),project().grid)});
      }
    }
    for(const m of p.preview.seams || []) if(m.at) marks.push({at:m.at,color:'#b8212b'});
    if(p.conflict) for(const [k,color] of [['before','#626979'],['local','#c75f1e'],['next','#00787e']]) {
      const o=p.conflict[k];
      if(!o?.kind || viewOf(o)!==studio.floor) continue;
      const host=o.wallId && p.project.objects.find(w=>w.id===o.wallId);
      if(!o.wallId || host) marks.push({color,at:o.at,points:!o.at && outline(o,host,p.project.grid)});
    }
    return marks;
  }
  return {reset,enter,panel,guides,hover,
    local(id) {
      const i=owner(id);
      if(i && i.buildingIds.length) {chooseInstance(i);only(i,id);}
    },
    get lot(){return lot;},
    get shape(){return s.mode==='sample'?s.shape:s.mode==='place' && s.layout==='path'?'polyline':null;},
    scope(){
      if(lot && !project().objects.some(o=>o.buildingId===lot)) lot=null;
      return lot?[titled('退出单改',lot,()=>{lot=null;choose('blueprint');})]:[];
    },
    stroke(points) {
      if(s.mode==='sample') {s.points=points;s.ids=[];}
      else s.path=points;
      refresh();return true;
    },
    click(point,id,count) {
      if(s.mode==='instance') {
        const instance=owner(id);
        if(!instance) return status('请点击蓝图中的建筑或对象。');
        chooseInstance(instance);
        s.object=id;s.lot=project().objects.find(o=>o.id===id)?.buildingId;
        const now=performance.now();
        if(count===2 || last?.id===id && now-last.time<400) {last=null;return only(instance,id);}
        last={id,time:now};
      } else if(s.mode==='place' && s.layout==='sites') {
        if(count===2) return;
        s.sites.push(point);
      } else s.anchor=point;
      refresh();
    },
  };
}
