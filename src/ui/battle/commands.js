import { barColor } from '../../actor/hud-layout.js';
import { allowsActionUi } from '../../actions/ui/io.js';
import { cardLabels } from '../cards/controls.js';
import { collectHudResources, readPath } from '../combat-hud-resources.js';
import { actionCounter } from './model.js';

function commandMeters({actor,derived,panel},ruleset) {
  const hud=ruleset.ui?.hud || {};
  const pools=new Map();
  const add=(id,name,raw,editable=false)=>{
    const current=Number(raw.current ?? readPath(derived,raw.path));
    const max=Number(raw.max ?? readPath(derived,raw.maxPath));
    if (!Number.isFinite(current) || !Number.isFinite(max) || max<=0) return;
    pools.set(id,{id,name,current,max,editable,hud:true,icon:raw.icon,glyph:id==='hp'?'pulse':'gem',
      color:barColor(raw.color)?raw.color:'#85bff5'});
  };
  for (const data of hud.primaryResources || []) {
    if (panel?.resources.some(r=>r.id===data.id)) continue;
    const hp=data.id==='hp';
    add(hp?'hp':'resource:'+data.id,data.label,data,!panel || hp && !!ruleset.capabilities?.health);
  }
  if (panel) {
    // Even a declared pool called "hp" is a ruleset resource. It must
    // pass ruleControl, never dispatch a host healing or damage operation.
    for (const pool of panel.resources) add('resource:'+pool.id,pool.label,pool,pool.editable);
  } else {
    collectHudResources(derived,hud).forEach((r,i)=>add('summary:'+i,r.label,r));
    for (const pool of actor.system.runtime?.customResources || []) {
      if (pool.showInHud!==false) add('resource:'+pool.id,pool.name || pool.id,pool,true);
    }
  }
  return [...pools.values()];
}

// Translate a package's declarative menus to the same rows, meters and
// controls as the built-in deck. A package never supplies executable code.
export function commandModel(ctx,ruleset,{groups,primary,macros,menus,worldSettings}) {
  const {actor,derived,panel}=ctx;
  const labels=ruleset.actor?.cardLibrary ? cardLabels(actor.system) : null;
  const showCards=!!(ruleset.actor?.cardLibrary || ruleset.catalogue?.compendium);
  const rows=[],byRef=new Map(),byId=new Map();
  const add=(item,menu={})=>{
    if (!item?.id) return;
    if (byId.has(item.id)) return byId.get(item.id);
    const control=item.hudControl, data=control?.item;
    const held=!control && !item.hudUse && labels?.get(item.id);
    const form=control?.kind==='form';
    const blocked=form ? data.active && '当前形态'
      : control ? control.kind==='skill' && !data.usable && '当前不可施展'
      : !item.hudUse && !item.hudPassive && !item.hudRoll && !allowsActionUi(ruleset,item) && '当前规则不支持此动作';
    const counter=item.hudUse
      ? {count:item.unlimited?'∞':item.charges?.max>0?item.charges.current:item.quantity}
      : control ? {resource:data.cost!=null?data.resourceLabel+' × '+data.cost:''}
      : actionCounter(item,actor,derived,ruleset,worldSettings);
    const row={ref:'command:'+item.id,kind:'command',item,actionId:item.id,blocked:blocked || '',
      type:menu.label || '动作',name:held?.name || item.name || item.label || item.id,
      category:menu.source || 'actions',artId:data?.id || item.id,icon:held?.icon || item.icon || menu.icon,
      detail:showCards && !form && !item.hudUse?item.id:'',pin:!panel && item!==primary?item.id:'',
      description:data?.description,...counter};
    rows.push(row);byRef.set(row.ref,row);byId.set(item.id,row);
    return row;
  };
  const buttons=[];
  const primaryRow=add(primary);
  const appendMenu=(menu,source=menu.source)=>{
    const entries=(groups[source] || []).map(item=>add(item,menu)).filter(Boolean);
    if (primaryRow && (source==='actions' ||
        source===(String(primary.check?.attackType).startsWith('ranged')?'ranged':'melee')) &&
        !entries.includes(primaryRow)) entries.unshift(primaryRow);
    buttons.push({id:menu.id,label:menu.label,icon:menu.icon,rows:entries});
  };
  for (const menu of menus) {
    if (menu.filter?.splitWeapons) {
      appendMenu(menu,'melee');
      appendMenu({id:'__ranged',label:'远程',icon:'sem:combat.ranged.bow'},'ranged');
    } else appendMenu(menu);
  }
  // Older packages may only declare a subset of the secondary menus. Keep
  // all their previously reachable actions on the paginated first tab.
  for (const items of Object.values(groups)) for (const item of items) add(item);
  const pinned=panel?[]:(actor.system.hudPins || []).map(id=>byId.get(id)).filter(Boolean);
  const all=[...new Set([primaryRow,...pinned,...rows].filter(Boolean))];
  buttons.unshift({id:'__all',label:'全部',rows:all});
  if (pinned.length) buttons.push({id:'__pins',label:'置顶',rows:pinned});
  if (!panel && macros.some(Boolean)) buttons.push({id:'__macros',label:'快捷宏',macros:true});
  const badges=(ruleset.ui?.hud?.leftBadges || []).map(entry=>{
    const data=readPath(derived,entry.path);
    const value=typeof data==='object'?data?.value ?? data?.total:data;
    return {...entry,value:value==null || value===''?'—':String(value)};
  });
  const status=Array.isArray(derived.statuses)?derived.statuses.map(s=>({id:s.id,name:s.name || s.id,active:true})):[];
  return {rows,byRef,pinned,menus:buttons,badges,options:{status},meters:commandMeters(ctx,ruleset),
    slots:[],macros,allowMacros:!panel,cardLabel:showCards && actor.system.cardLibrary?.length && (panel?.aliases.cards || '规则卡'),
    title:panel?.forms.find(f=>f.active)?.label || ruleset.title};
}
