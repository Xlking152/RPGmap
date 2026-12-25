import { createHash } from 'node:crypto';
import { parseSync } from 'vite';

// Extract only static Simplified Chinese copy from the two game chunks. Keep
// dynamic values in their original expressions and preserve tagged templates.
// Separate files let a change to rules code reuse an unchanged language file.
export function extractCopy(code) {
  const dictionary=new Map(), edits=[];
  function message(value) {
    if (!dictionary.has(value)) dictionary.set(value,dictionary.size);
    return '__rpgText['+dictionary.get(value)+']';
  }
  // Include short mixed labels such as “命中 +1”. Leave standalone keys and tiny captions inline.
  const isCopy = val => typeof val==='string' && /[\u3400-\u9fff]{2}/.test(val) && val.length>=5;
  function visit(n,parent) {
    if (!n || typeof n!=='object') return;
    if (n.type==='Literal' && isCopy(n.value) && parent.key!==n && parent.source!==n && parent.type!=='ImportExpression') {
      edits.push([n.start,n.end,'('+message(n.value)+')']);
      return;
    }
    if (n.type==='TemplateLiteral' && parent.type!=='TaggedTemplateExpression') {
      for (let i=0;i<n.quasis.length;i++) {
        const q=n.quasis[i];
        if (!isCopy(q.value.cooked)) continue;
        const start=i===0?n.start+1:q.start;
        const end=start+q.value.raw.length;
        if (code.slice(start,end)!==q.value.raw) continue;
        edits.push([start,end,'$'+'{'+message(q.value.cooked)+'}']);
      }
    }
    for (const obj of Object.values(n)) {
      if (Array.isArray(obj)) for (const child of obj) visit(child,n);
      else if (typeof obj==='object') visit(obj,n);
    }
  }
  visit(parseSync('ui.js',code).program);
  let pos=0, out='';
  for (const [a,b,replacement] of edits.sort((a,b)=>a[0]-b[0])) {
    out+=code.slice(pos,a)+replacement;
    pos=b;
  }
  return { code:out+code.slice(pos), messages:[...dictionary.keys()] };
}

export function uiMessages() {
  return {
    name:'rpgmap-zh-cn',apply:'build',
    renderChunk(code,chunk) {
      if (!['map-runtime-core','lazy-runtime-tools'].includes(chunk.name)) return;
      const extracted=extractCopy(code);
      if (!extracted.messages.length) return;
      const source=JSON.stringify(extracted.messages);
      const hash=createHash('sha256').update(source).digest('hex').slice(0,12);
      const name='zh-CN-'+hash+'.json';
      this.emitFile({type:'asset',fileName:'assets/'+name,source});
      const loader='const __rpgText=await fetch(new URL("./'+name+'",import.meta.url)).then(r=>{if(!r.ok)throw Error("Missing zh-CN catalogue");return r.json()});\n';
      return {code:loader+extracted.code,map:null};
    },
  };
}
