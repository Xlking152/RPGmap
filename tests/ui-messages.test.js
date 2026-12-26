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
