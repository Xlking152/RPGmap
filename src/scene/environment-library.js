import {describeEnvironmentReset} from '../ui/scene-reset.js';
import {openInputDialog,openConfirmDialog} from '../ui/input-dialog.js';

export function mountPresets({api,world,scene,node,action,check,disclosure,row,option,doc,clear,enabled,showPreset}){
  const root=disclosure('开场预设与恢复');
  root.classList.add('section');
  const list=node('select');list.setAttribute('aria-label','环境预设');
  const status=node('p','environment-floor');status.setAttribute('role','status');
  const fields={structures:'构件',terrain:'地表',doors:'门窗',lights:'灯光',shapes:'遮挡'};
  const include=node('div','environment-checks');
  for(const [key,title] of Object.entries(fields)){
    const l=check(title,true);l.firstChild.value=key;include.append(l);
  }
  const input=node('input');input.type='file';input.hidden=true;input.accept='.json';input.setAttribute('aria-label','导入预设文件');
  const selected=()=>world()?.environmentPresets?.find(p=>p.id===list.value);
  const buttons=[];
  let busy=false;
  function refresh(key=list.value){
    const entries=(world()?.environmentPresets||[]).filter(p=>p.data.map.id===scene()?.mapPackage.id&&p.data.map.version===scene()?.mapPackage.version);
    list.replaceChildren(option('','当前环境'),...entries.map(p=>option(p.id,p.name+' · v'+p.revision)));
    if(entries.some(p=>p.id===key))list.value=key;
    for(const [button,need] of buttons)button.disabled=busy||need&&!selected();
    list.disabled=busy;
  }
  list.onchange=()=>{status.textContent='';clear();refresh()};
  const act=(label,fn,need=false)=>{
    const button=action(label,async()=>{
      if(busy||!enabled())return;
      const id=scene().id;
      const active=()=>{if(!enabled()||scene()?.id!==id)throw Error('当前场景已变化。')};
      const send=async(payload,type='scene.environment.preset')=>{
        active();
        await api.world.performOperations([{type,payload:{...payload,sceneId:id}}],
          {source:'environment:preset',render:true});
        active();
      };
      const peek=req=>api.world.previewEnvironment({sceneId:id,preset:req});
      status.textContent='';busy=true;refresh();
      try{
        const result=await fn({send,peek,active,id,p:selected()});
        if(result&&enabled()){status.textContent=result[0];refresh(result[1]||list.value)}
      }catch(e){status.textContent=e.message;api.showToast?.(e.message,'error')}
      finally{busy=false;if(enabled())refresh()}
    });
    buttons.push([button,need]);return button;
  };
  const summary=plan=>['构件','楼层','地表','门窗','灯光','遮挡'].map((label,i)=>label+' '+plan.counts[i]).join(' · ');
  function save(kind){
    return async({p,peek,send,active})=>{
      const fresh=kind==='save'||kind==='copy'||kind==='import';
      const payload={kind,...(fresh?{id:'preset-'+crypto.randomUUID()}:{}),
        ...(!['save','import'].includes(kind)?{presetId:p.id,revision:p.revision}:{})};
      if(kind==='import'){
        const file=input.files?.[0];
        if(!file)return;
        input.value='';
        if(file.size>3*1024*1024)throw Error('文件超过 3 MB。');
        try{payload.data=JSON.parse(await file.text())}catch{throw Error('预设文件格式无效。')}
      }
      const capture=kind==='save'||kind==='replace';
      if(capture)payload.include=Array.from(include.querySelectorAll('input:checked'),el=>el.value);
      const plan=await peek(capture?{include:payload.include}:payload);
      active();
      const name=await openInputDialog(doc,{title:kind==='replace'?'用当前环境更新预设':'保存环境预设',
        message:summary(plan),label:'预设名称',defaultValue:kind==='import'?'导入的预设':kind==='save'?scene().name:p.name+(kind==='copy'?' 副本':'')});
      if(!name?.trim())return;
      await send({...payload,name:name.trim(),guard:plan.guard});
      return ['已保存。新建场景时可选用此预设。',payload.id||p.id];
    };
  }
  function reset(restore){
    return async({p,peek,send,active,id})=>{
      const request={restore,...(restore==='preset'?{presetId:p.id}:{})};
      const {changed:c,conflicts,guard}=await peek(request);
      active();
      if(conflicts.length)throw Error(conflicts.map(q=>q.message).join(' '));
      const changes=describeEnvironmentReset(c);
      const title=restore==='original'?'恢复原始地图':restore==='opening'?'恢复开场环境':'将预设应用到当前场景';
      if(!await openConfirmDialog(doc,{title,danger:true,message:changes+
        '\n重建场景环境，保留角色与战报。执行前建立恢复点。',confirmLabel:'确认恢复'}))return;
      active();
      // Hosted resets create a recovery point in the serialized server write.
      const connected=api.multiplayer?.getStatus?.()?.connected;
      if(!connected&&!await api.world.createSceneRecoveryPoint?.(id,{reason:'scene.environment.reset'}))
        throw Error('未能建立场景恢复点，已取消。');
      clear();
      await send({...request,guard,expectedActiveSceneId:id},'scene.environment.reset');
      api.emit?.('scene:environment-reset',{sceneId:id});
      clear('环境已恢复。');
      return ['环境已恢复。'];
    };
  }
  const importButton=act('确认导入',save('import'));importButton.hidden=true;
  input.onchange=()=>importButton.click();
  root.append(list,status,node('small','','保存当前环境时包含'),include,
    row(act('另存预设',save('save')),act('更新预设',save('replace'),true)),
    row(act('复制',save('copy'),true),act('改名',save('rename'),true),act('预览',async({p,peek,active})=>{
      const preview=await peek({presetId:p.id});active();showPreset(preview);
      return [summary(preview)];
    },true)),
    row(act('导入文件',()=>input.click()),act('导出文件',({p})=>{
      const a=node('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(p.data)],{type:'application/json'}));
      a.download=p.name+'.rpgmap-env.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    },true)),input,importButton,
    row(act('应用所选预设',reset('preset'),true)),row(act('恢复开场',reset('opening')),act('恢复原图',reset('original'))));
  return {root,refresh};
}
