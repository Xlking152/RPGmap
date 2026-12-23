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
