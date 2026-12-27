import { HUD_PIN_LIMIT } from '../../actor/hud-layout.js';
import { checkId, createCardInstanceId } from '../../rule-cards/data.js';
import { ruleIconUrl } from '../rule-icon-url.js';
import { LIBRARY_VERSION, LIBRARY_KIND, selectDefinitions } from '../../rule-cards/format.js';
import { recipient, rowState } from '../compendium/transfer.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { hudSkillIndex } from '../../actor/hud-layout.js';

export function readerTarget(ctx) {
  const {api,actor}=ctx;
  if (!api || !actor) return null;
  const id=ctx.token?.id || ctx.tokenId;
  const target=recipient(api,id?'token:'+id:'actor:'+actor.id);
  if (!target || (target.actor.id!==actor.id && target.actorId!==actor.id)) return null;
  return target;
}

export function pinCandidate(m,target) {
  const {ruleset,instance,item,spell,skill,category}=m;
  if (!target || target.synthetic || ruleset.ui?.layout || !ruleset.ui?.hud) return '';
  const sys=target.actor.system;
  const id=instance?.links.find(l=>l.collection==='actions')?.id || spell?.ref || item.id;
  if ((spell || instance || ['actions','spells'].includes(category)) && sys.actions?.some(a=>a.id===id)) {
    const canonical=ruleset.catalogue?.compendium?.canonicalId;
    return sys.hudPins?.find(ref=>ref===id || (canonical?.(ref)===id && !sys.actions.some(a=>a.id===ref))) || id;
  }
  if (skill && ruleset.ui.hud.commandMenus?.some(menu=>menu.filter?.skills)) {
    const id='skill:'+skill.id;
    const derived=m.view.reader.derived;
    const checks=ruleset.catalogue?.compendium?.checks;
    const current=derived?.checks?.skills?.find(s=>s.id===skill.id);
    if (sys.hudPins?.length) {
      const skills=derived && checks?.rows?.(target.actor,derived,ruleset) || derived?.checks?.skills || [];
      const {resolve}=hudSkillIndex(skills,checks);
      const existing=sys.hudPins.find(ref=>resolve(ref)===resolve(id));
      if (existing) return existing;
    }
    if (current && !current.virtual && checks?.canQuickRoll?.(current)!==false) return id;
  }
  const feature=instance?.links.find(l=>l.collection==='features')?.id || (category==='features' && item.id);
  if (feature && sys.features?.some(f=>f.id===feature && f.enabled!==false)) return 'feature:'+feature;
  return '';
}

export function readerControls(m,ctx,state) {
  const target=readerTarget(ctx);
  const held=target && m.record && rowState(m.record,target,m.ruleset)?.held;
  state.canOpen=!!(target && state.canFloat && (ctx.onSheet || ctx.api.entities?.[target.token?'openToken':'openActor']));
  state.pinId=ctx.api?.world?.performOperations && pinCandidate(m,target);
  state.pinned=!!state.pinId && !!target.actor.system.hudPins?.includes(state.pinId);
  state.grant=!!(target && ctx.onGrant && !held);
  state.copyable=!!(state.tab==='settings' && state.copy);
  state.editable=!!(state.copyable && ctx.api);
}

export async function setReaderPin(ctx,m,state) {
  const target=readerTarget(ctx);
  const id=pinCandidate(m,target);
  if (!id || id!==state.pinId) throw Error('角色或能力已变化，请重新打开规则卡');
  const pins=target.actor.system.hudPins || [];
  if (pins.includes(id)!==state.pinned) throw Error('快捷栏已变化，请重新确认');
  if (!state.pinned && pins.length>=HUD_PIN_LIMIT) throw Error('快捷栏已满，请先移出一项');
  const next=state.pinned?pins.filter(value=>value!==id):[id,...pins];
  const operation={ type:'hud.setPins', pins:next };
  await ctx.api.world.performOperations([{type:'actor.runtime.perform',payload:{
    sceneId:target.sceneId, tokenId:target.token?.id, actorId:target.actorId, operation,
  }}],{source:'rule-card:hud.setPins'});
}

export function showSheet(ctx,m) {
  const target=readerTarget(ctx);
  if (!target) throw Error('角色已不可用');
  if (ctx.onSheet) return ctx.onSheet(target);
  const tab=m.ruleset.ui?.layout ? null : m.skill?'checks':m.category==='features'?'features':'actions';
  return target.token ? ctx.api.entities.openToken(target.token.id,tab) : ctx.api.entities.openActor(target.actorId,tab);
}

// A copy is a new, validated single-card file. Never export the actor,
// a source override, a private reference page, or a class-only entitlement.
export function readerCopy(m) {
  const {card,view,actor,ruleset,item,spell,skill,category}=m;
  const library=ruleset.actor?.cardLibrary;
  if (!library || card?.access) return null;
  const name=m.name.slice(0,115)+' · 副本';
  const id=createCardInstanceId();
  let base={}, definition;
  if (card && view.reader.pack) {
    const selected=selectDefinitions(view.reader.pack,[card.id]);
    const {compatibility,templates,categories}=selected;
    base={...(compatibility && {compatibility}), ...(templates && {templates}), ...(categories && {categories})};
    // The effective card may have its own name, text or visible field
    // overrides. Do not export the instance's runtime links and bindings.
    definition=structuredClone(card);
  } else {
    if (ruleset.ui?.layout) return null;
    const native=ruleset.actor.ruleCards;
    const ref=spell?.id || item.id;
    const binding=native?.binding?.(category,{...item,id:ref},actor)?.card;
    if (spell && (binding?.type==='spell' || view.builtin)) {
      definition={templateId:'spell',modules:{spell:{ref,learn:true}}};
    } else if (skill) {
      definition={templateId:'check',modules:{check:{ref:m.record?.id || skill.id}}};
    } else if (binding?.ref && ['weapon','maneuver'].includes(binding.type)) {
      definition={templateId:'active',modules:{active:{type:binding.type,ref:binding.ref}}};
    } else if (category==='features' && binding?.ref) {
      definition={templateId:'passive',modules:{passive:{ref:binding.ref}}};
    } else return null;
    if (m.record?.source!=='local') {
      if (item.description) definition.description=item.description;
      if (item.rules) definition.rules=item.rules;
      if (item.source) definition.source=item.source;
    }
    const resource='icon.'+category+'.'+ref;
    const icon=(!item.icon || item.icon.startsWith('sem:')) && ruleIconUrl(ruleset,resource)
      ? 'resource:'+resource : item.icon;
    // Older action packs allow wildcard icon selectors. Rule-card files accept
    // only a concrete ID. Let the template supply the fallback when needed.
    if (icon) {
      try { checkId(icon); definition.icon=icon; } catch { /* optional */ }
    }
  }
  return library.parse({...base,kind:LIBRARY_KIND,version:LIBRARY_VERSION,ruleset:library.ruleset,
    packId:'reader-'+id,revision:'1',title:name,cards:[{...definition,id,name}]},actor);
}

export function referenceId(view,ctx) {
  if (ctx.record || ctx.ruleset.ui?.layout || view.rules) return null;
  const {info,card}=view.reader;
  return view.builtin || info.spell?.id || card?.modules?.active?.ref || card?.modules?.passive?.ref || null;
}

export async function loadReference(id,ctx,win,signal) {
  const {api,ruleset}=ctx;
  const url='/api/compendiums/item/*/'+encodeURIComponent(id)+'?reader=1&rulesetId='+encodeURIComponent(ruleset.id);
  const options={signal,cache:'no-store'};
  const response=api && readConnectionState(api)?.connected && api.multiplayer?.fetchCompendium
    ? await api.multiplayer.fetchCompendium(url,options) : await win.fetch(url,options);
  if (!response.ok) return null;
  const data=await response.json();
  return data?.id===id && data.item?.id===id && data.rulesetId===ruleset.id &&
    ['builtin','local'].includes(data.source) && ['actions','spells','features'].includes(data.category) ? data : null;
}
