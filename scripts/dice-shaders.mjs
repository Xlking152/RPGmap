import { parseSync } from 'vite';

// Shader strings are data, not executable application code. Keep the exact GLSL
// from the pinned Three distribution in a separately cacheable resource that
// loads only when the asynchronous 3D dice engine is opened.
export function extractDiceShaders(source, id) {
  const chunks = [];
  const edits = [];
  const {program}=parseSync(id,source);
  for (const node of program.body) {
    if (node.type !== 'VariableDeclaration' || node.declarations.length !== 1) continue;
    const { id: binding, init } = node.declarations[0];
    if (typeof init?.value !== 'string' || !init.value.includes('\n')) continue;
    if (!/^(?:\w*(?:vertex|fragment)(?:_(?:begin|maps|end)|\$\w+)?|bsdfs|common|lights_pars_begin|packing)$/.test(binding.name)) continue;
    edits.push([init.start, init.end, chunks.length]);
    chunks.push(init.value);
  }
  if (!chunks.length) throw Error('The Three shader layout changed. Check the dice shader asset before upgrading.');
  // The same build also embeds GLSL in annotated material templates. Keep
  // defines and expressions in JS, store only their long literal source.
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'TemplateLiteral' && /\/\*\s*glsl\s*\*\/\s*$/.test(source.slice(Math.max(0,node.start-32),node.start))) {
      for (const [i,q] of node.quasis.entries()) {
        if (!(q.value.cooked?.length >= 200)) continue;
        const start = i === 0 ? node.start+1 : q.start;
        const end = start+q.value.raw.length;
        if (source.slice(start,end) !== q.value.raw) continue;
        edits.push([start,end,chunks.length,true]);
        chunks.push(q.value.cooked);
      }
    }
    for (const item of Object.values(node)) if (typeof item === 'object') visit(item);
  }
  visit(program);
  for (const [start, end, index, inside] of edits.sort((a,b)=>b[0]-a[0])) {
    const expression = '__rpgmapShaders[' + index + ']';
    source = source.slice(0,start) + (inside ? '${' + expression + '}' : expression) + source.slice(end);
  }
  return { source, chunks };
}

export function diceShaders() {
  return {
    name: 'rpgmap-dice-shaders', apply: 'build', enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/node_modules/three/build/three.module.js')) return;
      const { source, chunks } = extractDiceShaders(code, id);
      const ref = this.emitFile({ type: 'asset', name: 'dice-shaders.json', source: JSON.stringify(chunks) });
      return 'const __rpgmapShaders = await fetch(import.meta.ROLLUP_FILE_URL_' + ref +
        ').then(r => { if (!r.ok) throw Error("Dice shader load failed"); return r.json(); });\n' + source;
    },
  };
}
