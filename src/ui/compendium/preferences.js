import { readRuntimeState } from '../../engine/state-access.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';
import { nativeSkillRecord, resourceKey } from './directory.js';

// Rewrite only built-in skill references. Pack keys and actor-specific keys
// may reuse those strings for unrelated skills. Reading never writes storage.
function currentReference(ruleset,key) {
  if (typeof key!=='string' || !key.startsWith('[')) return key;
  try {
    const parts=JSON.parse(key);
    if (parts.length!==3 || parts[0]!=='ruleset' || parts[1]!=='@ruleset.skills' || typeof parts[2]!=='string') return key;
    const record=nativeSkillRecord(ruleset,parts[2]);
    if (record) return resourceKey(record);
  } catch {}
  return key;
}

// Shared by the library and the separate reader. Never retain a card body in browser storage.
const owners=new WeakMap();
export function preferences(api) {
  const {session}=readConnectionState(api)||{};
  const user=session?.userId || session?.role || 'local';
  const world=readRuntimeState(api).preferences?.worldV2 || api.world.get();
  const key='rpgmap:library:'+JSON.stringify([world.id,api.ruleset.id,user,session?.role]);
  const cached=owners.get(api);
  if (cached?.key===key) return cached;
  const storage=api.map.getContainer().ownerDocument.defaultView;
  let data={};
  try { data=JSON.parse(storage.localStorage.getItem(key)) || {}; } catch {}
  const keys=(value,n)=>Array.isArray(value)
    ? [...new Set(value.filter(id=>typeof id==='string').map(id=>currentReference(api.ruleset,id)))].slice(0,n) : [];
  const prefs={view:data.view==='list'?'list':'grid', recent:keys(data.recent,36), favorites:keys(data.favorites,5000)};
  // Save opaque references only. Current permissions always determine the visible entries.
  const save=()=>{ try { storage.localStorage.setItem(key,JSON.stringify(prefs)); } catch {} };
  const current={key,prefs,save};
  owners.set(api,current);
  return current;
}


export function toggleFavorite(api,key) {
  const { prefs,save }=preferences(api);
  key=currentReference(api.ruleset,key);
  const starred=prefs.favorites.includes(key);
  const keys=prefs.favorites.filter(id=>id!==key);
  if (!starred) keys.unshift(key);
  prefs.favorites=keys;
  save();
  api.emit?.('compendium:favorite',{key});
  return !starred;
}
