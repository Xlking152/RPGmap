import { createHash } from 'node:crypto';
import { parseSync } from 'vite';

// Store copy and static panel styles in separate lists in each chunk's existing
// UI catalogue. This preserves lazy loading and the order of style installation.
export function extractCopy(code, { shortLabels = false } = {}) {
  const dictionary=new Map(), styles=new Map(), edits=[];
  function message(value) {
    if (!dictionary.has(value)) dictionary.set(value,dictionary.size);
    return '__rpgText['+dictionary.get(value)+']';
  }
  function style(value) {
    if (!styles.has(value)) styles.set(value, styles.size);
    return '__rpgStyles[' + styles.get(value) + ']';
  }
  // Large panels share many short captions. In their existing locale asset,
  // even “楼梯” and the literal parts of a dynamic caption are cheap to share.
  // Static, localised markup can be shared just like its captions. Never
  // stringify a tag function or move dynamic expressions into the catalogue.
  const isCopy = val => typeof val==='string' && (shortLabels && val.length>=2 && /[\u3400-\u9fff]/.test(val)
    || val.length>=3 && /[\u3400-\u9fff]{2}/.test(val)
    || val.length>=28 && /<\/?[a-z][a-z0-9-]*(?:[\s>]|$)|\b(?:class|aria-label|data-\w+)="/i.test(val));
  function visit(n,parent) {
    if (!n || typeof n!=='object') return;
    // Validation messages are displayed verbatim by the same panels. Include
    // only text passed directly to built-in errors, never keys, codes or selectors.
    const error = (parent?.type === 'NewExpression' || parent?.type === 'CallExpression') &&
      ['Error','TypeError','RangeError'].includes(parent.callee?.name) && parent.arguments[0] === n;
    const copy = value => isCopy(value) || (error && typeof value === 'string' &&
      value.length >= 20 && /[a-z]{3,} [a-z]{3,}/i.test(value));
    if (n.type==='Literal' && copy(n.value) && parent.key!==n && parent.source!==n && parent.type!=='ImportExpression') {
      edits.push([n.start,n.end,'('+message(n.value)+')']);
      return;
    }
    if (n.type==='TemplateLiteral' && parent.type!=='TaggedTemplateExpression') {
      // A panel can also keep its stylesheet in a constant. Keep the
      // expressions (including resource URLs) in JS and move only literal CSS.
      const assignment = parent.type === 'AssignmentExpression' && parent.right === n && parent.operator === '=' &&
        parent.left.type === 'MemberExpression' && !parent.left.computed && parent.left.property.name === 'textContent';
      const declared = parent.type === 'VariableDeclarator' && parent.init === n;
      const css = n.quasis[0].value.cooked;
      const sheet = (assignment || declared) && /^\s*(?:\/\*[\s\S]*?\*\/\s*)*(?:[.#\[:@]|[a-z]+[.#\[])[^{}]*\{[^{}]*:/i.test(css);
      if (sheet && !n.expressions.length) {
        edits.push([n.start,n.end,style(css)]);
        return;
      }
      for (let i=0;i<n.quasis.length;i++) {
        const q=n.quasis[i];
        const part = sheet && q.value.cooked?.length >= 256;
        if (!part && !copy(q.value.cooked)) continue;
        const start=i===0?n.start+1:q.start;
        const end=start+q.value.raw.length;
        if (code.slice(start,end)!==q.value.raw) continue;
        edits.push([start,end,'$'+'{'+(part ? style : message)(q.value.cooked)+'}']);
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
      if (!['desktop-setup','map-editor','map-runtime-core','lazy-runtime-tools','portal-controls','floor-controls',
        'compendium-browser','compendium-items','rule-card-editor','card-reader','attack-controller','slot-editor','reaction-editor',
        'view','browser','map-field-tools','hosted-map-runtime','bar-editor','dialog'].includes(chunk.name)) return;
      const extracted=extractCopy(code,{shortLabels:true});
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
