import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCopy, uiMessages } from '../scripts/ui-messages.mjs';
import { parseSync } from 'vite';
test('UI language catalogues keep object keys, interpolation and tagged templates intact',()=>{
  const sample = [
    'const obj={"测试保留中文键名":"保留这条中文提示"};',
    'const value = `等待选择新的职业和等级 ${obj.x}，然后进行法术准备`;',
    'const raw=String.raw`不可替换这段原始内容`;',
    'const again="保留这条中文提示";',
  ].join('\n');
  const {messages,code}=extractCopy(sample);
  assert.equal(messages[0],'保留这条中文提示');
  assert.equal(messages.filter(s=>s===messages[0]).length,1);
  assert.ok(messages.some(s=>s.includes('等待选择')));
  assert.match(code,/"测试保留中文键名":/);
  assert.ok(code.includes('${obj.x}'));
  assert.ok(code.includes('String.raw`不可替换这段原始内容`'));
  assert.equal(parseSync('catalogue.js',code).errors.length,0);
});

test('short localized labels retain literal keys and runtime interpolation', () => {
  const sample = [
    'const labels = {"命中 +1":"命中 +1",ok:"确认",card:"主动卡"};',
    'return [labels["命中 +1"],labels.ok,`已启用： ${count} 张规则卡`];',
  ].join('\n');
  const wrapped = `function render(count) { ${sample} }`;
  const { code, messages } = extractCopy(wrapped);
  assert.ok(messages.includes('命中 +1'));
  assert.ok(messages.includes('主动卡'));
  assert.ok(!messages.includes('确认'));
  assert.match(code, /"命中 \+1":/);
  assert.deepEqual(Function('__rpgText', code + ';return render(3)')(messages),
    ['命中 +1','确认','已启用： 3 张规则卡']);
});

test('published map panels deduplicate short captions without changing keys or template results',()=>{
  const source='const captions={"楼梯":"楼梯","同步":"同步"}; function show(n){return [captions.楼梯,"同步",`第${n}栋 · ${captions.同步}`]}';
  const files=[];
  const out=uiMessages().renderChunk.call({emitFile:f=>files.push(f)},source,{name:'map-editor'});
  const {messages}=JSON.parse(files[0].source);
  assert.equal(messages.filter(s=>s==='同步').length,1);
  assert.match(out.code,/"楼梯":/);
  const body=out.code.slice(out.code.indexOf('\n')+1);
  assert.deepEqual(Function('__rpgText',body+';return show(7)')(messages),['楼梯','同步','第7栋 · 同步']);
});

test('each UI chunk loads literal panel CSS once with its own copy and preserves style insertion semantics', () => {
  const source = [
    'function panel(node,color) {',
    '  node.textContent = `\\n.panel { color: red; }\\n.panel::after { content: "文字说明"; }`;',
    '  node.textContent = `.dynamic { color: ${color}; }`;',
    '  node.textContent = `\\n.panel { color: red; }\\n.panel::after { content: "文字说明"; }`;',
    '  node.textContent += `.suffix { width: 2px; }`;',
    '  node.textContent = String.raw`.raw { content: "\\n"; }`;',
    '  return "测试面板";',
    '}',
  ].join('\n');
  const run = (body, messages, styles) => {
    const writes = [];
    const node = { set textContent(s) { writes.push(s); }, get textContent() { return writes.at(-1); } };
    const panel = Function('__rpgText', '__rpgStyles', body + ';return panel;')(messages, styles);
    return [panel(node, 'blue'), writes];
  };
  const extracted = extractCopy(source);
  const expected = run(source);
  assert.deepEqual(extracted.styles, [expected[1][0]]);
  assert.deepEqual(extracted.messages, ['测试面板']);
  assert.deepEqual(run(extracted.code, extracted.messages, extracted.styles), expected);

  const files = [];
  const render = (input, name) => uiMessages().renderChunk.call({ emitFile: f => files.push(f) }, input, { name });
  assert.equal(render(source, 'runtime-contracts'), undefined);
  assert.equal(render(source.replace('测试面板', 'test'), 'lazy-runtime-tools'), undefined);
  const output = render(source, 'lazy-runtime-tools');
  assert.equal(files.length, 1);
  assert.deepEqual(JSON.parse(files[0].source), { messages: extracted.messages, styles: extracted.styles });
  assert.ok(output.code.includes(files[0].fileName.slice('assets/'.length)));
  assert.equal((output.code.match(/fetch\(/g) || []).length, 1);
  assert.equal(parseSync('panel.js', output.code).errors.length, 0);
});

test('long panel constants and CSS fragments preserve comments, escape sequences and dynamic URLs', () => {
  const prefix = '/* palette */ .art { color: blue; }'.repeat(12);
  const suffix = '.underlay { background-size: cover; }'.repeat(10);
  const source = [
    'function render(asset, angle, touch) {',
    ' const palette = `' + prefix + '`;',
    ' const sheet = `' + prefix + '.tile {background:url("${touch(asset)}");transform:rotate(${angle}deg)}' + suffix + '`;',
    ' const raw = String.raw`' + prefix + '\\n${asset}`;',
    ' const sentence = `中文描述${touch(angle)}°`;',
    ' return { sheet, palette, raw, sentence };',
    '}',
  ].join('\n');
  const run = ({code,messages,styles}) => {
    const calls = [];
    const render = Function('__rpgText','__rpgStyles',code+';return render')(messages,styles);
    return [render('map.图.webp',30,x => { calls.push(x); return x; }),calls];
  };
  const transformed = extractCopy(source);
  assert.equal(transformed.styles.length,3);
  assert.equal(transformed.styles[2],'deg)}'+suffix);
  assert.deepEqual(run(transformed),run({code:source}));
});

test('user-visible validation messages keep exact substitutions and never convert error codes or selectors',()=>{
  const sample=[
    'function error(name){return new Error(`Current scene cannot accept the token ${name}`)}',
    'const value={code:"invalid_scene",selector:"div details select input button"};',
  ].join('\n');
  const output=extractCopy(sample);
  assert.deepEqual(output.messages,['Current scene cannot accept the token ']);
  const run=(code,text)=>Function('__rpgText',code+';return [value,error("甲").message]')(text);
  assert.deepEqual(run(output.code,output.messages),run(sample));
});

test('separate Dice GLSL resources preserve literal bytes, dynamic defines and tagged strings',async()=>{
  const {extractDiceShaders}=await import('../scripts/dice-shaders.mjs');
  const shader='uniform vec3 position;\n'.repeat(22);
  const sample=[
    'const lights_fragment_begin='+JSON.stringify(shader)+';',
    'const material={fragmentShader: /* glsl */`#define COUNT ${count}\n'+shader+'`};',
    'const other=String.raw`'+shader+'`;',
  ].join('\n');
  const output=extractDiceShaders(sample,'fixture.js');
  assert.equal(output.chunks.length,2);
  const run=(code,chunks)=>Function('__rpgmapShaders','count',code+';return [lights_fragment_begin,material,other]')(chunks,4);
  assert.deepEqual(run(output.source,output.chunks),run(sample));
});
