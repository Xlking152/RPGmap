import { createHash } from 'node:crypto';
import { parseSync } from 'vite';

// Store copy and static panel styles in separate lists in each chunk's existing
// UI catalogue. This preserves lazy loading and the order of style installation.
export function extractCopy(code) {
  const dictionary=new Map(), styles=new Map(), edits=[];
  function message(value) {
    if (!dictionary.has(value)) dictionary.set(value,dictionary.size);
    return '__rpgText['+dictionary.get(value)+']';
  }
  // Include template and condition names such as “主动卡”. Keep keys and two-character captions inline.
  const isCopy = val => typeof val==='string' && /[\u3400-\u9fff]{2}/.test(val) && val.length>=3;
  function visit(n,parent) {
    if (!n || typeof n!=='object') return;
    // Extract the cooked value only for a complete, literal stylesheet.
    // Keep computed styles, concatenation and tagged templates intact.
    if (n.type === 'TemplateLiteral' && !n.expressions.length &&
        parent.type === 'AssignmentExpression' && parent.right === n && parent.operator === '=' &&
        parent.left.type === 'MemberExpression' && !parent.left.computed && parent.left.property.name === 'textContent') {
      const css = n.quasis[0].value.cooked;
      if (/^\s*[.#\[][^{}]+\{[^{}]+:[^{}]+\}/.test(css)) {
        if (!styles.has(css)) styles.set(css, styles.size);
        edits.push([n.start, n.end, '__rpgStyles[' + styles.get(css) + ']']);
        return;
      }
    }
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
  return { code:out+code.slice(pos), messages:[...dictionary.keys()], styles:[...styles.keys()] };
}

export function uiMessages() {
  return {
    name:'rpgmap-zh-cn',apply:'build',
    renderChunk(code,chunk) {
      if (!['map-runtime-core','lazy-runtime-tools','portal-controls','floor-controls','compendium-browser','rule-card-editor'].includes(chunk.name)) return;
      const extracted=extractCopy(code);
      if (!extracted.messages.length) return;
      const source=JSON.stringify({ messages: extracted.messages, styles: extracted.styles });
      const hash=createHash('sha256').update(source).digest('hex').slice(0,12);
      const name='zh-CN-'+hash+'.json';
      this.emitFile({type:'asset',fileName:'assets/'+name,source});
      const loader='const {messages:__rpgText,styles:__rpgStyles}=await fetch(new URL("./'+name+'",import.meta.url)).then(r=>{if(!r.ok)throw Error("Missing zh-CN UI catalogue");return r.json()});\n';
      return {code:loader+extracted.code,map:null};
    },
  };
}
