import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCopy } from '../scripts/ui-messages.mjs';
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
    'const labels = {"命中 +1":"命中 +1",ok:"确认"};',
    'return [labels["命中 +1"],labels.ok,`已启用： ${count} 张规则卡`];',
  ].join('\n');
  const wrapped = `function render(count) { ${sample} }`;
  const { code, messages } = extractCopy(wrapped);
  assert.ok(messages.includes('命中 +1'));
  assert.ok(!messages.includes('确认'));
  assert.match(code, /"命中 \+1":/);
  assert.deepEqual(Function('__rpgText', code + ';return render(3)')(messages),
    ['命中 +1','确认','已启用： 3 张规则卡']);
});
