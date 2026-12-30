import { floorStrip } from '../ui/floor-strip.js';
import { views,levelOf,viewOf,STREET,ROOF,floorProject } from './storeys.js';
import { newId,alongWall,outline } from './project.js';
import { centerOf,objectLabel } from './objects.js';
import { alignOpening } from './openings.js';

const names = {generate:'批量生成楼层',copy:'整栋复制',level:'层高与增删',sync:'母版与单改',inspect:'建筑检查'};
const fixtures = {lamp:'灯盏',campfire:'篝火',flame:'火苗'};
const flights = {straight:'直跑',return:'折返'};
const sizes = {1:'1 米',5:'5 米',10:'10 米',20:'20 米'};
const actions = {walk:'步行',place:'放置角色',toggle:'开关门窗',vault:'翻窗',blast:'范围破坏',pit:'挖坑',restore:'修复物件'};
export const fieldNames = {open:'开关',lift:'升降闸',slide:'侧滑石屏',start:'起点',end:'终点',offset:'位置',at:'位置',points:'轮廓',label:'名称',
  width:'净宽',height:'高度',material:'材质',thickness:'厚度',bright:'强光',dim:'微光',color:'颜色',lit:'照明',
  alternate:'另一状态',leaf:'门扇',size:'灯具尺寸',bolted:'初始上锁',liquid:'流体',texture:'贴图',textureMode:'贴图方式',tileSize:'纹宽',tileAngle:'旋转',tileOrigin:'纹理原点',ruin:'废墟',underlay:'底材',
  look:'外观',backdrop:'底图',offsetXY:'偏移',floorId:'楼层',buildingId:'楼栋',locked:'锁定',kind:'种类',wallId:'宿主墙',
  preset:'灯具',fixtureId:'宿主',mountHeight:'悬挂高度',rise:'梯型',returnGap:'折返间隔',disabled:'封闭',
  elevation:'标高',waterLevel:'水位',difficult:'困难地形',terrain:'地形',trunk:'树干',note:'提示',holes:'内孔',islands:'分区',feather:'过渡'};

export function editorStudio(ui,fetchImpl) {
  const {project,el,number,field,fields,note,pair,action,check,selectBox,edit,refresh,choose,status} = ui;
  let floor=STREET, locked, requestId=0, pending=false, mode='generate', source, link;
  let preview, results, trial, snapshot, markers={},lastProject;
  const rail = floorStrip(document,switchTo,() => run({view:null}));
  const lamp = {preset:'campfire',bright:9,dim:18,color:'#ffaf4f',lit:true,mountHeight:.6};
  const stair = {width:1.5,rise:'straight',returnGap:.3};
  const settings = {first:2,last:2,count:1,columns:1,x:10,y:10,turn:0,roof:true,linked:true,diameter:1,
    role:false,light:true,action:'walk',radius:1.5,shape:'circle',heading:0,bridge:'auto'};
  const active = () => preview ? {...project(),...preview.patch} : project();
  const textInput = (label,value,change) => el('input',{type:'text','aria-label':label,value,maxlength:60,onchange:e => change(e.target.value.trim())});
  const select = (title,options,obj,key,after) => field(title,selectBox(title,options,String(obj[key]),value => {
    obj[key]=typeof obj[key]==='number' ? Number(value) : value; after?.();
  }));
  const num = (label,o,k,min,max,step='any') => field(label,number(label,o[k],min,max,step,v => {o[k]=v;}));
  const toggle = (label,o,k,fn) => check(label,o[k],v => {o[k]=v;fn?.();});
  function ready() {
    if (pending || ui.busy()) {
      status('请先完成或取消当前笔迹与操作。',true); return false;
    }
    return true;
  }
  function switchTo(id) {
    if (!ready()) return;
    if (trial) {
      if (settings.role && id!==trial.data.tokens.find(t => t.id===trial.token)?.floorId)
        return status('角色视角限当前所在层。',true);
      return run({view:id});
    }
    floor=id; source=null;
    if (preview) preview.ghost=null;
    ui.deselect();
    refresh();
    status(locked && locked!==id ? '仅浏览。请返回锁定层或解除锁定。' : '已切换浏览层。');
  }
  function reset() {
    requestId++; pending=false;
    floor=STREET; mode='generate'; markers={};
    locked=source=link=preview=results=trial=snapshot=null;
  }
  function state(p) {
    const slice=floorProject(p,floor);
    if (trial) slice.objects=slice.objects.map(o => Object.hasOwn(trial.data.open,o.id)
      ? {...o,open:trial.data.open[o.id]} : o);
    return {project:slice,whole:p,floor,markers,ghost:preview?.ghost,trial:trial && {...trial.data,token:trial.token,...settings,interact},
      blocked:!!(preview || locked && locked!==floor),stage:trial ? 'trial' : null};
  }
  function update() {
    if (lastProject!==project()) {lastProject=project(); results=null;}
    let list=views(active());
    if (!list.some(f => f.id===floor)) floor=STREET;
    if (!list.some(f => f.id===locked)) locked=null;
    const pin=trial?.data.tokens.find(t => t.id===trial.token)?.floorId;
    if (trial && settings.role) list=list.filter(f => f.id===pin);
    rail.update(list,floor,pin);
    return state(active()).project;
  }
  async function call(req,accept) {
    if (!ready()) return;
    const p=project(), stamp=++requestId;
    pending=true;
    status('正在本机检查楼层、通行与支撑…');
    try {
      // No image bytes are needed to check collision or rehearsal state.
      const response=await fetchImpl('/api/manage/maps/studio',{method:'POST',credentials:'same-origin',
        headers:{'content-type':'application/json'},body:JSON.stringify({
          project:{...p,images:p.images?.map(a => ({...a,data:'AA=='}))},request:{diameter:settings.diameter,...req}
        })});
      const data=await response.json();
      if (stamp!==requestId || !ui.dialog().open || project()!==p) return;
      if (!response.ok) throw new Error(data.message || '检查失败。');
      pending=false;
      accept(data);
    } catch (e) { if (stamp===requestId) status(e.message,true); }
    finally { if (stamp===requestId) pending=false; }
  }
  function plan(req) {
    if (locked) return status('请先解锁编辑层。',true);
    call(req,data => {
      if (data.patch) preview={...data,back:floor};
      results=data;
      refresh(); ui.top();
      status(data.patch ? '预览中，尚未写入工程。可切换楼层核对。' : '已按实际通行规则检查完成。');
    });
  }
  function cancelPlan() {
    if (preview) floor=preview.back;
    preview=results=null; refresh();
    ui.trim();
  }
  function confirmPlan() {
    const patch=preview.patch;
    preview=results=null;
    edit(h => h.apply(patch)); ui.top();
    status('已应用，可整步撤销。');
  }
  function locate(row) {
    const p=active(), item=p.objects.find(o => o.id===row.id);
    const recorded=p.links?.find(l=>l.id===row.linkId)?.entries || [];
    const find=id=>p.objects.find(o=>o.id===id) || recorded.find(e=>e.base.id===id)?.base;
    const target=item || row.id && find(row.id);
    const wall=target?.wallId && find(target.wallId);
    floor=target ? viewOf(target) : row.floorId || STREET;
    if (preview) preview.ghost=!item && target && (!target.wallId || wall)
      ? {at:target.at,points:!target.at && outline(target,wall,p.grid)} : null;
    if (!preview) choose('select',item?.id);
    else {ui.deselect(item?.id); refresh();}
    if (target && (!target.wallId || wall)) ui.focus(wall ? alongWall(wall,target.offset) : centerOf(target));
    status(preview?.ghost ? '虚线标出已删除物件的原位置。' : row.message || row.name);
  }
  function report() {
    const {counts:c,issues,floors,report:r}=results;
    const items=[note(c.floors+' 层 · '+c.objects+' 个对象 · '+c.lights+' 盏灯 · '+c.images+' 张图片'),
      note(c.paired ? '配对装配通过 · '+c.openings+' 处门窗 · '+c.slots+' 个出生位' : (c.checked ?? 0)+' / '+(c.stairs ?? 0)+' 段楼梯双向通过 · '+(c.slots ?? 0)+' 个出生位')];
    if (r) items.push(note('共变更 '+r.changed+' 项，保留 '+r.changes.length+' 处单改。'+
      (r.skipped.length ? '跳过 '+r.skipped.join('、')+'。' : '')), ...r.notes.map(note),
      pair(action('取消预览',cancelPlan),action('确认应用',confirmPlan,null,{primary:true})));
    const detail = (title,rows) => el('details',{},[el('summary',{text:title}),fields(...rows)]);
    if (r) {
      items.push(detail('楼层与连接',floors.map(f => action(f.label+' · '+f.baseElevationMeters+' 米',() => switchTo(f.id)))));
      if (r.changes.length) items.push(detail('保留的单改',r.changes.map(d => pair(
        action(d.name+' · '+d.label+' '+[...new Set(d.fields.map(f=>fieldNames[f]||f))].join('、'),() => locate(d)),
        action('恢复跟随',() => {cancelPlan();plan({action:'reset',objectId:d.id,linkId:d.linkId});})))));
    }
    if (!issues.length) items.push(note('未发现通行或支撑问题。'));
    else items.push(note('需检查 '+issues.length+' 处，点击定位。'),...issues.map(i => action(
      (floors.find(f => f.id===i.floorId)?.label || '')+' '+i.name+' · '+i.message,() => locate(i))));
    return items;
  }

  function building() {
    if (preview) return report();
    const p=project(), list=views(p);
    const current=list.find(f => f.id===floor);
    const blocks=p.objects.filter(o => viewOf(o)===floor && o.terrain==='slab');
    const selected=ui.read().selected;
    if (blocks.some(o => o.id===selected)) source=selected;
    else if (!blocks.some(o => o.id===source)) source=blocks[0]?.id;
    const items=[field('建筑操作',selectBox('建筑操作',names,mode,v => {mode=v;results=null;refresh();}))];
    if (mode==='inspect') {
      items.push(select('棋子直径',sizes,settings,'diameter'),action('检查当前工程',() => plan({action:'inspect'}),null,{primary:true}));
      for (const [key,name] of [['collision','碰撞与通行'],['vision','视野遮挡'],['support','楼板与承重'],['lighting','光照范围'],['damage','可破坏范围']])
        items.push(toggle(name,markers,key,ui.redraw));
      if (results) items.push(...report());
      return items;
    }
    if (mode==='sync') {
      const links=p.links || [], all={'':'全部关联'};
      if (!links.length) return [...items,note('批量生成楼层或整栋复制时勾选跟随更新，即可在这里同步。')];
      for (const l of links) all[l.id]=(l.kind==='floor' ? '标准层 · ' : '建筑 · ')+l.name;
      if (!all[link]) link='';
      items.push(field('更新范围',selectBox('更新范围',all,link,v => {link=v;refresh();})),
        note('默认保留单独修改、增加和删除的物件。在预览里可以逐项恢复跟随。'),
        action('预览同步',() => plan({action:'sync',linkId:link}),null,{primary:true}));
      const l=links.find(i => i.id===link);
      if (l) {
        items.push(action('定位母版',() => locate({id:l.source,name:'母版'})));
        if (l.kind==='building') items.push(action('整栋旋转 90°',() => plan({action:'turn',linkId:link})));
        items.push(action('解除关联',() => plan({action:'unlink',linkId:link})));
      }
      return items;
    }
    if (floor===ROOF) return [...items,note('请选择下方楼层来编辑建筑。')];
    const params={height:current.height,name:current.name || '',floorId:floor};
    if (mode==='level') {
      items.push(field('本层名称',textInput('本层名称',params.name,v => {params.name=v;})),
        num('层高（米）',params,'height',.5,50),
        action('预览层高与名称',() => plan({...params,action:'rename'})),
        pair(action('上方插层',() => plan({...params,action:'insert'})),
          action('下方插层',() => plan({...params,action:'insert',below:true}))),
        action('删除本层',() => plan({...params,action:'delete'}),null,{disabled:floor===STREET}),
        note('插层复制本层的楼板和房间，保留原有楼层编号关联。首层下方为 B1。'));
      return items;
    }
    items.push(action('画楼板',ui.slab));
    if (!source) return [...items,note('先画出一栋楼的范围。也可以把已有地块的地形改为楼板。')];
    items.push(field('来源楼板',selectBox('来源楼板',Object.fromEntries(blocks.map((o,i) =>
      [o.id,(i+1)+' · '+(o.label || '楼板')])),source,v => {source=v;ui.deselect(v);refresh();})));
    if (mode==='generate') {
      if (settings.source!==current.id) {
        settings.source=current.id; settings.first=settings.last=Math.max(1,current.n+1);
      }
      items.push(pair(num('起始层',settings,'first',1,64,1),num('终止层',settings,'last',1,64,1)),
        num('新层层高（米）',params,'height',.5,50),toggle('自动盖顶',settings,'roof'),toggle('跟随标准层更新',settings,'linked'),
        note('仅复制楼板内的物件。已占用的楼层自动跳过。'),
        action('预览生成',() => plan({...settings,action:'generate',source,height:params.height}),null,{primary:true}),
        pair(action('添加地下室',() => plan({action:'generate',source,first:0,last:0,roof:false,linked:settings.linked,height:params.height})),
          action('独立屋顶',() => plan({action:'roof',source}))));
    } else {
      items.push(pair(num('新增栋数',settings,'count',1,100,1),num('每排列数',settings,'columns',1,100,1)),
        pair(num('横移（格）',settings,'x',-256,256),num('纵移（格）',settings,'y',-256,256)),
        select('转向',{0:'原方向',1:'90°',2:'180°',3:'270°'},settings,'turn'),
        toggle('跟随母版更新',settings,'linked'),note('从原楼横移一份开始，每排向下错开指定格数。负数向左或向上。'),
        action('预览整栋复制',() => plan({...settings,action:'copy',source,
          gridAxes:true,step:[settings.x*p.grid.meters,settings.y*p.grid.meters]}),null,{primary:true}));
    }
    return items;
  }
  function toolFields(tool,item,patch) {
    const o=item || (tool==='stair' ? stair : lamp);
    const set = k => patch ? patch(k) : value => {o[k]=value;};
    const amount = (label,k,min,max) => field(label,number(label,o[k] ?? .3,min,max,'any',set(k)));
    if (tool==='stair') return [field('楼梯形式',selectBox('楼梯形式',flights,o.rise || 'straight',set('rise'))),
      pair(amount('梯宽（米）','width',.3,20),amount('折返间隔','returnGap',0,20)),
      ...(item ? [check('封闭梯段',o.disabled,set('disabled'))] : []),note('从下层入口拖到上层出口，箭头朝上。生成楼层后接通，顶层不通屋顶。')];
    const items=[field('灯具',selectBox('灯具',fixtures,o.preset,v => {
        if (item) return set('preset')(v);
        const bright={campfire:9,lamp:6,flame:3}[v];
        Object.assign(lamp,{preset:v,bright,dim:bright*2,mountHeight:v==='lamp' ? 1.8 : .6});
        ui.selectTool('light');
      })),
      pair(amount('强光（米）','bright',0,500),amount('微光（米）','dim',0,500)),
      field('距地高度（米）',number('距地高度',o.mountHeight ?? .8,0,50,'any',set('mountHeight'))),
      field('光色',el('input',{type:'color','aria-label':'光色',value:o.color,onchange:e=>set('color')(e.target.value)})),
      check('初始点亮',o.lit,set('lit'))];
    if (item) {
      if (item.texture) items.push(field('灯具尺寸（米）',number('灯具尺寸',o.size ?? (o.preset==='campfire'?.84:.42),.1,6,'any',set('size'))));
      const options={'':'独立灯具'};
      for (const b of floorProject(project(),floor).objects) if (['wall','ground'].includes(b.kind) &&
        !['ruinZone','trigger','roof'].includes(b.terrain)) options[b.id]=(Object.keys(options).length)+' · '+objectLabel(b);
      items.push(field('绑定物件',selectBox('绑定物件',options,item.fixtureId || '',v => set('fixtureId')(v || undefined))));
    }
    return items;
  }
  function align(o) {
    const host=project().objects.find(w => w.id===o.wallId);
    const next=alignOpening(project(),host,o);
    return next.reason ? note(next.reason) : Math.abs(next.shift)<.001 ? note('已对准格心线。') :
      action('沿墙对齐 '+(next.shift>0 ? '+' : '')+next.shift+' 米',() => {
        if (!host.locked) edit(h => h.replace({...o,offset:next.offset}));
        else status('请先解锁宿主墙。',true);
      });
  }
  function place(kind,points,spec) {
    if (kind==='light' && project().objects.some(o => o.kind==='light' && levelOf(o)===floor &&
        Math.hypot(o.at[0]-points[0],o.at[1]-points[1])<.5) &&
        !confirm('这里已有同层光源。仍要再放一盏吗？')) return false;
    return edit(h => {
      const id=newId(kind);
      ui.add(h,kind==='stair' ? {id,kind,...spec||stair,start:points[0],end:points.at(-1)} : {id,kind,...spec||lamp,at:points});
      return id;
    });
  }

  function run(change={}) {
    if (preview || locked || ui.busy()) return status('请先退出预览、解锁并完成当前绘制。',true);
    const next={steps:[],...trial,...change};
    const {steps,token,view,spawnId}=next;
    call({action:'trial',steps,token,view,spawnId,floorId:floor},data => {
      if (!trial) snapshot={floor,...ui.camera()};
      const actor=data.tokens.find(t=>t.id===token) || data.tokens[0];
      if (!actor) settings.role=false;
      trial={steps,token:actor?.id,data,view,spawnId};
      floor=data.floorId;
      refresh();
      status(data.tokens.length ? data.message : '还没有可用出生点，请用放置角色指定位置。');
    });
  }
  function interact(action,id) {
    if (!pending && trial) run({steps:[...trial.steps,{action,id,token:trial.token,floorId:floor}],view:null});
  }
  function attempt(point,target,free) {
    if (pending) return;
    if (target.dataset.pawn) return run({token:target.dataset.pawn,view:null});
    const actor=trial.data.tokens.find(t => t.id===trial.token);
    if (settings.role && actor?.floorId!==floor) return;
    const id=target.dataset.id;
    let cmd=settings.action;
    if (cmd==='walk' && id && project().objects.some(o => o.id===id && (o.wallId||o.openingState))) cmd='toggle';
    const step={token:trial.token,action:cmd,point,id,free,floorId:floor,
      bridge:cmd==='blast' && floor===STREET ? settings.bridge : 'auto',
      shape:settings.shape,radius:settings.radius,heading:settings.heading};
    run({steps:[...trial.steps,step],view:null});
  }
  function stop() {
    requestId++; pending=false;
    trial=null;
    floor=snapshot.floor; ui.camera(snapshot); snapshot=null;
    refresh(); status('已退出试跑，工程保持原样。');
  }
  function trialPanel() {
    const {steps,token,spawnId,data}=trial;
    const rim=data.controls?.find(c=>c.kind==='rim');
    const useRim=()=>{
      if (!rim) return;
      if (rim.climb) return interact('rim');
      settings.action='walk';
      refresh();
      const button=ui.dialog().querySelector('[data-trial-action=jump]');
      button?.focus({preventScroll:true});
      button?.click();
    };
    const nodes=[pair(action('退出试跑',stop,null,{primary:true}),
      action('撤回一步',() => run({steps:steps.slice(0,-1),view:null}),null,{disabled:!steps.length}))];
    const spawns=project().objects.filter(o => o.kind==='spawn');
    if (spawns.length) nodes.push(field('起始位置',selectBox('起始位置',Object.fromEntries(spawns.map((o,i) =>
      [o.id,o.label || '出生点 '+(i+1)])),spawnId || spawns[0].id,v => run({spawnId:v,steps:[],token:null,view:null}))));
    if (data.tokens.length) nodes.push(field('当前棋子',selectBox('当前棋子',Object.fromEntries(data.tokens.map((o,i) =>
      [o.id,'角色 '+(i+1)+' · '+views(project()).find(f => f.id===o.floorId)?.label])),token,v => run({token:v,view:null}))));
    nodes.push(select('棋子直径',sizes,settings,'diameter',() => run({steps:[],token:null,view:null})),
      select('试跑操作',actions,settings,'action',refresh));
    if (['blast','pit'].includes(settings.action)) nodes.push(select('范围形状',{circle:'圆形',sector:'锥形',rectangle:'矩形'},settings,'shape'),
      pair(num('半径 / 长度',settings,'radius',.05,1000),num('方向（°）',settings,'heading',-360,360)));
    if (settings.action==='blast' && floor===STREET && project().objects.some(o=>o.terrain==='bridge'))
      nodes.push(select('桥岸处理',{auto:'随圆心判断',only:'只拆桥面',protect:'保留桥水，只破坏岸上地物',include:'桥岸一起破坏'},settings,'bridge'));
    if (data.tokens.length) nodes.push(toggle('角色视角',settings,'role',() => run({view:null})));
    nodes.push(toggle('显示光照',settings,'light',ui.redraw),
      note('试跑 '+steps.length+' 步 · '+data.tokens.length+' / 6 人 · '+data.lights.length+' 盏灯。步行时点击门窗开关，按 Alt 精确落点。'),
      pair(action('跳坑 / 爬出',useRim,null,{disabled:!rim}),
        action('重新试跑',() => run({steps:[],view:null}))));
    return nodes;
  }
  function gridFields() {
    const g=project().grid;
    const origin=g.origin || [0,0];
    const change = (k,v) => edit(h=>h.apply({grid:{...g,[k]:v}}));
    const input = i => {
      const name='原点 '+(i ? 'Y' : 'X');
      return field(name,number(name,origin[i],-10000,10000,'any',v => change('origin',origin.map((x,j)=>j===i ? v : x))));
    };
    return [pair(input(0),input(1)),field('网格角度',number('网格角度',g.angle || 0,-360,360,'any',v => change('angle',v)))];
  }
  return {rail:rail.bar,lamp,reset,update,state:() => state(active()),align,building,place,toolFields,attempt,trialPanel,gridFields,
    locate, get locked(){return locked;},
    showFloor(id){floor=id;},
    review(plan){preview=plan ? {...plan,patch:plan.project,back:preview?.back || floor} : null;},
    run,stop,cancelPlan,get preview(){return preview;},get trial(){return trial;},get floor(){return floor;},
    lock() {
      const list=views(project());
      if (list.length<2) return [];
      const label=list.find(f=>f.id===(locked || floor))?.label;
      return [check((locked ? '已锁定 ' : '锁定编辑层 ')+label,locked,v => {locked=v ? floor : null;refresh();})];
    },
    selectSource(id) {source=id;mode='generate';choose('building',id);},
    get height() {return views(active()).find(f=>f.id===floor)?.height ?? 3;},
    showRoof() {floor=ROOF;},
    change() {results=null;},
  };
}
