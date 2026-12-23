import { parseSync } from 'vite';

// Shader strings are data, not executable application code. Keep the exact GLSL
// from the pinned Three distribution in a separately cacheable resource that
// loads only when the asynchronous 3D dice engine is opened.
export function extractDiceShaders(source, id) {
  const chunks = [];
  const edits = [];
  for (const node of parseSync(id, source).program.body) {
    if (node.type !== 'VariableDeclaration' || node.declarations.length !== 1) continue;
    const { id: binding, init } = node.declarations[0];
    if (typeof init?.value !== 'string' || !init.value.includes('\n')) continue;
    if (!/^(?:\w*(?:vertex|fragment)(?:\$\w+)?|bsdfs|common|lights_pars_begin|packing)$/.test(binding.name)) continue;
    edits.push([init.start, init.end, chunks.length]);
    chunks.push(init.value);
  }
  if (!chunks.length) throw Error('The Three shader layout changed. Check the dice shader asset before upgrading.');
  for (const [start, end, index] of edits.reverse()) {
    source = source.slice(0, start) + '__rpgmapShaders[' + index + ']' + source.slice(end);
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
