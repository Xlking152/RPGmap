import { escapeHtml } from '../html.js';

const catalogs=new WeakMap();
// The fingerprint is part of the URL and the selected rule object is
// replaced on package changes. Never cache user choices or a failed fetch.
export async function iconCaptions(ruleset,fetchFn=globalThis.fetch) {
  const {assetBase,packageFingerprint,resources}=ruleset?.metadata || {};
  if (!fetchFn || resources?.libraryIcons!=='assets/library-icons.json' || !/^[a-f0-9]{64}$/.test(packageFingerprint) ||
    assetBase!==`/api/packages/rulesets/${ruleset.id}/${ruleset.version}/content/${packageFingerprint}/files/`) return {};
  if (!catalogs.has(ruleset)) {
    const read=async()=>{
      const response=await fetchFn(assetBase+resources.libraryIcons);
      if (!response.ok) throw Error('missing icon captions');
      const data=await response.json();
      const result=Object.create(null);
      for (const [key,row] of Object.entries(data)) {
        if (!Object.hasOwn(resources,key) || typeof row?.name!=='string') continue;
        result[key]={name:row.name,label:String(row.label||''),aliases:Array.isArray(row.aliases)?row.aliases:[],
          keywords:typeof row.keywords==='string'?row.keywords:'',
          related:Array.isArray(row.related)?row.related.filter(t=>t?.name&&t.rule):[]};
      }
      return result;
    };
    catalogs.set(ruleset,read().catch(()=>{catalogs.delete(ruleset);return {};}));
  }
  return catalogs.get(ruleset);
}

export function relatedIcons(row,captions) {
  const link=captions['icon.'+row.category+'.'+row.id];
  if (!link?.related.length || !['builtin','ruleset'].includes(row.source)) return '';
  const lines=[false,true].map(alt=>{
    const names=link.related.filter(r=>!!r.alternate===alt).map(r=>`${r.name}（${r.rule}）`);
    return names.length?`<p><b>${alt?'可选同图':'共用图标'}</b>　${escapeHtml(names.join('、'))}</p>`:'';
  });
  return `<section class="cb-related">${lines.join('')}<small>图标表示用途相近，判定和消耗按各自规则处理。</small></section>`;
}
